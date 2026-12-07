import { apiRequest, ApiError } from './authApi';
import type { BackendStaff } from './staffApi';

import {
  assertTeacherProfileSession,
  teacherProfileRequestOptions,
  type TeacherProfileSession,
} from './teacherProfileSession';

export interface StaffProfile extends BackendStaff {
  updatedAt: string;
  departmentId?: string | number | null;
  designationId?: string | number | null;
  maritalStatus?: string | null;
  fatherName?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
}

function validId(id: string): boolean {
  return (
    /^[1-9]\d{0,18}$/.test(id) &&
    (
      id.length < 19 ||
      id <= '9223372036854775807'
    )
  );
}

function validateStaff(row: StaffProfile): void {
  if (
    !row ||
    !validId(String(row.id)) ||
    typeof row.staffType !== 'string' ||
    !row.staffType ||
    row.staffType === 'teaching' ||
    typeof row.firstName !== 'string'
  ) {
    throw new ApiError(
      'Invalid non-teaching staff record.',
      502,
    );
  }
}

async function secureGet<T>(
  path: string,
  session: TeacherProfileSession,
): Promise<T> {
  const options =
    await teacherProfileRequestOptions(session);

  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    20000,
  );

  try {
    const result = await apiRequest<T>(
      path,
      {
        ...options,
        method: 'GET',
        signal: controller.signal,
      },
    );

    await assertTeacherProfileSession(session);

    if (controller.signal.aborted) {
      throw new ApiError(
        'Staff request timed out.',
        408,
      );
    }

    return result;
  } finally {
    clearTimeout(timer);
  }
}

export const staffProfileApi = {
  async list(
    session: TeacherProfileSession,
  ): Promise<StaffProfile[]> {
    const records: StaffProfile[] = [];
    const seen = new Set<string>();
    const limit = 100;

    for (let page = 1; page <= 100; page++) {
      const rows = await secureGet<StaffProfile[]>(
        `/api/staff?page=${page}&limit=${limit}`,
        session,
      );

      if (!Array.isArray(rows)) {
        throw new ApiError(
          'Invalid staff list response.',
          502,
        );
      }

      for (const row of rows) {
        if (
          !row ||
          !validId(String(row.id)) ||
          typeof row.staffType !== 'string'
        ) {
          throw new ApiError(
            'Invalid staff record.',
            502,
          );
        }

        const id = String(row.id);

        if (seen.has(id)) {
          throw new ApiError(
            'Duplicate staff record received.',
            502,
          );
        }

        seen.add(id);

        // Teachers remain in the existing teacher module.
        if (row.staffType === 'teaching') {
          continue;
        }

        validateStaff(row);
        records.push(row);
      }

      if (rows.length < limit) {
        await assertTeacherProfileSession(session);
        return records;
      }
    }

    throw new ApiError(
      'Staff pagination limit exceeded.',
      502,
    );
  },

  async getById(
    id: string,
    session: TeacherProfileSession,
  ): Promise<StaffProfile> {
    if (!validId(id)) {
      throw new ApiError(
        'Invalid staff ID.',
        400,
      );
    }

    const result = await secureGet<StaffProfile>(
      `/api/staff/${encodeURIComponent(id)}`,
      session,
    );

    validateStaff(result);

    if (
      String(result.id) !== id ||
      typeof result.updatedAt !== 'string' ||
      !Number.isFinite(Date.parse(result.updatedAt))
    ) {
      throw new ApiError(
        'Invalid staff profile response.',
        502,
      );
    }

    return result;
  },
};

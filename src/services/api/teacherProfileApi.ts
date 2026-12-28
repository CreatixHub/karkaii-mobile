import { apiRequest, ApiError } from './authApi';
import type { BackendStaff } from './staffApi';
import {
  assertTeacherProfileSession,
  teacherProfileRequestOptions,
  type TeacherProfileSession,
} from './teacherProfileSession';

export interface TeacherProfileChanges {
  firstName?: string;
  lastName?: string | null;
  dob?: string | null;
  gender?: string | null;
  bloodGroup?: string | null;
  maritalStatus?: string | null;
  fatherName?: string | null;
  email?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  /** Employment status is saved in the same PATCH as the other fields (the backend checks the business rules). */
  status?: 'active' | 'inactive' | 'on_leave' | 'suspended' | 'left';
  leftOn?: string | null;
  leftReason?: string | null;
  /** A photo already uploaded with teacherPhotoApi.uploadOnly, linked in the same PATCH. */
  photoFileId?: string | null;
}

export interface EditableTeacherProfile extends BackendStaff {
  updatedAt: string;
  maritalStatus?: string | null;
  fatherName?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
}

const allowedFields = new Set([
  'firstName',
  'lastName',
  'dob',
  'gender',
  'bloodGroup',
  'maritalStatus',
  'fatherName',
  'email',
  'emergencyContactName',
  'emergencyContactPhone',
  'status',
  'leftOn',
  'leftReason',
  'photoFileId',
]);

const employmentStatuses = new Set([
  'active',
  'inactive',
  'on_leave',
  'suspended',
  'left',
]);

function validateId(id: string): void {
  if (
    typeof id !== 'string' ||
    !/^[1-9]\d{0,18}$/.test(id) ||
    (id.length === 19 && id > '9223372036854775807')
  ) {
    throw new ApiError('Invalid teacher ID', 400);
  }
}

function validateProfile(
  profile: EditableTeacherProfile,
  id: string,
): EditableTeacherProfile {
  if (
    !profile ||
    String(profile.id) !== id ||
    profile.staffType !== 'teaching' ||
    typeof profile.firstName !== 'string' ||
    typeof profile.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(profile.updatedAt))
  ) {
    throw new ApiError('Invalid teacher profile response', 502);
  }

  return profile;
}


// TEACHER_PROFILE_MUTATION_PROTECTION

let mutationInProgress = false;

export class TeacherProfileReloadRequiredError extends ApiError {
  constructor(message: string) {
    super(message, 409);
    this.name = 'TeacherProfileReloadRequiredError';
  }
}

export const teacherProfileApi = {
  async fetchProfile(
    id: string,
    session: TeacherProfileSession,
  ): Promise<EditableTeacherProfile> {
    validateId(id);

    const options = await teacherProfileRequestOptions(session);
    const controller = new AbortController();

    const timer = setTimeout(
      () => controller.abort(),
      20000,
    );

    try {
      const profile = await apiRequest<EditableTeacherProfile>(
        `/api/staff/${encodeURIComponent(id)}`,
        {
          ...options,
          method: 'GET',
          signal: controller.signal,
        },
      );

      await assertTeacherProfileSession(session);

      if (controller.signal.aborted) {
        throw new ApiError(
          'Teacher profile request timed out.',
          408,
        );
      }

      return validateProfile(profile, id);
    } catch (error) {
      if (controller.signal.aborted) {
        throw new ApiError(
          'Teacher profile request timed out.',
          408,
        );
      }

      if (error instanceof ApiError) {
        throw new ApiError(
          'Unable to load the teacher profile. Verify your session and try again.',
          error.status,
        );
      }

      throw new ApiError(
        'Unable to verify the teacher profile.',
        409,
      );
    } finally {
      clearTimeout(timer);
    }
  },

  async updateProfile(
    id: string,
    expectedUpdatedAt: string,
    changes: TeacherProfileChanges,
    session: TeacherProfileSession,
  ): Promise<EditableTeacherProfile> {
    validateId(id);

    if (
      typeof expectedUpdatedAt !== 'string' ||
      !Number.isFinite(Date.parse(expectedUpdatedAt))
    ) {
      throw new ApiError(
        'Invalid profile revision. Reload the teacher profile.',
        400,
      );
    }

    if (
      !changes ||
      typeof changes !== 'object' ||
      Array.isArray(changes)
    ) {
      throw new ApiError('Invalid profile changes.', 400);
    }

    const entries = Object.entries(changes);

    if (
      entries.length === 0 ||
      entries.some(([key, value]) =>
        !allowedFields.has(key) ||
        (typeof value !== 'string' && value !== null) ||
        (key === 'firstName' &&
          (typeof value !== 'string' || !value.trim())) ||
        (key === 'status' &&
          (typeof value !== 'string' || !employmentStatuses.has(value))) ||
        (key === 'photoFileId' &&
          value !== null &&
          !/^[1-9]\d{0,18}$/.test(String(value))) ||
        (key === 'leftOn' &&
          value !== null &&
          !/^\d{4}-\d{2}-\d{2}$/.test(String(value)))
      )
    ) {
      throw new ApiError('Invalid profile changes.', 400);
    }

    // Capture the payload before any asynchronous work.
    // The backend takes the changed fields directly on PATCH /api/staff/:id (there is no /profile route and no
    // server-side revision check); `expectedUpdatedAt` is still used below to confirm the saved row is newer.
    const payload = JSON.stringify(Object.fromEntries(entries));

    if (mutationInProgress) {
      throw new ApiError(
        'Another teacher profile update is in progress.',
        409,
      );
    }

    mutationInProgress = true;

    const controller = new AbortController();

    let timer: ReturnType<typeof setTimeout> | undefined;
    let dispatched = false;
    let received = false;

    try {
      const options = await teacherProfileRequestOptions(session);

      timer = setTimeout(
        () => controller.abort(),
        30000,
      );

      dispatched = true;

      const result = await apiRequest<EditableTeacherProfile>(
        `/api/staff/${encodeURIComponent(id)}`,
        {
          ...options,
          method: 'PATCH',
          signal: controller.signal,
          body: payload,
        },
      );

      received = true;

      await assertTeacherProfileSession(session);

      if (controller.signal.aborted) {
        throw new Error('Update verification timed out.');
      }

      const updated = validateProfile(result, id);

      if (
        Date.parse(updated.updatedAt) <=
        Date.parse(expectedUpdatedAt)
      ) {
        throw new Error('Profile revision did not advance.');
      }

      return updated;

    } catch (error) {
      if (
        dispatched &&
        (
          received ||
          controller.signal.aborted ||
          !(error instanceof ApiError) ||
          error.status === 0 ||
          error.status === 401 ||
          error.status === 408 ||
          error.status >= 500
        )
      ) {
        throw new TeacherProfileReloadRequiredError(
          'The update result could not be verified. ' +
          'Reload the teacher profile before making another change.',
        );
      }

      if (error instanceof ApiError) {
        if (error.status === 409) {
          throw new TeacherProfileReloadRequiredError(
            'Teacher information or session changed. Reload the profile.',
          );
        }

        const messages: Record<number, string> = {
          400: 'Teacher profile validation failed.',
          401: 'Your session expired. Please sign in again.',
          // The server's own reason (e.g. "Cannot restrict an administrator or owner account") is the useful part here.
          403: error.message && error.message !== 'Forbidden'
            ? error.message
            : 'You are not permitted to edit this teacher.',
          404: 'The teacher profile is unavailable.',
          429: 'Too many requests. Please wait.',
        };

        throw new ApiError(
          messages[error.status] ??
            'Unable to update the teacher profile.',
          error.status,
        );
      }

      throw new ApiError(
        'Unable to verify the teacher editing session.',
        409,
      );
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }

      mutationInProgress = false;
    }
  },
};
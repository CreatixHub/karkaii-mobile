/**
 * Backend API client for the Add / Edit Student module and its dynamic lookups.
 * Uses `apiRequest` from `./authApi` so auth headers, `X-Client: mobile`, envelope unwrapping,
 * and 401 token refresh are shared in one place.
 */
import { ApiError, apiRequest } from './authApi';
import {
  assertDocumentSession,
  type StudentDocumentSession,
} from './studentDocumentSession';

async function studentWriteOptions(
  session?: StudentDocumentSession,
) {
  if (!session) {
    return {};
  }

  await assertDocumentSession(session);

  return {
    skipAuth: true,
    skipRefresh: true,
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
    },
  };
}

export type BackendStudentStatus = 'active' | 'inactive' | 'alumni' | 'transferred_out' | 'expelled';
export type BackendGuardianRelation = 'father' | 'mother' | 'guardian' | 'other';

export interface BackendClass {
  id: string;
  gradeLevel: number;
  name: string;
  code: string;
  stream?: string | null;
  category?: string | null;
  status: string;
  sectionCount?: number;
}

export interface BackendSection {
  id: string;
  classId: string;
  name: string;
  capacity: number;
  shift?: string;
  medium?: string | null;
  status: string;
  className?: string;
}

export interface BackendStudentHouse {
  id: string;
  name: string;
  color?: string | null;
  motto?: string | null;
  isActive: boolean;
  studentCount?: number;
}

export interface BackendTransportRoute {
  id: string;
  code: string;
  name: string;
  startLocation?: string | null;
  endLocation?: string | null;
  shift?: string;
  status: string;
  pickupPointCount?: number;
}

export interface BackendPickupPoint {
  id: string;
  routeId: string;
  name: string;
  sequence: number;
  landmark?: string | null;
  pickupTime?: string | null;
  dropTime?: string | null;
  monthlyFee: string;
}

export interface BackendRouteSchedule {
  id: string;
  routeId: string;
  vehicleId: string;
  driverId: string;
  shift: string;
  vehicleRegistrationNo?: string;
  driverName?: string;
}

export interface BackendGuardian {
  id: string;
  fullName: string;
  relation: BackendGuardianRelation;
  phone: string;
  altPhone?: string | null;
  email?: string | null;
  occupation?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  isEmergencyContact?: boolean;
  isPrimary?: boolean;
  canPickUp?: boolean;
}

export interface BackendStudent {
  id: string;
  admissionId?: string | null;
  admissionNo: string;
  rollNo?: string | null;
  firstName: string;
  lastName: string;
  fullName?: string | null;
  dob: string;
  gender?: string | null;
  bloodGroup?: string | null;
  religionId?: string | null;
  socialCategory?: string | null;
  motherTongueId?: string | null;
  fatherName?: string | null;
  fatherPhone?: string | null;
  fatherEmail?: string | null;
  fatherOccupation?: string | null;
  motherName?: string | null;
  motherPhone?: string | null;
  motherEmail?: string | null;
  motherOccupation?: string | null;
  primaryGuardianId?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  postalCode?: string | null;
  photoFileId?: string | null;
  studentHouseId?: string | null;
  houseName?: string | null;
  className?: string | null;
  status: BackendStudentStatus;
  admittedOn: string;
  leftOn?: string | null;
  leftReason?: string | null;
  guardians?: BackendGuardian[];
}

export interface CreateStudentPayload {
  admissionNo?: string;
  firstName: string;
  lastName: string;
  fullName?: string | null;
  dob: string;
  gender?: string | null;
  bloodGroup?: string | null;
  socialCategory?: string | null;
  fatherName?: string | null;
  fatherPhone?: string | null;
  fatherEmail?: string | null;
  fatherOccupation?: string | null;
  motherName?: string | null;
  motherPhone?: string | null;
  motherEmail?: string | null;
  motherOccupation?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  postalCode?: string | null;
  photoFileId?: string | null;
  studentHouseId?: string | null;
  admittedOn?: string;
  status?: BackendStudentStatus;
  leftOn?: string | null;
  leftReason?: string | null;
}

export type UpdateStudentPayload = Partial<CreateStudentPayload>;

export interface LinkStudentGuardianPayload {
  guardian: {
    fullName: string;
    relation: BackendGuardianRelation;
    phone: string;
    email?: string | null;
    occupation?: string | null;
    addressLine1?: string | null;
    isEmergencyContact?: boolean;
  };
  isPrimary: boolean;
  canPickUp: boolean;
}

export interface CreateTransportAssignmentPayload {
  studentId: string;
  academicYearId: number;
  routeId: string;
  pickupPointId: string;
  direction?: 'pickup' | 'drop' | 'both';
}

export interface StudentFormLookups {
  classes: BackendClass[];
  sections: BackendSection[];
  houses: BackendStudentHouse[];
  routes: BackendTransportRoute[];
  pickupPoints: BackendPickupPoint[];
  schedules: BackendRouteSchedule[];
  students: BackendStudent[];
  loaded: boolean;
  failedSources: string[];
}

export const EMPTY_STUDENT_LOOKUPS: StudentFormLookups = {
  classes: [],
  sections: [],
  houses: [],
  routes: [],
  pickupPoints: [],
  schedules: [],
  students: [],
  loaded: false,
  failedSources: [],
};

async function safeLookup<T>(label: string, fn: () => Promise<T>, fallback: T, failed: string[]): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ApiError && err.status === 0) throw err;
    failed.push(label);
    return fallback;
  }
}

export const studentsApi = {
  fetchClasses(): Promise<BackendClass[]> {
    return apiRequest<BackendClass[]>('/api/classes?limit=100');
  },

  fetchSections(classId?: string): Promise<BackendSection[]> {
    const qs = classId ? `?classId=${encodeURIComponent(classId)}&limit=100` : '?limit=100';
    return apiRequest<BackendSection[]>(`/api/sections${qs}`);
  },

  fetchStudentHouses(): Promise<BackendStudentHouse[]> {
    return apiRequest<BackendStudentHouse[]>('/api/student-houses?isActive=true');
  },

  fetchTransportRoutes(): Promise<BackendTransportRoute[]> {
    return apiRequest<BackendTransportRoute[]>('/api/transport-routes?status=active&limit=100');
  },

  fetchPickupPoints(routeId?: string): Promise<BackendPickupPoint[]> {
    const qs = routeId ? `?routeId=${encodeURIComponent(routeId)}` : '';
    return apiRequest<BackendPickupPoint[]>(`/api/pickup-points${qs}`);
  },

  fetchRouteSchedules(): Promise<BackendRouteSchedule[]> {
    return apiRequest<BackendRouteSchedule[]>('/api/route-schedules?limit=100');
  },

  fetchStudents(limit = 100): Promise<BackendStudent[]> {
    return apiRequest<BackendStudent[]>(`/api/students?limit=${limit}`);
  },

  /** Every student of the school (all statuses), 100 per request, so counts and lists are not cut off at one page. */
  async fetchAllStudents(): Promise<BackendStudent[]> {
    const rows: BackendStudent[] = [];
    // Pages can overlap when the list is re-ordered between requests, so a student is only kept once.
    const seen = new Set<string>();
    for (let page = 1; page <= 100; page++) {
      const result = await apiRequest<BackendStudent[]>(`/api/students?page=${page}&limit=100`);
      if (!Array.isArray(result)) throw new Error('Invalid student API response');
      for (const row of result) {
        const id = String(row.id);
        if (seen.has(id)) continue;
        seen.add(id);
        rows.push(row);
      }
      if (result.length < 100) return rows;
    }
    throw new Error('Too many students to load');
  },

  async fetchStudentById(
    id: string,
    session?: StudentDocumentSession,
  ): Promise<BackendStudent> {
    const options = await studentWriteOptions(session);

    const student = await apiRequest<BackendStudent>(
      `/api/students/${encodeURIComponent(id)}`,
      options,
    );

    if (session) {
      await assertDocumentSession(session);
    }

    return student;
  },

  async createStudent(
    payload: CreateStudentPayload,
    session?: StudentDocumentSession,
  ): Promise<BackendStudent> {
    const options = await studentWriteOptions(session);

    return apiRequest<BackendStudent>('/api/students', {
      ...options,
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateStudent(
    id: string,
    payload: UpdateStudentPayload,
    session?: StudentDocumentSession,
  ): Promise<BackendStudent> {
    const options = await studentWriteOptions(session);

    return apiRequest<BackendStudent>(`/api/students/${encodeURIComponent(id)}`, {
      ...options,
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async synchronizeGuardianContact(
    studentId: string,
    guardianId: string,
    payload: Partial<Pick<
      BackendGuardian,
      'fullName' | 'phone' | 'email' |
      'occupation' | 'addressLine1'
    >>,
    session: StudentDocumentSession,
  ): Promise<{
    guardian: BackendGuardian;
    linkedStudentCount: number;
  }> {
    if (
      !/^[1-9]\d*$/.test(studentId) ||
      !/^[1-9]\d*$/.test(guardianId)
    ) {
      throw new Error('Invalid student or guardian ID.');
    }

    if (!session) {
      throw new Error('Authenticated session required.');
    }

    const allowed = [
      'fullName',
      'phone',
      'email',
      'occupation',
      'addressLine1',
    ];

    const keys = Object.keys(payload);

    if (
      keys.length === 0 ||
      keys.some((key) => !allowed.includes(key))
    ) {
      throw new Error('Invalid guardian contact fields.');
    }

    const options = await studentWriteOptions(session);

    const result = await apiRequest<{
      guardian: BackendGuardian;
      linkedStudentCount: number;
    }>(
      `/api/students/${encodeURIComponent(studentId)}/guardians/${encodeURIComponent(guardianId)}/contact`,
      {
        ...options,
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );

    await assertDocumentSession(session);

    if (
      !result?.guardian ||
      String(result.guardian.id) !== guardianId ||
      !Number.isInteger(result.linkedStudentCount) ||
      result.linkedStudentCount < 1
    ) {
      throw new Error('Unexpected synchronization response.');
    }

    return result;
  },

  async updateGuardian(
    guardianId: string,
    payload: Partial<Pick<
      BackendGuardian,
      'fullName' | 'phone' | 'email' |
      'occupation' | 'addressLine1'
    >>,
    session: StudentDocumentSession,
  ): Promise<BackendGuardian> {
    if (!/^[1-9]\d*$/.test(guardianId)) {
      throw new Error('Invalid guardian ID.');
    }

    if (!session) {
      throw new Error('Authenticated session required.');
    }

    const allowed = [
      'fullName',
      'phone',
      'email',
      'occupation',
      'addressLine1',
    ];

    const keys = Object.keys(payload);

    if (
      keys.length === 0 ||
      keys.some((key) => !allowed.includes(key))
    ) {
      throw new Error('Invalid guardian update fields.');
    }

    const options = await studentWriteOptions(session);

    const guardian = await apiRequest<BackendGuardian>(
      `/api/guardians/${encodeURIComponent(guardianId)}`,
      {
        ...options,
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );

    await assertDocumentSession(session);

    if (String(guardian.id) !== guardianId) {
      throw new Error('Unexpected guardian record.');
    }

    return guardian;
  },

  async linkStudentGuardian(
    studentId: string,
    payload: LinkStudentGuardianPayload,
    session?: StudentDocumentSession,
  ): Promise<BackendGuardian[]> {
    const options = await studentWriteOptions(session);

    return apiRequest<BackendGuardian[]>(`/api/students/${encodeURIComponent(studentId)}/guardians`, {
      ...options,
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async createTransportAssignment(
    payload: CreateTransportAssignmentPayload,
    session?: StudentDocumentSession,
  ): Promise<unknown> {
    const options = await studentWriteOptions(session);

    return apiRequest<unknown>('/api/transport-assignments', {
      ...options,
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};

/**
 * Loads all lookup datasets needed by Add / Edit Student in parallel.
 * Tolerates partial 403/404 permissions per resource while surfacing network failures.
 */
export async function loadStudentFormLookups(): Promise<StudentFormLookups> {
  const failedSources: string[] = [];
  const [classes, sections, houses, routes, pickupPoints, schedules, students] = await Promise.all([
    safeLookup('classes', () => studentsApi.fetchClasses(), [], failedSources),
    safeLookup('sections', () => studentsApi.fetchSections(), [], failedSources),
    safeLookup('houses', () => studentsApi.fetchStudentHouses(), [], failedSources),
    safeLookup('routes', () => studentsApi.fetchTransportRoutes(), [], failedSources),
    safeLookup('pickupPoints', () => studentsApi.fetchPickupPoints(), [], failedSources),
    safeLookup('schedules', () => studentsApi.fetchRouteSchedules(), [], failedSources),
    safeLookup('students', () => studentsApi.fetchStudents(100), [], failedSources),
  ]);

  return {
    classes: classes.filter((c) => c.status !== 'inactive'),
    sections: sections.filter((s) => s.status !== 'inactive'),
    houses: houses.filter((h) => h.isActive !== false),
    routes: routes.filter((r) => r.status !== 'inactive'),
    pickupPoints,
    schedules,
    students,
    loaded: true,
    failedSources,
  };
}

const BACKEND_TO_FORM_FIELD: Record<string, string> = {
  admissionNo: 'admissionNo',
  firstName: 'firstName',
  lastName: 'lastName',
  dob: 'dob',
  admittedOn: 'joinedOn',
  gender: 'gender',
  bloodGroup: 'bloodGroup',
  socialCategory: 'category',
  studentHouseId: 'house',
  fatherName: 'fatherName',
  fatherPhone: 'fatherPhone',
  fatherEmail: 'fatherEmail',
  fatherOccupation: 'fatherOccupation',
  motherName: 'motherName',
  motherPhone: 'motherPhone',
  motherEmail: 'motherEmail',
  motherOccupation: 'motherOccupation',
  addressLine1: 'addressLine1',
  postalCode: 'pincode',
  addressLine2: 'permAddressLine1',
  status: 'status',
  leftOn: 'status',
  'guardian.fullName': 'guardianName',
  'guardian.phone': 'guardianPhone',
  'guardian.email': 'guardianEmail',
  'guardian.occupation': 'guardianOccupation',
  'guardian.addressLine1': 'guardianAddress',
  routeId: 'routeId',
  pickupPointId: 'pickupPointId',
};

export function extractApiErrors(error: unknown): { message: string; fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};
  if (!(error instanceof ApiError)) {
    return {
      message: error instanceof Error ? error.message : 'Unable to save student. Please try again.',
      fieldErrors,
    };
  }

  const data = error.data as { message?: string; errors?: { field?: string; message?: string }[] } | undefined;
  if (Array.isArray(data?.errors)) {
    for (const item of data.errors) {
      if (item?.field && item?.message) {
        const mapped = BACKEND_TO_FORM_FIELD[item.field] ?? item.field;
        if (!fieldErrors[mapped]) fieldErrors[mapped] = item.message;
      }
    }
  }

  if (error.status === 409 && /admission number/i.test(error.message)) {
    fieldErrors.admissionNo = error.message;
  }

  return {
    message: error.message || 'Unable to save student. Please try again.',
    fieldErrors,
  };
}

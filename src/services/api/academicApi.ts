/**
 * Backend API clients for the Academic modules other than Classes (see classesApi.ts): Sections, Subjects and Classrooms.
 *
 *   Sections    /api/sections      GET list (page, limit, classId, status) · GET :id · POST · PATCH :id · DELETE :id
 *               view: classes.view; create / edit / delete: classes.create / classes.edit / classes.delete
 *   Subjects    /api/subjects      GET list (page, limit, q, subjectType, status) · GET :id · POST · PATCH :id · DELETE :id
 *               view: subjects.view; create / edit / delete: subjects.create / subjects.edit / subjects.delete
 *   Classrooms  there is NO classrooms API (no list / create / update / delete). The only classroom data the backend
 *               exposes is inside GET /api/timetable-planner/state (needs timetable.edit), so Classrooms are read-only.
 *
 * Tokens, the X-Client header and the 401 refresh are handled by `apiRequest`.
 */
import { ApiError, apiRequest } from './authApi';

const PAGE_SIZE = 100;
const MAX_PAGES = 50;

const idPath = (id: string, noun: string) => {
  const value = String(id);
  if (!/^[1-9]\d*$/.test(value)) throw new Error(`Invalid ${noun} id`);
  return encodeURIComponent(value);
};

/** Every row of a paged list endpoint (100 per request). */
async function listAll<T>(path: string, noun: string): Promise<T[]> {
  const rows: T[] = [];
  const sep = path.includes('?') ? '&' : '?';
  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = await apiRequest<T[]>(`${path}${sep}page=${page}&limit=${PAGE_SIZE}`, { method: 'GET' });
    if (!Array.isArray(result)) throw new Error(`Invalid ${noun} response from the server.`);
    rows.push(...result);
    if (result.length < PAGE_SIZE) return rows;
  }
  throw new Error(`Too many ${noun} records to load.`);
}

/** A readable message for a failed request: field messages when the server sent them, otherwise its message. */
export function academicApiError(error: unknown, noun: string, fallback = 'Something went wrong. Please try again.'): Error {
  if (!(error instanceof ApiError)) return error instanceof Error ? error : new Error(fallback);
  const data = error.data as { errors?: { field?: string; message?: string }[] } | undefined;
  const details = Array.isArray(data?.errors)
    ? data.errors.filter((e) => e?.message).map((e) => (e.field ? `${e.field}: ${e.message}` : String(e.message)))
    : [];
  if (error.status === 403) return new Error('You do not have permission to do this.');
  if (error.status === 404) return new Error(`This ${noun} no longer exists. Refresh the list.`);
  return new Error(details.length ? `${error.message}\n${details.join('\n')}` : error.message || fallback);
}

/* ------------------------------------------------ Sections ------------------------------------------------ */

export type ActiveStatus = 'active' | 'inactive';
export type SectionShift = 'morning' | 'afternoon' | 'evening';

export interface BackendSection {
  id: string;
  classId: string;
  /** On the list only (joined from the class). */
  className?: string;
  name: string;
  capacity: number;
  defaultClassroomId?: string | null;
  shift?: SectionShift | string | null;
  medium?: string | null;
  status: ActiveStatus;
}

export interface CreateSectionPayload {
  classId: string;
  name: string;
  capacity: number;
  defaultClassroomId?: string | null;
  shift?: SectionShift;
  medium?: string | null;
  status?: ActiveStatus;
}

/** A section never moves to another class, so `classId` is not editable. */
export type UpdateSectionPayload = Partial<Omit<CreateSectionPayload, 'classId'>>;

const asSection = (r: BackendSection): BackendSection => ({ ...r, id: String(r.id), classId: String(r.classId) });

export const sectionsApi = {
  async list(): Promise<BackendSection[]> {
    return (await listAll<BackendSection>('/api/sections', 'sections')).map(asSection);
  },
  async create(payload: CreateSectionPayload): Promise<BackendSection> {
    const r = await apiRequest<BackendSection>('/api/sections', { method: 'POST', body: JSON.stringify(payload) });
    if (!r || !/^[1-9]\d*$/.test(String(r.id))) throw new Error('The server did not confirm the new section.');
    return asSection(r);
  },
  async update(id: string, payload: UpdateSectionPayload): Promise<BackendSection> {
    const r = await apiRequest<BackendSection>(`/api/sections/${idPath(id, 'section')}`, { method: 'PATCH', body: JSON.stringify(payload) });
    if (!r || String(r.id) !== String(id)) throw new Error('The server did not confirm the section update.');
    return asSection(r);
  },
  async remove(id: string): Promise<void> {
    await apiRequest<null>(`/api/sections/${idPath(id, 'section')}`, { method: 'DELETE' });
  },
};

/* ------------------------------------------------ Subjects ------------------------------------------------ */

export type SubjectType = 'core' | 'elective' | 'co_curricular' | 'language';

export interface BackendSubject {
  id: string;
  code: string;
  name: string;
  subjectType: SubjectType | string;
  credits?: string | number | null;
  color?: string | null;
  departmentId?: string | null;
  status: ActiveStatus;
}

export interface CreateSubjectPayload {
  code: string;
  name: string;
  subjectType: SubjectType;
  credits?: number | null;
  color?: string | null;
  departmentId?: string | null;
  status?: ActiveStatus;
}

export type UpdateSubjectPayload = Partial<CreateSubjectPayload>;

const asSubject = (r: BackendSubject): BackendSubject => ({ ...r, id: String(r.id) });

export const subjectsApi = {
  async list(): Promise<BackendSubject[]> {
    return (await listAll<BackendSubject>('/api/subjects', 'subjects')).map(asSubject);
  },
  async create(payload: CreateSubjectPayload): Promise<BackendSubject> {
    const r = await apiRequest<BackendSubject>('/api/subjects', { method: 'POST', body: JSON.stringify(payload) });
    if (!r || !/^[1-9]\d*$/.test(String(r.id))) throw new Error('The server did not confirm the new subject.');
    return asSubject(r);
  },
  async update(id: string, payload: UpdateSubjectPayload): Promise<BackendSubject> {
    const r = await apiRequest<BackendSubject>(`/api/subjects/${idPath(id, 'subject')}`, { method: 'PATCH', body: JSON.stringify(payload) });
    if (!r || String(r.id) !== String(id)) throw new Error('The server did not confirm the subject update.');
    return asSubject(r);
  },
  async remove(id: string): Promise<void> {
    await apiRequest<null>(`/api/subjects/${idPath(id, 'subject')}`, { method: 'DELETE' });
  },
};

/* ----------------------------------------------- Classrooms ----------------------------------------------- */

export interface BackendClassroom {
  id: string;
  /** The room's name, or its code when it has no name. */
  name: string;
  /** classroom | lab | hall | staff_room | other */
  type: string;
  capacity: number | null;
  groupId: string | null;
  groupName: string;
}

interface PlannerState {
  rooms?: { id: string; name: string; type: string; capacity: number | null; groupId: string | null }[];
  roomGroups?: { id: string; name: string }[];
}

export const classroomsApi = {
  /** Read-only: the school's active rooms, from the timetable planner state (needs the timetable.edit permission). */
  async list(): Promise<BackendClassroom[]> {
    const state = await apiRequest<PlannerState>('/api/timetable-planner/state', { method: 'GET' });
    if (!state || !Array.isArray(state.rooms)) throw new Error('Invalid classrooms response from the server.');
    const groups = new Map((Array.isArray(state.roomGroups) ? state.roomGroups : []).map((g) => [String(g.id), g.name]));
    return state.rooms.map((r) => ({
      id: String(r.id),
      name: r.name ?? '',
      type: r.type ?? 'classroom',
      capacity: r.capacity ?? null,
      groupId: r.groupId ? String(r.groupId) : null,
      groupName: r.groupId ? groups.get(String(r.groupId)) ?? '' : '',
    }));
  },
};

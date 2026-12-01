/**
 * Backend API client for the Classes module (the school's classes: Grade 1, Grade 10 ...).
 *
 *   GET    /api/classes?page&limit&q&status   list (each row carries `sectionCount`)      classes.view
 *   GET    /api/classes/:id                   one class with its sections and subjects    classes.view
 *   POST   /api/classes                       create                                       classes.create
 *   PATCH  /api/classes/:id                   update (any of the fields)                  classes.edit
 *   DELETE /api/classes/:id                   soft delete (409 while it still has sections) classes.delete
 *
 * Only an administrator holds create / edit / delete in the default roles; a teacher can view.
 * Tokens, the X-Client header and the 401 refresh are handled by `apiRequest`.
 */
import { ApiError, apiRequest } from './authApi';

export type BackendClassStatus = 'active' | 'inactive';

export interface BackendClass {
  id: string;
  gradeLevel: number;
  name: string;
  code: string;
  stream?: string | null;
  category?: string | null;
  displayOrder?: number;
  status: BackendClassStatus;
  /** Only on the list: how many sections the class has. */
  sectionCount?: number;
}

export interface BackendClassSection {
  id: string;
  classId: string;
  name: string;
  capacity: number;
  shift?: string | null;
  medium?: string | null;
  status: BackendClassStatus;
}

export interface BackendClassSubject {
  subjectId: string;
  code: string;
  name: string;
  isElective: boolean;
  periodsPerWeek?: number | null;
  examMarks: string | number;
  internalMarks: string | number;
  passMarks?: string | number | null;
}

export interface BackendClassDetail extends BackendClass {
  sections: BackendClassSection[];
  subjects: BackendClassSubject[];
}

export interface CreateClassPayload {
  gradeLevel: number;
  name: string;
  code: string;
  stream?: string | null;
  category?: string | null;
  displayOrder?: number;
  status?: BackendClassStatus;
}

export type UpdateClassPayload = Partial<CreateClassPayload>;

const PAGE_SIZE = 100;
const MAX_PAGES = 50;
const idPath = (id: string) => {
  const value = String(id);
  if (!/^[1-9]\d*$/.test(value)) throw new Error('Invalid class id');
  return encodeURIComponent(value);
};

const asClass = (raw: BackendClass): BackendClass => ({ ...raw, id: String(raw.id) });

/** A readable message for a failed request: the server's field messages when it sent them, otherwise its message. */
export function classApiError(error: unknown, fallback = 'Something went wrong. Please try again.'): Error {
  if (!(error instanceof ApiError)) return error instanceof Error ? error : new Error(fallback);
  const data = error.data as { errors?: { field?: string; message?: string }[] } | undefined;
  const details = Array.isArray(data?.errors)
    ? data.errors.filter((e) => e?.message).map((e) => (e.field ? `${e.field}: ${e.message}` : String(e.message)))
    : [];
  if (error.status === 403) return new Error('You do not have permission to do this.');
  if (error.status === 404) return new Error('This class no longer exists. Refresh the list.');
  return new Error(details.length ? `${error.message}\n${details.join('\n')}` : error.message || fallback);
}

export const classesApi = {
  /** Every class of the school (pages through the list, 100 at a time). */
  async list(): Promise<BackendClass[]> {
    const rows: BackendClass[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const result = await apiRequest<BackendClass[]>(`/api/classes?page=${page}&limit=${PAGE_SIZE}`, { method: 'GET' });
      if (!Array.isArray(result)) throw new Error('Invalid classes response from the server.');
      rows.push(...result.map(asClass));
      if (result.length < PAGE_SIZE) return rows;
    }
    throw new Error('Too many classes to load.');
  },

  async get(id: string): Promise<BackendClassDetail> {
    const result = await apiRequest<BackendClassDetail>(`/api/classes/${idPath(id)}`, { method: 'GET' });
    if (!result || typeof result !== 'object') throw new Error('Invalid class response from the server.');
    return {
      ...result,
      id: String(result.id),
      sections: Array.isArray(result.sections) ? result.sections : [],
      subjects: Array.isArray(result.subjects) ? result.subjects : [],
    };
  },

  async create(payload: CreateClassPayload): Promise<BackendClass> {
    const result = await apiRequest<BackendClass>('/api/classes', { method: 'POST', body: JSON.stringify(payload) });
    if (!result || !/^[1-9]\d*$/.test(String(result.id))) throw new Error('The server did not confirm the new class.');
    return asClass(result);
  },

  async update(id: string, payload: UpdateClassPayload): Promise<BackendClass> {
    const result = await apiRequest<BackendClass>(`/api/classes/${idPath(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
    if (!result || String(result.id) !== String(id)) throw new Error('The server did not confirm the class update.');
    return asClass(result);
  },

  async remove(id: string): Promise<void> {
    await apiRequest<null>(`/api/classes/${idPath(id)}`, { method: 'DELETE' });
  },
};

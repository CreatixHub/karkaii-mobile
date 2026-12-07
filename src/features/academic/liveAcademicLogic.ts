/**
 * Mapping and rules for the live Sections and Subjects modules (no React Native imports, so it can be tested in Node).
 * Limits and formats follow the backend schemas (backend/src/modules/classes and subjects `*.schemas.ts`).
 */
import type { FormValues } from '@/features/engine/types';
import type {
  ActiveStatus,
  BackendSection,
  BackendSubject,
  CreateSectionPayload,
  CreateSubjectPayload,
  SectionShift,
  SubjectType,
  UpdateSectionPayload,
  UpdateSubjectPayload,
} from '@/services/api/academicApi';

export const STATUS_OPTIONS = [
  { label: 'Active', value: 'active' },
  { label: 'Inactive', value: 'inactive' },
];
export const statusLabel = (s: string) => (s === 'inactive' ? 'Inactive' : s === 'active' ? 'Active' : s);
export const asStatus = (v: unknown): ActiveStatus => (v === 'inactive' ? 'inactive' : 'active');

/* ----------------------------------------------- Sections ----------------------------------------------- */

export interface LiveSection {
  id: string;
  classId: string;
  className: string;
  name: string;
  capacity: number;
  shift: string;
  medium: string;
  status: string;
}

export const SHIFT_OPTIONS = [
  { label: 'Morning', value: 'morning' },
  { label: 'Afternoon', value: 'afternoon' },
  { label: 'Evening', value: 'evening' },
];
export const BASE_MEDIUMS = ['English', 'Hindi', 'Tamil'];
export const shiftLabel = (s: string) => SHIFT_OPTIONS.find((o) => o.value === s)?.label ?? s;

export const MAX_SECTION_NAME = 20;
export const MAX_CAPACITY = 500;
const MAX_MEDIUM = 40;

export const toLiveSection = (b: BackendSection, classNames?: Map<string, string>): LiveSection => ({
  id: String(b.id),
  classId: String(b.classId),
  className: b.className ?? classNames?.get(String(b.classId)) ?? '',
  name: b.name ?? '',
  capacity: Number(b.capacity) || 0,
  shift: b.shift ?? 'morning',
  medium: b.medium ?? '',
  status: b.status ?? 'active',
});

export function validateSectionForm(v: FormValues, { existing, rows }: { existing?: LiveSection; rows: LiveSection[] }): Record<string, string> {
  const e: Record<string, string> = {};
  const name = String(v.name ?? '').trim();
  const classId = String(v.classId ?? '');
  const capacity = Number(v.capacity);
  const medium = String(v.medium ?? '').trim();

  if (name.length > MAX_SECTION_NAME) e.name = `Section name must be ${MAX_SECTION_NAME} characters or less`;
  else if (name && classId && rows.some((r) => r.id !== existing?.id && r.classId === classId && r.name.trim().toLowerCase() === name.toLowerCase())) {
    e.name = 'This class already has a section with that name';
  }
  if (String(v.capacity ?? '').trim() !== '') {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY) e.capacity = `Capacity must be a whole number from 1 to ${MAX_CAPACITY}`;
  }
  if (medium.length > MAX_MEDIUM) e.medium = `Medium must be ${MAX_MEDIUM} characters or less`;
  return e;
}

const shiftOf = (v: FormValues): SectionShift => (v.shift === 'afternoon' || v.shift === 'evening' ? v.shift : 'morning');

export function toCreateSectionPayload(v: FormValues): CreateSectionPayload {
  const medium = String(v.medium ?? '').trim();
  return {
    classId: String(v.classId ?? ''),
    name: String(v.name ?? '').trim(),
    capacity: Number(v.capacity),
    shift: shiftOf(v),
    ...(medium ? { medium } : {}),
    status: asStatus(v.status),
  };
}

export function toUpdateSectionPayload(v: FormValues): UpdateSectionPayload {
  const medium = String(v.medium ?? '').trim();
  return {
    name: String(v.name ?? '').trim(),
    capacity: Number(v.capacity),
    shift: shiftOf(v),
    medium: medium || null,
    status: asStatus(v.status),
  };
}

/* ----------------------------------------------- Subjects ----------------------------------------------- */

export interface LiveSubject {
  id: string;
  code: string;
  name: string;
  /** Backend value: core | elective | co_curricular | language. */
  subjectType: string;
  credits: string;
  color: string;
  status: string;
}

export const SUBJECT_TYPE_OPTIONS = [
  { label: 'Core', value: 'core' },
  { label: 'Elective', value: 'elective' },
  { label: 'Co-curricular', value: 'co_curricular' },
  { label: 'Language', value: 'language' },
];
export const subjectTypeLabel = (t: string) => SUBJECT_TYPE_OPTIONS.find((o) => o.value === t)?.label ?? t;

export const SUBJECT_CODE_RULE = /^[A-Z0-9_-]{2,20}$/;

export const toLiveSubject = (b: BackendSubject): LiveSubject => ({
  id: String(b.id),
  code: b.code ?? '',
  name: b.name ?? '',
  subjectType: b.subjectType ?? 'core',
  credits: b.credits === null || b.credits === undefined || b.credits === '' ? '' : String(Number(b.credits)),
  color: b.color ?? '',
  status: b.status ?? 'active',
});

export const subjectCodeOf = (v: unknown) => String(v ?? '').trim().toUpperCase();

export function validateSubjectForm(v: FormValues, { existing, rows }: { existing?: LiveSubject; rows: LiveSubject[] }): Record<string, string> {
  const e: Record<string, string> = {};
  const name = String(v.name ?? '').trim();
  const code = subjectCodeOf(v.code);

  if (name) {
    if (name.length < 2 || name.length > 100) e.name = 'Name must be 2 to 100 characters';
    else if (rows.some((r) => r.id !== existing?.id && r.name.trim().toLowerCase() === name.toLowerCase())) e.name = 'A subject with this name already exists';
  }
  if (code) {
    if (!SUBJECT_CODE_RULE.test(code)) e.code = 'Code: 2 to 20 letters, digits, - or _ (no spaces)';
    else if (rows.some((r) => r.id !== existing?.id && r.code.trim().toUpperCase() === code)) e.code = 'This subject code is already used';
  }
  if (String(v.credits ?? '').trim() !== '') {
    const credits = Number(v.credits);
    if (!Number.isFinite(credits) || credits < 0 || credits > 99.9) e.credits = 'Credits must be a number from 0 to 99.9';
  }
  return e;
}

const subjectTypeOf = (v: FormValues): SubjectType =>
  v.subjectType === 'elective' || v.subjectType === 'co_curricular' || v.subjectType === 'language' ? v.subjectType : 'core';

export function toCreateSubjectPayload(v: FormValues): CreateSubjectPayload {
  const credits = String(v.credits ?? '').trim();
  return {
    code: subjectCodeOf(v.code),
    name: String(v.name ?? '').trim(),
    subjectType: subjectTypeOf(v),
    ...(credits !== '' ? { credits: Number(credits) } : {}),
    status: asStatus(v.status),
  };
}

export function toUpdateSubjectPayload(v: FormValues): UpdateSubjectPayload {
  const credits = String(v.credits ?? '').trim();
  return {
    code: subjectCodeOf(v.code),
    name: String(v.name ?? '').trim(),
    subjectType: subjectTypeOf(v),
    credits: credits === '' ? null : Number(credits),
    status: asStatus(v.status),
  };
}

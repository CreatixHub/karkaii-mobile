/**
 * Mapping and rules for the live Classes module (no React Native imports, so it can be tested in Node).
 *
 * The mobile form keeps its existing fields: Class Name, Numeral, Category and Status. The backend stores a class as
 *   name, code, gradeLevel (required number used for sorting), category (free text), stream, displayOrder, status.
 * so the Numeral is saved as the class `code`, and `gradeLevel` is worked out from it (a number or a roman numeral).
 */
import type { FormValues } from '@/features/engine/types';
import type { BackendClass, BackendClassStatus, CreateClassPayload, UpdateClassPayload } from '@/services/api/classesApi';

/** A class as the Classes screen shows it. `numeral` is the backend `code`. */
export interface LiveClass {
  id: string;
  name: string;
  numeral: string;
  category: string;
  /** Backend status value: 'active' | 'inactive'. */
  status: BackendClassStatus | string;
  gradeLevel: number;
  stream: string;
  displayOrder: number;
  sectionCount: number;
}

export const toLiveClass = (b: BackendClass): LiveClass => ({
  id: String(b.id),
  name: b.name ?? '',
  numeral: b.code ?? '',
  category: b.category ?? '',
  status: b.status ?? 'active',
  gradeLevel: Number.isFinite(Number(b.gradeLevel)) ? Number(b.gradeLevel) : 0,
  stream: b.stream ?? '',
  displayOrder: Number(b.displayOrder ?? 0) || 0,
  sectionCount: Number(b.sectionCount ?? 0) || 0,
});

export const BASE_CATEGORIES = ['Primary', 'Middle', 'Secondary'];
export const STATUS_OPTIONS = [
  { label: 'Active', value: 'active' },
  { label: 'Inactive', value: 'inactive' },
];

export const CODE_RULE = /^[A-Z0-9_-]{1,20}$/;
export const MAX_NAME = 60;
export const MAX_CATEGORY = 40;
const MAX_GRADE = 20;

const ROMAN: Record<string, number> = {
  I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10,
  XI: 11, XII: 12, XIII: 13, XIV: 14, XV: 15, XVI: 16, XVII: 17, XVIII: 18, XIX: 19, XX: 20,
};

/** 10 -> 10, "X" -> 10, "XI" -> 11; anything else -> null. */
export function gradeFromNumeral(text: unknown): number | null {
  const t = String(text ?? '').trim().toUpperCase();
  if (/^\d{1,2}$/.test(t)) {
    const n = Number(t);
    return n <= MAX_GRADE ? n : null;
  }
  return ROMAN[t] ?? null;
}

/** Last resort for a class named like "Grade XI" or "Class 7". */
export function gradeFromName(name: unknown): number | null {
  const m = /(?:^|\s)(\d{1,2}|[IVX]{1,5})\s*$/i.exec(String(name ?? '').trim());
  return m ? gradeFromNumeral(m[1]) : null;
}

export const codeOf = (numeral: unknown) => String(numeral ?? '').trim().toUpperCase();

export interface ClassFormContext {
  existing?: LiveClass;
  rows: LiveClass[];
}

/** The same rules the server enforces, plus the existing "name / numeral already used" checks, so mistakes show on the field. */
export function validateClassForm(v: FormValues, { existing, rows }: ClassFormContext): Record<string, string> {
  const e: Record<string, string> = {};
  const name = String(v.name ?? '').trim();
  const code = codeOf(v.numeral);
  const category = String(v.category ?? '').trim();

  if (name.length > MAX_NAME) e.name = `Class name must be ${MAX_NAME} characters or less`;
  else if (name && rows.some((r) => r.id !== existing?.id && r.name.trim().toLowerCase() === name.toLowerCase())) e.name = 'A class with this name already exists';

  if (code) {
    if (!CODE_RULE.test(code)) e.numeral = 'Numeral: up to 20 letters, digits, - or _ (no spaces)';
    else if (rows.some((r) => r.id !== existing?.id && r.numeral.trim().toUpperCase() === code)) e.numeral = 'This numeral is already used';
    else if (gradeFromNumeral(code) === null && gradeFromName(name) === null && !(existing && existing.numeral.toUpperCase() === code)) {
      e.numeral = 'Use the grade number or roman numeral (e.g. 10 or X) so classes sort in order';
    }
  }

  if (category.length > MAX_CATEGORY) e.category = `Category must be ${MAX_CATEGORY} characters or less`;
  return e;
}

/** The grade level to save: from the numeral, then the name, then (when editing and the numeral is unchanged) the one already saved. */
export function resolveGradeLevel(v: FormValues, existing?: Pick<LiveClass, 'numeral' | 'gradeLevel'>): number | null {
  const code = codeOf(v.numeral);
  return gradeFromNumeral(code) ?? gradeFromName(v.name) ?? (existing && existing.numeral.toUpperCase() === code ? existing.gradeLevel : null);
}

export function toCreatePayload(v: FormValues): CreateClassPayload {
  const gradeLevel = resolveGradeLevel(v);
  if (gradeLevel === null) throw new Error('Use the grade number or roman numeral (e.g. 10 or X) as the numeral.');
  const category = String(v.category ?? '').trim();
  return {
    name: String(v.name ?? '').trim(),
    code: codeOf(v.numeral),
    gradeLevel,
    ...(category ? { category } : {}),
    status: v.status === 'inactive' ? 'inactive' : 'active',
  };
}

export function toUpdatePayload(v: FormValues, existing?: Pick<LiveClass, 'numeral' | 'gradeLevel'>): UpdateClassPayload {
  const gradeLevel = resolveGradeLevel(v, existing);
  if (gradeLevel === null) throw new Error('Use the grade number or roman numeral (e.g. 10 or X) as the numeral.');
  const category = String(v.category ?? '').trim();
  return {
    name: String(v.name ?? '').trim(),
    code: codeOf(v.numeral),
    gradeLevel,
    category: category || null,
    status: v.status === 'inactive' ? 'inactive' : 'active',
  };
}

export const statusLabel = (status: string) => (status === 'inactive' ? 'Inactive' : status === 'active' ? 'Active' : status);

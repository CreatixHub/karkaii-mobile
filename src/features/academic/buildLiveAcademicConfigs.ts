/**
 * The Sections, Subjects and Classrooms pages on live data. Each keeps the existing card, detail sheet, views, filters,
 * sorts and form of its local page, loaded from the school server instead of the on-device store.
 * (Classes are in buildLiveClassesConfig.ts.)
 */
import React from 'react';
import type { ResourceApi } from '@/features/engine/ResourceApi';
import type { ResourceConfig } from '@/features/engine/types';
import type { Option } from '@/ui/Fields';
import { academicApiError, classroomsApi, sectionsApi, subjectsApi, type BackendClassroom } from '@/services/api/academicApi';
import { classesApi } from '@/services/api/classesApi';
import { LiveSubjectDetail } from './LiveSubjectDetail';
import {
  BASE_MEDIUMS,
  MAX_CAPACITY,
  SHIFT_OPTIONS,
  STATUS_OPTIONS,
  SUBJECT_TYPE_OPTIONS,
  shiftLabel,
  statusLabel,
  subjectTypeLabel,
  toCreateSectionPayload,
  toCreateSubjectPayload,
  toLiveSection,
  toLiveSubject,
  toUpdateSectionPayload,
  toUpdateSubjectPayload,
  validateSectionForm,
  validateSubjectForm,
  type LiveSection,
  type LiveSubject,
} from './liveAcademicLogic';

const tone = (status: string) => (status === 'active' ? ('success' as const) : ('neutral' as const));
const dash = (v: string | number | undefined | null) => (v === undefined || v === null || v === '' ? '—' : v);

/* ================================================= Sections ================================================= */

/** The school's classes (for the Class dropdown) and the mediums seen so far; filled by each list load. */
let classOptions: Option[] = [];
let classNameById = new Map<string, string>();
const mediums = new Set<string>(BASE_MEDIUMS);
const mediumOptions = (): Option[] => [...mediums].map((m) => ({ label: m, value: m }));

const rememberMedium = (s: LiveSection) => s.medium && mediums.add(s.medium);

export const liveSectionsApi: ResourceApi<LiveSection> = {
  async list() {
    try {
      const [classes, sections] = await Promise.all([classesApi.list(), sectionsApi.list()]);
      classNameById = new Map(classes.map((c) => [String(c.id), c.name]));
      classOptions = classes.filter((c) => c.status !== 'inactive').map((c) => ({ label: c.name, value: String(c.id), hint: c.code }));
      const rows = sections.map((s) => toLiveSection(s, classNameById));
      rows.forEach(rememberMedium);
      return rows;
    } catch (error) {
      throw academicApiError(error, 'section', 'Unable to load sections.');
    }
  },
  async create(values) {
    try {
      const row = toLiveSection(await sectionsApi.create(toCreateSectionPayload(values)), classNameById);
      rememberMedium(row);
      return row;
    } catch (error) {
      throw academicApiError(error, 'section', 'Unable to add the section.');
    }
  },
  async update(id, values) {
    try {
      const row = toLiveSection(await sectionsApi.update(id, toUpdateSectionPayload(values)), classNameById);
      rememberMedium(row);
      return row;
    } catch (error) {
      throw academicApiError(error, 'section', 'Unable to update the section.');
    }
  },
  async remove(id) {
    try {
      await sectionsApi.remove(id);
    } catch (error) {
      throw academicApiError(error, 'section', 'Unable to delete the section.');
    }
  },
};

const sectionTitle = (r: LiveSection) => `${r.className || 'Class'} - ${r.name}`;

export const liveSectionsCfg: ResourceConfig<LiveSection> = {
  entity: 'Section',
  collection: 'sections',
  api: liveSectionsApi,

  searchPlaceholder: 'Search section, class, shift…',
  searchText: (r) => `${sectionTitle(r)} ${r.shift} ${r.medium}`,
  code: (r) => `${shiftLabel(r.shift)} shift`,
  title: sectionTitle,
  subtitle: (r) => `Capacity ${r.capacity}`,
  status: (r) => ({ label: statusLabel(r.status), tone: tone(r.status) }),
  badges: (r) => [
    { label: shiftLabel(r.shift), tone: r.shift === 'morning' ? 'info' : 'purple' },
    ...(r.medium ? [{ label: r.medium, tone: 'neutral' as const }] : []),
  ],
  facts: [
    { label: 'Class', value: (r) => dash(r.className) },
    { label: 'Section', value: (r) => r.name },
    { label: 'Capacity', value: (r) => r.capacity },
    { label: 'Shift', value: (r) => shiftLabel(r.shift) },
    { label: 'Medium', value: (r) => dash(r.medium) },
  ],
  detail: [
    {
      title: 'Section',
      items: [
        { label: 'Class', value: (r) => dash(r.className) },
        { label: 'Section', value: (r) => r.name },
        { label: 'Capacity', value: (r) => r.capacity },
        { label: 'Shift', value: (r) => shiftLabel(r.shift) },
        { label: 'Medium', value: (r) => dash(r.medium) },
        { label: 'Status', value: (r) => statusLabel(r.status) },
      ],
    },
  ],
  stats: [
    { label: 'Sections', value: (rows) => rows.length, icon: 'columns' },
    { label: 'Active', value: (rows) => rows.filter((r) => r.status === 'active').length, tone: 'success', icon: 'check-circle' },
    { label: 'Inactive', value: (rows) => rows.filter((r) => r.status === 'inactive').length, tone: 'info', icon: 'pause-circle' },
    { label: 'Seats', value: (rows) => rows.reduce((n, r) => n + r.capacity, 0), tone: 'purple', icon: 'users' },
  ],
  views: [
    { key: 'all', label: 'All Sections', match: () => true },
    { key: 'active', label: 'Active', match: (r) => r.status === 'active' },
    { key: 'inactive', label: 'Inactive', match: (r) => r.status === 'inactive' },
  ],
  filters: [
    {
      key: 'class',
      label: 'Class',
      options: (rows) => {
        const seen = new Map(rows.map((r) => [r.classId, r.className]));
        return [...seen].map(([value, label]) => ({ label: label || value, value }));
      },
      match: (r, v) => r.classId === v,
    },
    { key: 'shift', label: 'Shift', options: SHIFT_OPTIONS, match: (r, v) => r.shift === v },
    { key: 'status', label: 'Status', options: STATUS_OPTIONS, match: (r, v) => r.status === v },
  ],
  sorts: [
    { key: 'name', label: 'Class & section', compare: (a, b) => a.className.localeCompare(b.className) || a.name.localeCompare(b.name) },
    { key: 'capacity', label: 'Capacity (high to low)', compare: (a, b) => b.capacity - a.capacity },
    { key: 'status', label: 'Status', compare: (a, b) => a.status.localeCompare(b.status) },
  ],

  form: [
    // The Class list is the school's classes from the server; a section never moves to another class, so it is fixed when editing.
    { key: 'classId', label: 'Class', type: 'select', required: true, options: () => classOptions, readOnly: (_v, isEdit) => isEdit },
    { key: 'name', label: 'Section Name', type: 'text', required: true, placeholder: 'e.g. C' },
    { key: 'shift', label: 'Shift', type: 'select', required: true, options: SHIFT_OPTIONS, default: 'morning' },
    { key: 'medium', label: 'Medium', type: 'select', options: mediumOptions },
    { key: 'capacity', label: 'Capacity', type: 'number', required: true, min: 1, max: MAX_CAPACITY, default: 15 },
    { key: 'status', label: 'Status', type: 'select', required: true, options: STATUS_OPTIONS, default: 'active' },
  ],
  validate: (v, ctx) => validateSectionForm(v, ctx),

  // The default roles give create / edit / delete on classes and sections to the administrator only (teachers can view).
  manageRoles: ['admin'],
};

/* ================================================= Subjects ================================================= */

export const liveSubjectsApi: ResourceApi<LiveSubject> = {
  async list() {
    try {
      return (await subjectsApi.list()).map(toLiveSubject);
    } catch (error) {
      throw academicApiError(error, 'subject', 'Unable to load subjects.');
    }
  },
  async create(values) {
    try {
      return toLiveSubject(await subjectsApi.create(toCreateSubjectPayload(values)));
    } catch (error) {
      throw academicApiError(error, 'subject', 'Unable to add the subject.');
    }
  },
  async update(id, values) {
    try {
      return toLiveSubject(await subjectsApi.update(id, toUpdateSubjectPayload(values)));
    } catch (error) {
      throw academicApiError(error, 'subject', 'Unable to update the subject.');
    }
  },
  async remove(id) {
    try {
      await subjectsApi.remove(id);
    } catch (error) {
      throw academicApiError(error, 'subject', 'Unable to delete the subject.');
    }
  },
};

export const liveSubjectsCfg: ResourceConfig<LiveSubject> = {
  entity: 'Subject',
  collection: 'subjects',
  api: liveSubjectsApi,

  searchPlaceholder: 'Search subject or code…',
  searchText: (r) => `${r.name} ${r.code} ${subjectTypeLabel(r.subjectType)}`,
  code: (r) => r.code,
  title: (r) => r.name,
  subtitle: (r) => subjectTypeLabel(r.subjectType),
  status: (r) => ({ label: statusLabel(r.status), tone: tone(r.status) }),
  badges: (r) => [{ label: subjectTypeLabel(r.subjectType), tone: 'primary' }],
  facts: [
    { label: 'Code', value: (r) => r.code },
    { label: 'Category', value: (r) => subjectTypeLabel(r.subjectType) },
    { label: 'Credits', value: (r) => (r.credits === '' ? undefined : r.credits) },
  ],
  detail: [
    {
      title: 'Subject',
      items: [
        { label: 'Name', value: (r) => r.name },
        { label: 'Code', value: (r) => r.code },
        { label: 'Category', value: (r) => subjectTypeLabel(r.subjectType) },
        { label: 'Credits', value: (r) => dash(r.credits) },
        { label: 'Status', value: (r) => statusLabel(r.status) },
      ],
    },
  ],
  liveExtra: (r) => React.createElement(LiveSubjectDetail, { key: r.id, subjectId: r.id }),
  stats: [
    { label: 'Subjects', value: (rows) => rows.length, icon: 'book' },
    { label: 'Active', value: (rows) => rows.filter((r) => r.status === 'active').length, tone: 'success', icon: 'check-circle' },
    { label: 'Inactive', value: (rows) => rows.filter((r) => r.status === 'inactive').length, tone: 'info', icon: 'pause-circle' },
    { label: 'Credits', value: (rows) => rows.reduce((n, r) => n + (Number(r.credits) || 0), 0), tone: 'purple', icon: 'award' },
  ],
  views: [
    { key: 'all', label: 'All Subjects', match: () => true },
    { key: 'active', label: 'Active', match: (r) => r.status === 'active' },
    { key: 'inactive', label: 'Inactive', match: (r) => r.status === 'inactive' },
  ],
  filters: [
    { key: 'category', label: 'Category', options: SUBJECT_TYPE_OPTIONS, match: (r, v) => r.subjectType === v },
    { key: 'status', label: 'Status', options: STATUS_OPTIONS, match: (r, v) => r.status === v },
  ],
  sorts: [
    { key: 'name', label: 'Name (A–Z)', compare: (a, b) => a.name.localeCompare(b.name) },
    { key: 'code', label: 'Code', compare: (a, b) => a.code.localeCompare(b.code) },
    { key: 'category', label: 'Category', compare: (a, b) => a.subjectType.localeCompare(b.subjectType) },
    { key: 'credits', label: 'Credits', compare: (a, b) => (Number(b.credits) || 0) - (Number(a.credits) || 0) },
  ],

  form: [
    { key: 'name', label: 'Name', type: 'text', required: true },
    { key: 'code', label: 'Code', type: 'text', required: true, placeholder: 'e.g. ENG-101' },
    { key: 'subjectType', label: 'Category', type: 'select', required: true, options: SUBJECT_TYPE_OPTIONS, default: 'core' },
    { key: 'credits', label: 'Credits (optional)', type: 'number', min: 0, max: 99.9 },
    { key: 'status', label: 'Status', type: 'select', required: true, options: STATUS_OPTIONS, default: 'active' },
  ],
  validate: (v, ctx) => validateSubjectForm(v, ctx),

  // subjects.create / edit / delete belong to the administrator in the default roles; teachers can view.
  manageRoles: ['admin'],
};

/* ================================================ Classrooms ================================================ */

const typeLabel = (t: string) => t.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export const liveClassroomsApi: ResourceApi<BackendClassroom> = {
  async list() {
    try {
      return await classroomsApi.list();
    } catch (error) {
      throw academicApiError(error, 'classroom', 'Unable to load classrooms.');
    }
  },
  // The backend has no classroom create / update / delete endpoints, so there is nothing to call.
  async create() {
    throw new Error('The school server has no classroom editing yet.');
  },
  async update() {
    throw new Error('The school server has no classroom editing yet.');
  },
};

/** Classrooms, read-only: the backend exposes the school's rooms only through the timetable planner. */
export const liveClassroomsCfg: ResourceConfig<BackendClassroom> = {
  entity: 'Classroom',
  collection: 'classrooms',
  api: liveClassroomsApi,

  searchPlaceholder: 'Search room, type, group…',
  searchText: (r) => `${r.name} ${r.type} ${r.groupName}`,
  title: (r) => r.name,
  subtitle: (r) => typeLabel(r.type),
  badges: (r) => (r.groupName ? [{ label: r.groupName, tone: 'neutral' as const }] : []),
  facts: [
    { label: 'Type', value: (r) => typeLabel(r.type) },
    { label: 'Capacity', value: (r) => (r.capacity === null ? undefined : r.capacity) },
    { label: 'Group', value: (r) => (r.groupName ? r.groupName : undefined) },
  ],
  detail: [
    {
      title: 'Room',
      items: [
        { label: 'Name', value: (r) => r.name },
        { label: 'Type', value: (r) => typeLabel(r.type) },
        { label: 'Capacity', value: (r) => dash(r.capacity) },
        { label: 'Room group', value: (r) => dash(r.groupName) },
      ],
    },
  ],
  stats: [
    { label: 'Rooms', value: (rows) => rows.length, icon: 'monitor' },
    { label: 'Total seats', value: (rows) => rows.reduce((n, r) => n + (r.capacity ?? 0), 0), tone: 'purple', icon: 'grid' },
  ],
  filters: [
    {
      key: 'type',
      label: 'Type',
      options: (rows) => [...new Set(rows.map((r) => r.type))].sort().map((t) => ({ label: typeLabel(t), value: t })),
      match: (r, v) => r.type === v,
    },
  ],
  sorts: [
    { key: 'name', label: 'Name (A–Z)', compare: (a, b) => a.name.localeCompare(b.name) },
    { key: 'capacity', label: 'Capacity (high to low)', compare: (a, b) => (b.capacity ?? 0) - (a.capacity ?? 0) },
  ],

  form: [],
  canCreate: false,
  canEdit: false,
  canDelete: false,
};

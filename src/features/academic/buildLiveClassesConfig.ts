import React from 'react';
import type { ResourceApi } from '@/features/engine/ResourceApi';
import type { Option } from '@/ui/Fields';
import type { ResourceConfig } from '@/features/engine/types';
import { classApiError, classesApi } from '@/services/api/classesApi';
import { LiveClassDetail } from './LiveClassDetail';
import {
  BASE_CATEGORIES,
  STATUS_OPTIONS,
  statusLabel,
  toCreatePayload,
  toLiveClass,
  toUpdatePayload,
  validateClassForm,
  type LiveClass,
} from './liveClassesLogic';

/** Classes of the last successful load, so an edit can keep a saved grade level and the Category list can offer what exists. */
let known = new Map<string, LiveClass>();
const categories = new Set<string>(BASE_CATEGORIES);

const categoryOptions = (): Option[] => [...categories].map((c) => ({ label: c, value: c }));

export const liveClassesApi: ResourceApi<LiveClass> = {
  async list() {
    try {
      const rows = (await classesApi.list()).map(toLiveClass);
      known = new Map(rows.map((r) => [r.id, r]));
      rows.forEach((r) => r.category && categories.add(r.category));
      return rows;
    } catch (error) {
      throw classApiError(error, 'Unable to load classes.');
    }
  },

  async create(values) {
    try {
      const row = toLiveClass(await classesApi.create(toCreatePayload(values)));
      known.set(row.id, row);
      if (row.category) categories.add(row.category);
      return row;
    } catch (error) {
      throw classApiError(error, 'Unable to add the class.');
    }
  },

  async update(id, values) {
    try {
      // The grade level is kept when the numeral is unchanged; fall back to the server copy if this class was not listed yet.
      const before = known.get(id) ?? toLiveClass(await classesApi.get(id));
      const row = toLiveClass(await classesApi.update(id, toUpdatePayload(values, before)));
      known.set(row.id, row);
      if (row.category) categories.add(row.category);
      return row;
    } catch (error) {
      throw classApiError(error, 'Unable to update the class.');
    }
  },

  async remove(id) {
    try {
      await classesApi.remove(id);
      known.delete(id);
    } catch (error) {
      throw classApiError(error, 'Unable to delete the class.');
    }
  },
};

const statusTone = (s: string) => (s === 'active' ? 'success' : 'neutral');
const dash = (v: string | number | undefined | null) => (v === undefined || v === null || v === '' ? '—' : v);

/** The Classes page on live data: the same card, detail sheet, views, filters, sorts and form as before, loaded from /api/classes. */
export const liveClassesCfg: ResourceConfig<LiveClass> = {
  entity: 'Class',
  collection: 'classes',
  api: liveClassesApi,

  searchPlaceholder: 'Search class, numeral, category…',
  searchText: (r) => `${r.name} ${r.numeral} ${r.category} ${r.stream}`,
  code: (r) => (r.numeral ? `Code ${r.numeral}` : undefined),
  title: (r) => r.name,
  subtitle: (r) => [r.category, `${r.sectionCount} ${r.sectionCount === 1 ? 'section' : 'sections'}`].filter(Boolean).join(' · '),
  status: (r) => ({ label: statusLabel(r.status), tone: statusTone(r.status) }),
  badges: () => [],
  facts: [
    { label: 'Grade level', value: (r) => r.gradeLevel },
    { label: 'Numeral', value: (r) => dash(r.numeral) },
    { label: 'Category', value: (r) => dash(r.category) },
    { label: 'Stream', value: (r) => (r.stream ? r.stream : undefined) },
    { label: 'Sections', value: (r) => r.sectionCount },
  ],
  detail: [
    {
      title: 'Class',
      items: [
        { label: 'Name', value: (r) => r.name },
        { label: 'Numeral', value: (r) => dash(r.numeral) },
        { label: 'Grade level', value: (r) => r.gradeLevel },
        { label: 'Category', value: (r) => dash(r.category) },
        { label: 'Stream', value: (r) => dash(r.stream) },
        { label: 'Status', value: (r) => statusLabel(r.status) },
        { label: 'Sections', value: (r) => r.sectionCount },
      ],
    },
  ],
  liveExtra: (r) => React.createElement(LiveClassDetail, { key: r.id, classId: r.id }),

  stats: [
    { label: 'Classes', value: (rows) => rows.length, icon: 'grid' },
    { label: 'Active', value: (rows) => rows.filter((r) => r.status === 'active').length, tone: 'success', icon: 'check-circle' },
    { label: 'Inactive', value: (rows) => rows.filter((r) => r.status === 'inactive').length, tone: 'info', icon: 'pause-circle' },
    { label: 'Sections', value: (rows) => rows.reduce((n, r) => n + r.sectionCount, 0), tone: 'purple', icon: 'columns' },
  ],
  views: [
    { key: 'all', label: 'All Classes', match: () => true },
    { key: 'active', label: 'Active Classes', match: (r) => r.status === 'active' },
    { key: 'inactive', label: 'Inactive Classes', match: (r) => r.status === 'inactive' },
  ],
  filters: [
    {
      key: 'category',
      label: 'Category',
      options: (rows) => [...new Set(rows.map((r) => r.category).filter(Boolean))].sort().map((c) => ({ label: c, value: c })),
      match: (r, v) => r.category === v,
    },
    { key: 'status', label: 'Status', options: STATUS_OPTIONS, match: (r, v) => r.status === v },
  ],
  sorts: [
    { key: 'grade', label: 'Grade (low → high)', compare: (a, b) => a.gradeLevel - b.gradeLevel || a.displayOrder - b.displayOrder || a.name.localeCompare(b.name) },
    { key: 'name', label: 'Name (A–Z)', compare: (a, b) => a.name.localeCompare(b.name) },
    { key: 'category', label: 'Category', compare: (a, b) => a.category.localeCompare(b.category) },
    { key: 'status', label: 'Status', compare: (a, b) => a.status.localeCompare(b.status) },
  ],

  form: [
    { key: 'name', label: 'Class Name', type: 'text', required: true, placeholder: 'e.g. Grade XI' },
    { key: 'numeral', label: 'Numeral', type: 'text', required: true, placeholder: 'e.g. XI', hint: 'The class code. Use the grade number or roman numeral so classes sort in order.' },
    { key: 'category', label: 'Category', type: 'select', options: categoryOptions },
    { key: 'status', label: 'Status', type: 'select', required: true, options: STATUS_OPTIONS, default: 'active' },
  ],
  validate: (v, ctx) => validateClassForm(v, ctx),
  canDeleteRecord: (r) =>
    r.sectionCount > 0 ? `${r.name} still has ${r.sectionCount} section${r.sectionCount === 1 ? '' : 's'}. Delete its sections first, or set the class to Inactive.` : null,

  // The default roles give create / edit / delete on classes to the administrator only (teachers can view).
  manageRoles: ['admin'],
};

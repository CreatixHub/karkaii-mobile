/**
 * The structured address used by the Add Student and Admission forms: Address Line 1, Address Line 2, City, District,
 * State, Country and Pincode / Postal Code.
 *
 * The backend (students and admissions) stores only `addressLine1`, `addressLine2` and `postalCode` (its city column is a
 * numeric reference to a table that does not exist yet), so city, district, state and country are written into the
 * address text sent to the backend. See `foldedRest` / `foldedAll`. Local (offline) records keep every part separately.
 */
import type { FieldDef, FormValues } from '@/features/engine/types';

export const ADDRESS_KEYS = ['addressLine1', 'addressLine2', 'city', 'district', 'state', 'country', 'pincode'] as const;

export const ADDRESS_FIELDS: FieldDef[] = [
  { key: 'addressLine1', label: 'Address Line 1', type: 'text', placeholder: 'House / flat no., street' },
  { key: 'addressLine2', label: 'Address Line 2', type: 'text', placeholder: 'Area, landmark (optional)' },
  { key: 'city', label: 'City', type: 'text', placeholder: 'City' },
  { key: 'district', label: 'District', type: 'text', placeholder: 'District' },
  { key: 'state', label: 'State', type: 'text', placeholder: 'State' },
  { key: 'country', label: 'Country', type: 'text', placeholder: 'Country', default: 'India' },
  { key: 'pincode', label: 'Pincode / Postal Code', type: 'text', placeholder: 'e.g. 600040' },
];

const t = (v: FormValues, k: string) => String(v[k] ?? '').trim();
const join = (parts: string[]) => parts.filter(Boolean).join(', ');

/** Address Line 2, City, District, State and Country as one line (what the backend stores in `addressLine2` for an admission). */
export const foldedRest = (v: FormValues) => (!hasAddress(v) ? '' : join(['addressLine2', 'city', 'district', 'state', 'country'].map((k) => t(v, k))));

/** Every part except the pincode as one line (what the backend stores in `addressLine1` for a student, whose `addressLine2` holds the permanent address). */
export const foldedAll = (v: FormValues) => (!hasAddress(v) ? '' : join(['addressLine1', 'addressLine2', 'city', 'district', 'state', 'country'].map((k) => t(v, k))));

/** The whole address as one readable line, for lists and detail screens. */
export const composeAddress = (v: FormValues) => join([foldedAll(v), t(v, 'pincode')]);

/** Is any part of the address filled in? (Country alone, which has a default, does not count.) */
export function hasAddress(v: FormValues): boolean {
  return ['addressLine1', 'addressLine2', 'city', 'district', 'state', 'pincode'].some((k) => t(v, k)) || (t(v, 'country') !== '' && t(v, 'country') !== 'India');
}

/* ------------------------- Permanent address (Add Student only) ------------------------- */

/** Permanent address field keys: the same seven parts with a "perm" prefix (permAddressLine1, permCity, ...). */
export const PERM_KEYS = ADDRESS_KEYS.map((k) => 'perm' + k.charAt(0).toUpperCase() + k.slice(1));
const permKey = (k: string) => 'perm' + k.charAt(0).toUpperCase() + k.slice(1);

/** The seven fields for the permanent address (same labels, placeholders and rules as the current address). */
export const PERMANENT_ADDRESS_FIELDS: FieldDef[] = ADDRESS_FIELDS.map((f, i) => ({ ...f, key: permKey(f.key), ...(i === 0 ? { section: 'Permanent Address' } : {}) }));

/** The permanent address parts as plain address keys, so the shared helpers can be reused. */
const asPlain = (v: FormValues): FormValues => Object.fromEntries(ADDRESS_KEYS.map((k) => [k, v[permKey(k)]]));

/** The whole permanent address as one line (the backend stores it in the student's `addressLine2`, which has no separate parts). */
export const composePermanent = (v: FormValues) => composeAddress(asPlain(v));

/** Rules for the permanent address fields; errors come back against the permanent field keys. */
export function validatePermanent(v: FormValues): Record<string, string> {
  const errors = validateAddress(asPlain(v), composeAddress);
  return Object.fromEntries(Object.entries(errors).map(([k, m]) => [permKey(k), m.replace('Address Line 1 is required when other address details', 'Address Line 1 is required when other permanent address details')]));
}

const POSTAL = /^[A-Za-z0-9][A-Za-z0-9 -]{1,10}[A-Za-z0-9]$/;

/**
 * Rules for the address fields. The folded text (what is sent to the backend) can be at most 200 characters
 * (its column limit); `fold` says which text that is for this module.
 */
export function validateAddress(v: FormValues, fold: (v: FormValues) => string): Record<string, string> {
  const e: Record<string, string> = {};
  if (t(v, 'addressLine1').length > 200) e.addressLine1 = 'Address Line 1 must be 200 characters or less';
  if (t(v, 'addressLine2').length > 200) e.addressLine2 = 'Address Line 2 must be 200 characters or less';
  for (const [k, label] of [['city', 'City'], ['district', 'District'], ['state', 'State'], ['country', 'Country']] as const) {
    if (t(v, k).length > 60) e[k] = `${label} must be 60 characters or less`;
  }
  if (t(v, 'pincode') && !POSTAL.test(t(v, 'pincode'))) e.pincode = 'Enter a valid pincode / postal code (3 to 12 letters or digits)';
  if (!t(v, 'addressLine1') && ['addressLine2', 'city', 'district', 'state', 'pincode'].some((k) => t(v, k))) e.addressLine1 = 'Address Line 1 is required when other address details are filled in';
  if (!e.addressLine1 && !e.addressLine2 && fold(v).length > 200) e.addressLine1 = 'The address is too long: all parts together must be 200 characters or less';
  return e;
}

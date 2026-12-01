/**
 * Student profile photo, downloaded from the existing backend file API with the signed-in user's token
 * (the same thing the web app's `AuthImage` does for `photoFileId`).
 *
 *   student (own profile) -> GET /api/files/me/content   (the signed-in student's own photo; no extra permission)
 *   staff / admin         -> GET /api/files/:photoFileId/content   (needs students.view, which staff have)
 *
 * The bytes are saved to the app cache and the file URI is remembered for the rest of the session, so the same photo
 * is fetched once, however many times the profile is opened.
 */
import { File, Paths } from 'expo-file-system';
import { API_URL } from '@/config/env';
import { apiRequest } from './authApi';
import { tokenStorage } from './tokenStorage';

const MAX_BYTES = 5 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Resolved photos (uri) or known misses (null), and requests already running. */
const done = new Map<string, string | null>();
const running = new Map<string, Promise<string | null>>();

async function download(path: string, token: string): Promise<Response> {
  return fetch(`${API_URL.replace(/\/$/, '')}${path}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, 'X-Client': 'mobile' },
  });
}

async function fetchPhoto(path: string, cacheKey: string): Promise<string | null> {
  let token = await tokenStorage.getAccessToken();
  if (!token) return null;

  let response = await download(path, token);
  if (response.status === 401) {
    // An expired access token: a cheap authenticated call makes the shared client refresh it, then try once more.
    await apiRequest<unknown>('/api/auth/me').catch(() => undefined);
    token = await tokenStorage.getAccessToken();
    if (!token) return null;
    response = await download(path, token);
  }
  if (response.status === 404 || response.status === 403) return null; // no photo, or not allowed to see it
  if (!response.ok) throw new Error(`Photo request failed (${response.status})`);

  const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const extension = EXTENSIONS[mime];
  if (!extension) return null;

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;

  const file = new File(Paths.cache, `student-photo-${cacheKey.replace(/[^a-z0-9]/gi, '_')}.${extension}`);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  return file.uri;
}

export const studentPhotoApi = {
  /**
   * @param own    true for the student's own profile (uses the "my photo" endpoint, so no permission is needed)
   * @param fileId the student's `photoFileId` (may be empty)
   * @param userId the signed-in user, so one account's photo is never reused for another
   * @returns a local file URI, or null when there is no photo (or it cannot be shown)
   */
  async load(own: boolean, fileId: string, userId: string): Promise<string | null> {
    const id = fileId.trim();
    if (!own && !/^[1-9]\d*$/.test(id)) return null;

    const key = `${userId}:${own ? 'me' : 'file'}:${id}`;
    if (done.has(key)) return done.get(key) ?? null;

    let pending = running.get(key);
    if (!pending) {
      pending = fetchPhoto(own ? '/api/files/me/content' : `/api/files/${id}/content`, key)
        .then((uri) => {
          done.set(key, uri);
          return uri;
        })
        .finally(() => running.delete(key));
      running.set(key, pending);
    }
    return pending;
  },

  /** The photo already downloaded in this session, if any (lets the avatar show instantly on re-open). */
  peek(own: boolean, fileId: string, userId: string): string | null | undefined {
    return done.get(`${userId}:${own ? 'me' : 'file'}:${fileId.trim()}`);
  },
};

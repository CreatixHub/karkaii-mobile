import { File as ExpoFile } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { API_URL } from '@/config/env';
import { ApiError, apiRequest } from './authApi';

import {
  assertTeacherProfileSession,
  teacherProfileRequestOptions,
  type TeacherProfileSession,
} from './teacherProfileSession';

export const MAX_TEACHER_PHOTO_BYTES = 5 * 1024 * 1024;

const allowedMimeTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export interface SelectedTeacherPhoto {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface TeacherPhotoResult {
  id: string;
  photoFileId: string | null;
  updatedAt: string;
}

let mutationInProgress = false;

function validId(id: string): boolean {
  return (
    /^[1-9]\d{0,18}$/.test(id) &&
    (id.length < 19 || id <= '9223372036854775807')
  );
}

function validatePhoto(photo: SelectedTeacherPhoto): void {
  if (!allowedMimeTypes.has(photo.mimeType)) {
    throw new ApiError(
      'Choose a JPG, PNG or WebP image.',
      400,
    );
  }

  if (
    !Number.isFinite(photo.size) ||
    photo.size < 0 || // 0 = the picker did not report a size; the bytes are measured at upload time
    photo.size > MAX_TEACHER_PHOTO_BYTES
  ) {
    throw new ApiError(
      'Photo must be 5 MB or smaller.',
      400,
    );
  }

  if (!/^(file|content):\/\//i.test(photo.uri)) {
    throw new ApiError('Invalid local photo.', 400);
  }
}

async function normalizeAsset(
  asset: ImagePicker.ImagePickerAsset,
): Promise<SelectedTeacherPhoto> {
  const extension =
    asset.fileName?.split('.').pop()?.toLowerCase();

  const mimeByExtension: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };

  const mimeType =
    asset.mimeType ||
    mimeByExtension[extension || ''] ||
    '';

  if (!allowedMimeTypes.has(mimeType)) {
    throw new ApiError(
      'Choose a JPG, PNG or WebP image.',
      400,
    );
  }

  if (!/^(file|content):\/\//i.test(asset.uri)) {
    throw new ApiError('Invalid local photo.', 400);
  }

  if (
    asset.fileSize !== undefined &&
    asset.fileSize > MAX_TEACHER_PHOTO_BYTES
  ) {
    throw new ApiError('Photo exceeds 5 MB.', 400);
  }

  // The picker reports the size; fall back to the file only when it does not (and never fail the pick over it).
  let size = asset.fileSize ?? 0;

  if (!size) {
    try {
      size = new ExpoFile(asset.uri).size;
    } catch {
      size = 0;
    }
  }

  const suffix =
    mimeType === 'image/png'
      ? 'png'
      : mimeType === 'image/webp'
        ? 'webp'
        : 'jpg';

  const photo: SelectedTeacherPhoto = {
    uri: asset.uri,
    name: `teacher-photo-${Date.now()}.${suffix}`,
    mimeType,
    size,
  };

  validatePhoto(photo);

  return photo;
}

function readHead(blob: Blob): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();

      reader.onload = () => {
        try {
          const data = String(reader.result ?? '');
          const binary = atob(data.slice(data.indexOf(',') + 1));
          resolve(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
        } catch {
          resolve(null);
        }
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob.slice(0, 16));
    } catch {
      resolve(null);
    }
  });
}

/** 'ok' for JPEG/PNG/WebP, otherwise a short name of what the bytes look like. */
function sniffFormat(b: Uint8Array): string {
  const ascii = (from: number, to: number) =>
    String.fromCharCode(...Array.from(b.slice(from, to)));

  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'ok';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'ok';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'ok';
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    return /^(heic|heix|hevc|mif1|msf1)$/.test(brand) ? 'HEIC/HEIF' : brand === 'avif' ? 'AVIF' : 'an unsupported media format';
  }
  if (ascii(0, 3) === 'GIF') return 'GIF';
  if (b.length === 0) return 'unknown';
  return 'an unrecognised file format';
}

async function sendPhoto(
  url: string,
  token: string,
  mimeType: string,
  uri: string,
  expectedSize: number,
): Promise<{ status: number; text: string }> {
  // Android refuses expo-file-system reads of picked content:// files ("Missing 'READ' permission"), so the
  // picked file is read through fetch() as a Blob, exactly like the student photo upload. The server checks the
  // real image type from the first bytes.
  // fetch(file://...) can answer with the text "File not found" (HTTP 200) instead of failing, which then got
  // uploaded as if it were the image. Read the picked cache file directly first, and use fetch only as a fallback
  // that must report a real success.
  let body: Blob | Uint8Array;
  let reason = '';

  try {
    body = new Uint8Array(await new ExpoFile(uri).arrayBuffer());
  } catch (fileError) {
    reason = fileError instanceof Error ? fileError.message : String(fileError);

    try {
      const res = await fetch(uri);

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      body = await res.blob();
    } catch (fetchError) {
      throw new ApiError(
        'The selected image could not be read from this device. Choose it again. ' +
          `[${uri.slice(0, 12)}… ${reason} | ${fetchError instanceof Error ? fetchError.message : ''}]`,
        400,
      );
    }
  }

  // The size the picker reported can legitimately differ from the file it hands over (re-encoded or
  // orientation-corrected copy), so only the bytes actually read are checked.
  const byteCount = body instanceof Uint8Array ? body.byteLength : body.size;

  if (byteCount <= 0) {
    throw new ApiError(
      'The selected image is empty or unreadable. Choose a different photo.',
      400,
    );
  }

  if (byteCount > MAX_TEACHER_PHOTO_BYTES) {
    throw new ApiError('Photo exceeds 5 MB.', 400);
  }

  void expectedSize;

  // The server accepts an image only by its real first bytes, whatever the picker called it. Check the same here so
  // an HEIC/AVIF/other file labelled "image/jpeg" gets a clear message instead of a bare server rejection.
  const head = body instanceof Uint8Array ? body.slice(0, 16) : await readHead(body);
  const detected = head ? sniffFormat(head) : 'unknown';

  if (detected !== 'ok' && detected !== 'unknown') {
    throw new ApiError(
      `This photo is stored as ${detected}, which the server cannot accept. Choose a JPG, PNG or WebP image. ` +
        `[size ${body instanceof Uint8Array ? body.byteLength : body.size}, first bytes ${Array.from(head ?? []).slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join(' ')}]`,
      400,
    );
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.open('POST', url);
    xhr.timeout = 60000;

    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('X-Client', 'mobile');
    xhr.setRequestHeader('Content-Type', mimeType);
    xhr.setRequestHeader('Cache-Control', 'no-store');

    xhr.onload = () => resolve({
      status: xhr.status,
      text: xhr.responseText,
    });

    xhr.onerror = () => reject(
      new ApiError('Photo upload could not be verified.', 0),
    );

    xhr.ontimeout = () => reject(
      new ApiError('Photo upload timed out.', 408),
    );

    xhr.onabort = () => reject(
      new ApiError('Photo upload cancelled.', 0),
    );

    xhr.send(body);
  });
}

async function upload(
  photo: SelectedTeacherPhoto,
  session: TeacherProfileSession,
): Promise<string> {
  validatePhoto(photo);

  await assertTeacherProfileSession(session);

  const url =
    `${API_URL.replace(/\/$/, '')}/api/files` +
    // The backend's accepted image purposes are admission_photo / student_photo; student_photo is the one an
    // administrator (students.edit) may use, and the stored file is then linked to the teacher via staff.photoFileId.
    `?purpose=student_photo` +
    `&filename=${encodeURIComponent(photo.name)}`;

  await assertTeacherProfileSession(session);

  const response = await sendPhoto(
    url,
    session.accessToken,
    photo.mimeType,
    photo.uri,
    photo.size,
  );

  await assertTeacherProfileSession(session);

  if (__DEV__) {
    console.log('[PHOTO SERVER STATUS]', response.status);
  }

  if (response.status !== 201) {
    let reason = '';

    try {
      const parsed = JSON.parse(response.text);
      reason = String(parsed?.error?.message ?? parsed?.message ?? '');
    } catch {
      reason = '';
    }

    throw new ApiError(
      response.status === 413
        ? 'Photo is too large for the server.'
        : response.status === 403
          ? 'You are not permitted to upload photos.'
          : reason
            ? `Photo upload failed: ${reason}`
            : 'Teacher photo upload was not confirmed.',
      response.status,
    );
  }

  const body = JSON.parse(response.text);

  const id = String(body?.data?.id ?? '');

  if (!validId(id)) {
    throw new ApiError(
      'Invalid photo upload response.',
      502,
    );
  }

  return id;
}

async function associate(
  teacherId: string,
  expectedUpdatedAt: string,
  photoFileId: string | null,
  session: TeacherProfileSession,
): Promise<TeacherPhotoResult> {
  if (
    !validId(teacherId) ||
    !Number.isFinite(Date.parse(expectedUpdatedAt)) ||
    (photoFileId !== null && !validId(photoFileId))
  ) {
    throw new ApiError('Invalid teacher photo request.', 400);
  }

  const options = await teacherProfileRequestOptions(session);

  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    30000,
  );

  try {
    const result = await apiRequest<TeacherPhotoResult>(
      `/api/staff/${teacherId}`,
      {
        ...options,
        method: 'PATCH',
        signal: controller.signal,
        body: JSON.stringify({ photoFileId }),
      },
    );

    await assertTeacherProfileSession(session);

    if (
      controller.signal.aborted ||
      !result ||
      String(result.id) !== teacherId ||
      result.photoFileId !== photoFileId ||
      !Number.isFinite(Date.parse(result.updatedAt)) ||
      Date.parse(result.updatedAt) < Date.parse(expectedUpdatedAt)
    ) {
      throw new Error('Invalid photo update response.');
    }

    return result;

  } finally {
    clearTimeout(timer);
  }
}

export const teacherPhotoApi = {
  /** Uploads a picked photo and returns its file id, without linking it to anyone (used by Add Teacher). */
  async uploadOnly(
    photo: SelectedTeacherPhoto,
    session: TeacherProfileSession,
  ): Promise<string> {
    if (mutationInProgress) {
      throw new ApiError('Another teacher photo update is in progress.', 409);
    }

    mutationInProgress = true;

    try {
      return await upload(photo, session);
    } finally {
      mutationInProgress = false;
    }
  },

  async pickGallery(): Promise<SelectedTeacherPhoto | null> {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: false,
      quality: 0.8,
    });

    if (result.canceled || !result.assets[0]) {
      return null;
    }

    return normalizeAsset(result.assets[0]);
  },

  async captureCamera(): Promise<SelectedTeacherPhoto | null> {
    const permission =
      await ImagePicker.requestCameraPermissionsAsync();

    if (!permission.granted) {
      throw new ApiError('Camera permission is required.', 403);
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      // Full-quality camera shots are often over the 5 MB limit.
      quality: 0.8,
    });

    if (result.canceled || !result.assets[0]) {
      return null;
    }

    return normalizeAsset(result.assets[0]);
  },

  async save(
    teacherId: string,
    expectedUpdatedAt: string,
    photo: SelectedTeacherPhoto,
    session: TeacherProfileSession,
  ): Promise<TeacherPhotoResult> {
    if (mutationInProgress) {
      throw new ApiError(
        'Another teacher photo update is in progress.',
        409,
      );
    }

    if (
      !validId(teacherId) ||
      !Number.isFinite(Date.parse(expectedUpdatedAt))
    ) {
      throw new ApiError('Invalid teacher profile.', 400);
    }

    mutationInProgress = true;

    let stage = 'UPLOAD';

    try {
      if (__DEV__) {
        console.log('[TEACHER PHOTO] Upload started');
      }

      const photoFileId = await upload(photo, session);

      stage = 'ASSOCIATION';

      if (__DEV__) {
        console.log('[TEACHER PHOTO] Upload completed');
        console.log('[TEACHER PHOTO] Association started');
      }

      const result = await associate(
        teacherId,
        expectedUpdatedAt,
        photoFileId,
        session,
      );

      if (__DEV__) {
        console.log('[TEACHER PHOTO] Association completed');
      }

      return result;

    } catch (error) {
      if (__DEV__) {
        console.warn('[TEACHER PHOTO SAVE FAILED]', {
          stage,
          status: error instanceof ApiError
            ? error.status
            : undefined,
          errorType: error instanceof Error
            ? error.name
            : 'Unknown',
        });
      }
      // An upload failure means nothing was linked, so the real reason (type, size, permission) is safe and useful to show.
      if (stage === 'UPLOAD' && error instanceof ApiError && error.message) {
        throw new ApiError(error.message, error.status);
      }
      throw new ApiError(
        'Photo save was not confirmed. Reload the teacher profile before retrying.',
        409,
      );
    } finally {
      mutationInProgress = false;
    }
  },

  async remove(
    teacherId: string,
    expectedUpdatedAt: string,
    session: TeacherProfileSession,
  ): Promise<TeacherPhotoResult> {
    if (mutationInProgress) {
      throw new ApiError(
        'Another teacher photo update is in progress.',
        409,
      );
    }

    mutationInProgress = true;

    try {
      return await associate(
        teacherId,
        expectedUpdatedAt,
        null,
        session,
      );
    } catch {
      throw new ApiError(
        'Photo removal was not confirmed. Reload the teacher profile.',
        409,
      );
    } finally {
      mutationInProgress = false;
    }
  },
};
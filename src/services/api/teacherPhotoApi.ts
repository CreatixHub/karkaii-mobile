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

/**
 * Uploads the picked photo to POST /api/staff/:id/photo, which validates the real image bytes, stores them in the
 * shared database and links the photo to the teacher in one step.
 *
 * The file goes as multipart/form-data built from { uri, name, type }: React Native's networking layer reads the
 * picked file natively (file:// and content:// on Android, file:// on iOS). Earlier versions read the file in
 * JavaScript with fetch(uri).blob(), which on Android can return the text "File not found" instead of the image.
 * Content-Type is NOT set by hand, so the multipart boundary is added automatically.
 */
function sendPhoto(
  url: string,
  token: string,
  photo: SelectedTeacherPhoto,
): Promise<{ status: number; text: string }> {
  const form = new FormData();
  form.append('file', {
    uri: photo.uri,
    name: photo.name,
    type: photo.mimeType,
  } as unknown as Blob);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.open('POST', url);
    xhr.timeout = 60000;

    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('X-Client', 'mobile');
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Cache-Control', 'no-store');

    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(new ApiError('Could not reach the school server to upload the photo. Check your connection.', 0));
    xhr.ontimeout = () => reject(new ApiError('Photo upload timed out.', 408));
    xhr.onabort = () => reject(new ApiError('Photo upload cancelled.', 0));

    xhr.send(form);
  });
}

/** Uploads the photo for this teacher and returns the new file id (already linked on the server). */
async function uploadForTeacher(
  teacherId: string,
  photo: SelectedTeacherPhoto,
  session: TeacherProfileSession,
): Promise<TeacherPhotoResult> {
  if (!validId(teacherId)) {
    throw new ApiError('Invalid teacher profile.', 400);
  }

  validatePhoto(photo);

  await assertTeacherProfileSession(session);

  const url = `${API_URL.replace(/\/$/, '')}/api/staff/${encodeURIComponent(teacherId)}/photo`;

  const response = await sendPhoto(url, session.accessToken, photo);

  if (__DEV__) {
    console.log('[PHOTO SERVER STATUS]', response.status);
  }

  let parsed: { data?: { photoFileId?: unknown; staff?: { id?: unknown; updatedAt?: unknown } }; error?: { message?: unknown }; message?: unknown } | null = null;

  try {
    parsed = JSON.parse(response.text);
  } catch {
    parsed = null;
  }

  if (response.status !== 200) {
    const reason = String(parsed?.error?.message ?? parsed?.message ?? '');

    throw new ApiError(
      response.status === 413
        ? 'Photo must be 5 MB or smaller.'
        : response.status === 401
          ? 'Your session has expired. Sign in again and retry.'
          : response.status === 403
            ? 'You are not permitted to change teacher photos.'
            : response.status === 404
              ? 'This teacher could not be found. Reload the teacher profile.'
              : reason
                ? `Photo upload failed: ${reason}`
                : `Photo upload failed (HTTP ${response.status}).`,
      response.status,
    );
  }

  await assertTeacherProfileSession(session);

  const photoFileId = String(parsed?.data?.photoFileId ?? '');
  const staff = parsed?.data?.staff;

  if (!validId(photoFileId) || String(staff?.id ?? '') !== teacherId) {
    throw new ApiError('Invalid photo upload response.', 502);
  }

  return {
    id: teacherId,
    photoFileId,
    updatedAt: String(staff?.updatedAt ?? new Date().toISOString()),
  };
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
  /** Uploads the photo, stores it in shared storage and links it to the teacher; returns the new file id. */
  async uploadForTeacher(
    teacherId: string,
    photo: SelectedTeacherPhoto,
    session: TeacherProfileSession,
  ): Promise<string> {
    if (mutationInProgress) {
      throw new ApiError('Another teacher photo update is in progress.', 409);
    }

    mutationInProgress = true;

    try {
      return (await uploadForTeacher(teacherId, photo, session)).photoFileId as string;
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

      void expectedUpdatedAt;

      const result = await uploadForTeacher(teacherId, photo, session);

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
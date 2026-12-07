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
    photo.size <= 0 ||
    photo.size > MAX_TEACHER_PHOTO_BYTES
  ) {
    throw new ApiError(
      'Photo must be between 1 byte and 5 MB.',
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

  const blob = new ExpoFile(asset.uri);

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
    size: blob.size,
  };

  validatePhoto(photo);

  return photo;
}

async function sendPhoto(
  url: string,
  token: string,
  mimeType: string,
  body: ExpoFile,
): Promise<{ status: number; text: string }> {
  const bytes = await body.bytes();

  if (
    bytes.length !== body.size ||
    bytes.length <= 0 ||
    bytes.length > MAX_TEACHER_PHOTO_BYTES
  ) {
    throw new ApiError('Invalid local image bytes.', 400);
  }

  const jpeg =
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff;

  const png =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;

  const webp =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50;

  if (
    (mimeType === 'image/jpeg' && !jpeg) ||
    (mimeType === 'image/png' && !png) ||
    (mimeType === 'image/webp' && !webp)
  ) {
    throw new ApiError('Invalid image content.', 400);
  }

  if (__DEV__) {
    console.log('[PHOTO NATIVE BYTES]', {
      size: bytes.length,
      mimeType,
      signatureValid: true,
    });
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

    const buffer = new ArrayBuffer(bytes.length);
    new Uint8Array(buffer).set(bytes);

    xhr.send(buffer);
  });
}

async function upload(
  photo: SelectedTeacherPhoto,
  session: TeacherProfileSession,
): Promise<string> {
  validatePhoto(photo);

  await assertTeacherProfileSession(session);

  const blob = new ExpoFile(photo.uri);

  if (__DEV__) {
    console.log('[PHOTO BYTE CHECK]', {
      expectedSize: photo.size,
      actualSize: blob.size,
      declaredMime: photo.mimeType,
      blobMime: blob.type,
    });
  }

  if (
    blob.size !== photo.size ||
    blob.size <= 0 ||
    blob.size > MAX_TEACHER_PHOTO_BYTES
  ) {
    throw new ApiError(
      'Selected photo changed or exceeds the size limit.',
      400,
    );
  }

  const url =
    `${API_URL.replace(/\/$/, '')}/api/files` +
    `?purpose=staff_photo` +
    `&filename=${encodeURIComponent(photo.name)}`;

  await assertTeacherProfileSession(session);

  const response = await sendPhoto(
    url,
    session.accessToken,
    photo.mimeType,
    blob,
  );

  await assertTeacherProfileSession(session);

  if (__DEV__) {
    console.log('[PHOTO SERVER STATUS]', response.status);
  }

  if (response.status !== 201) {
    throw new ApiError(
      'Teacher photo upload was not confirmed.',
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
      `/api/staff/${teacherId}/photo`,
      {
        ...options,
        method: 'PATCH',
        signal: controller.signal,
        body: JSON.stringify({
          expectedUpdatedAt,
          photoFileId,
        }),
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
  async pickGallery(): Promise<SelectedTeacherPhoto | null> {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: false,
      quality: 1,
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
      quality: 1,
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
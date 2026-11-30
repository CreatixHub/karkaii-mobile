/**
 * Choose and upload a student's photo for the Add / Edit Student form.
 *
 *   POST /api/files?purpose=student_photo&filename=<name>   (raw image bytes as the body, Content-Type image/jpeg|png|webp)
 *     -> { id, ... }    needs the students.edit permission
 *
 * The returned file id is then sent as `photoFileId` when the student is created or updated (the same two-step flow the
 * web Admission form uses). Nothing is uploaded until the form is saved.
 */
import * as DocumentPicker from 'expo-document-picker';
import { API_URL } from '@/config/env';
import { ApiError, apiRequest } from './authApi';
import { tokenStorage } from './tokenStorage';

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

const MIME_BY_EXTENSION: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export interface SelectedStudentPhoto {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

/** Returns an error message when this is not an acceptable photo, otherwise null. */
export function checkStudentPhoto(photo: Pick<SelectedStudentPhoto, 'name' | 'mimeType' | 'size'>): string | null {
  if (!Object.values(MIME_BY_EXTENSION).includes(photo.mimeType)) return 'Photo must be a JPG, PNG or WebP image.';
  if (!Number.isFinite(photo.size) || photo.size <= 0) return 'The selected photo is empty or unreadable.';
  if (photo.size > MAX_PHOTO_BYTES) return 'Photo must be 5 MB or smaller.';
  return null;
}

function send(url: string, token: string, mimeType: string, body: Blob): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.timeout = 60000;
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('X-Client', 'mobile');
    xhr.setRequestHeader('Content-Type', mimeType);
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(new ApiError('Could not reach the school server to upload the photo. Check your connection.', 0));
    xhr.ontimeout = () => reject(new ApiError('The photo upload timed out. Please try again.', 0));
    xhr.send(body);
  });
}

export const studentPhotoUploadApi = {
  /** Opens the phone's file / gallery chooser for one image. Resolves null if the user backs out. */
  async pick(): Promise<SelectedStudentPhoto | null> {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['image/jpeg', 'image/png', 'image/webp'],
      multiple: false,
      copyToCacheDirectory: true,
    });
    if (result.canceled) return null;
    const asset = result.assets[0];
    if (!asset) return null;

    const extension = asset.name.split('.').pop()?.toLowerCase() ?? '';
    const mimeType = MIME_BY_EXTENSION[extension] ?? (asset.mimeType && Object.values(MIME_BY_EXTENSION).includes(asset.mimeType) ? asset.mimeType : '');
    const photo: SelectedStudentPhoto = { uri: asset.uri, name: asset.name, mimeType, size: asset.size ?? 0 };
    const problem = checkStudentPhoto(photo);
    if (problem) throw new Error(problem);
    return photo;
  },

  /** Uploads the chosen photo and returns the new file id. */
  async upload(photo: SelectedStudentPhoto): Promise<string> {
    const problem = checkStudentPhoto(photo);
    if (problem) throw new Error(problem);

    // Read the picked file through React Native's own networking layer (works for file:// and content:// URIs; reading it
    // with expo-file-system is refused by Android for files outside the app's folders) and send it as the raw body.
    let bytes: Blob;
    try {
      bytes = await (await fetch(photo.uri)).blob();
    } catch {
      throw new Error('Could not read the selected photo. Please choose it again.');
    }
    if (bytes.size === 0 || bytes.size > MAX_PHOTO_BYTES) throw new Error('The selected photo is empty or larger than 5 MB.');

    const url = `${API_URL.replace(/\/$/, '')}/api/files?purpose=student_photo&filename=${encodeURIComponent(photo.name)}`;
    let token = await tokenStorage.getAccessToken();
    if (!token) throw new ApiError('Please sign in again.', 401);

    let response = await send(url, token, photo.mimeType, bytes);
    if (response.status === 401) {
      // Expired access token: a cheap authenticated call makes the shared client refresh it, then try once more.
      await apiRequest<unknown>('/api/auth/me').catch(() => undefined);
      token = await tokenStorage.getAccessToken();
      if (!token) throw new ApiError('Session expired. Please sign in again.', 401);
      response = await send(url, token, photo.mimeType, bytes);
    }

    let body: { success?: boolean; data?: { id?: unknown }; message?: string } = {};
    try {
      body = JSON.parse(response.text);
    } catch {
      /* not JSON: reported below */
    }
    if (response.status < 200 || response.status > 299) {
      throw new ApiError(
        response.status === 403
          ? 'You do not have permission to upload student photos.'
          : response.status === 413
            ? 'Photo must be 5 MB or smaller.'
            : body.message || `Photo upload failed (${response.status}).`,
        response.status,
      );
    }
    const id = String(body.data?.id ?? '');
    if (!/^[1-9]\d*$/.test(id)) throw new Error('The server did not confirm the photo upload. Please try again.');
    return id;
  },
};

import * as DocumentPicker from 'expo-document-picker';



import { API_URL } from '@/config/env';
import {
  assertDocumentSession,
  type StudentDocumentSession,
} from './studentDocumentSession';
import { ApiError, apiRequest } from './authApi';

const MAX_FILE_SIZE = 5 * 1024 * 1024;

const MIME_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

export type StudentDocumentType =
  | 'birth_certificate'
  | 'transfer_certificate';

export interface SelectedStudentDocument {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface UploadedStudentFile {
  id: string;
  purpose: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface StudentDocument {
  id: string;
  studentId: string;
  fileId: string;
  documentType: string;
  verifiedStatus: string;
}

function validateId(value: string): string {
  const id = String(value);

  if (!/^[1-9]\d*$/.test(id)) {
    throw new Error('Invalid backend record ID');
  }

  return id;
}

function validateFile(document: SelectedStudentDocument): void {
  const extension = document.name.split('.').pop()?.toLowerCase() ?? '';

  if (!MIME_TYPES[extension] ||
      MIME_TYPES[extension] !== document.mimeType) {
    throw new Error('Only PDF, JPG and PNG files are allowed.');
  }

  if (!Number.isFinite(document.size) ||
      document.size <= 0) {
    throw new Error('The selected file is empty or unreadable.');
  }

  if (document.size > MAX_FILE_SIZE) {
    throw new Error('File size must not exceed 5 MB.');
  }
}

export const studentDocumentsApi = {

  async pickDocument(): Promise<SelectedStudentDocument | null> {
    const result = await DocumentPicker.getDocumentAsync({
      type: [
        'application/pdf',
        'image/jpeg',
        'image/png',
      ],
      multiple: false,
      copyToCacheDirectory: false,
    });

    if (result.canceled) return null;

    const asset = result.assets[0];

    if (!asset) return null;

    const extension =
      asset.name.split('.').pop()?.toLowerCase() ?? '';

    const document: SelectedStudentDocument = {
      uri: asset.uri,
      name: asset.name,
      mimeType: MIME_TYPES[extension] ?? '',
      size: asset.size ?? 0,
    };

    validateFile(document);

    console.log('[CERTIFICATE SELECTED]', {
      scheme: document.uri.split(':')[0],
      size: document.size,
      mimeType: document.mimeType,
    });

    return document;
  },

  async uploadFile(
    document: SelectedStudentDocument,
    session: StudentDocumentSession
  ): Promise<UploadedStudentFile> {

    validateFile(document);

    const formData = new FormData();

    formData.append('file', {
      uri: document.uri,
      name: document.name,
      type: document.mimeType,
    } as unknown as Blob);

    console.log('[CERTIFICATE MULTIPART UPLOAD]', {
      size: document.size,
      mimeType: document.mimeType,
    });

    await assertDocumentSession(session);

    const token = session.accessToken;

    const baseUrl = API_URL.replace(/\/$/, '');

    const url =
      `${baseUrl}/api/files?purpose=student_document` +
      `&filename=${encodeURIComponent(document.name)}`;

    const response = await uploadWithNativeXHR(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        
        'X-Client': 'mobile',
      },
      body: formData,
    });

    const text = await response.text();

    let result: any;

    try {
      result = JSON.parse(text);
    } catch {
      throw new ApiError(
        'Unexpected upload response. Check the server before retrying.',
        response.status
      );
    }

    if (!response.ok) {
      throw new ApiError(
        response.status === 401
          ? 'Session expired. Please sign in again.'
          : result?.message ?? 'Document upload failed.',
        response.status
      );
    }

    const data = result?.data;

    if (
      result?.success !== true ||
      !data ||
      !/^[1-9]\d*$/.test(String(data.id)) ||
      data.purpose !== 'student_document' ||
      data.mimeType !== document.mimeType ||
      data.sizeBytes !== document.size
    ) {
      throw new Error(
        'Upload response could not be verified. Check before retrying.'
      );
    }

    return {
      ...data,
      id: String(data.id),
    };
  },

  async linkDocument(
    studentId: string,
    fileId: string,
    documentType: StudentDocumentType,
    session: StudentDocumentSession
  ): Promise<StudentDocument> {

    const sid = validateId(studentId);
    const fid = validateId(fileId);

    if (
      documentType !== 'birth_certificate' &&
      documentType !== 'transfer_certificate'
    ) {
      throw new Error('Invalid document type.');
    }

    await assertDocumentSession(session);

    const result = await apiRequest<StudentDocument>(
      `/api/students/${sid}/documents`,
      {
        method: 'POST',
        skipAuth: true,
        skipRefresh: true,
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify({
          documentType,
          fileId: fid,
        }),
      }
    );

    if (
      !result ||
      !/^[1-9]\d*$/.test(String(result.id)) ||
      String(result.studentId) !== sid ||
      String(result.fileId) !== fid ||
      result.documentType !== documentType
    ) {
      throw new Error(
        'Document association could not be verified. Check before retrying.'
      );
    }

    return result;
  },

  async verifyDocument(
    studentId: string,
    documentId: string,
    expectedFileId: string,
    status: 'verified' | 'rejected',
    remarks: string,
    session: StudentDocumentSession
  ): Promise<StudentDocument> {
    const sid = validateId(studentId);
    const did = validateId(documentId);
    const fid = validateId(expectedFileId);
    const reason = remarks.trim();

    if (status !== 'verified' && status !== 'rejected') {
      throw new Error('Invalid verification status.');
    }

    if (status === 'rejected' && !reason) {
      throw new Error('Rejection reason is required.');
    }

    if (reason.length > 500) {
      throw new Error('Remarks must not exceed 500 characters.');
    }

    await assertDocumentSession(session);

    const documents = await studentDocumentsApi.listDocuments(
      sid,
      session
    );

    const current = documents.find(
      item => String(item.id) === did
    );

    if (!current || String(current.fileId) !== fid) {
      throw new Error('Document changed. Refresh and try again.');
    }

    await assertDocumentSession(session);

    const result = await apiRequest<StudentDocument>(
      `/api/students/${sid}/documents/${did}/verify`,
      {
        method: 'PATCH',
        skipAuth: true,
        skipRefresh: true,
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify({
          expectedFileId: fid,
          verifiedStatus: status,
          remarks: reason || null,
        }),
      }
    );

    await assertDocumentSession(session);

    if (
      !result ||
      String(result.id) !== did ||
      String(result.studentId) !== sid ||
      String(result.fileId) !== fid ||
      result.verifiedStatus !== status
    ) {
      throw new Error(
        'Verification response could not be confirmed. Refresh the profile.'
      );
    }

    return result;
  },

  async listDocuments(
    studentId: string,
    session: StudentDocumentSession
  ): Promise<StudentDocument[]> {

    const sid = validateId(studentId);

    await assertDocumentSession(session);

    const result = await apiRequest<StudentDocument[]>(
      `/api/students/${sid}/documents`,
      {
        method: 'GET',
        skipAuth: true,
        skipRefresh: true,
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
        },
      }
    );

    await assertDocumentSession(session);

    if (!Array.isArray(result)) {
      throw new Error('Invalid student documents response.');
    }

    return result;
  },
};

function uploadWithNativeXHR(
  url: string,
  options: RequestInit
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.open('POST', url);
    xhr.timeout = 60000;

    const headers = new Headers(options.headers);

    headers.forEach((value, key) => {
      xhr.setRequestHeader(key, value);
    });

    xhr.onload = () => {
      console.log('[CERTIFICATE XHR STATUS]', xhr.status);

      if (xhr.status < 200 || xhr.status > 599) {
        reject(new Error('Invalid upload response.'));
        return;
      }

      resolve(
        new Response(xhr.responseText, {
          status: xhr.status,
        })
      );
    };

    xhr.onerror = () => {
      reject(new Error('Native upload network error.'));
    };

    xhr.ontimeout = () => {
      reject(new Error('Certificate upload timed out.'));
    };

    xhr.onabort = () => {
      reject(new Error('Certificate upload cancelled.'));
    };

    console.log('[CERTIFICATE XHR] Sending document');

    xhr.send(options.body as FormData);
  });
}

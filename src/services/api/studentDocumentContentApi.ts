import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { API_URL } from '@/config/env';

import {
  assertDocumentSession,
  type StudentDocumentSession,
} from './studentDocumentSession';

const MAX_FILE_SIZE = 5 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

function validateId(value: string): string {
  const id = String(value);

  if (!/^[1-9]\d*$/.test(id)) {
    throw new Error('Invalid document file ID.');
  }

  return id;
}

function validateConnection(): void {
  if (
    !/^https:\/\//i.test(API_URL) &&
    !(
      __DEV__ &&
      /^http:\/\/10\.(162\.231\.55|237\.167\.114):5000\/?$/.test(API_URL)
    )
  ) {
    throw new Error(
      'A secure server connection is required to open certificates.'
    );
  }
}

export interface RetrievedStudentDocument {
  uri: string;
  mimeType: string;
  size: number;
  dispose: () => void;
}

export const studentDocumentContentApi = {
  async retrieve(
    fileId: string,
    session: StudentDocumentSession
  ): Promise<RetrievedStudentDocument> {
    const id = validateId(fileId);

    validateConnection();

    await assertDocumentSession(session);

    const baseUrl = API_URL.replace(/\/$/, '');

    const response = await fetch(
      `${baseUrl}/api/files/${id}/content`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'X-Client': 'mobile',
        },
      }
    );

    if (!response.ok) {
      throw new Error(
        response.status === 401
          ? 'Session expired. Please sign in again.'
          : response.status === 403
          ? 'You do not have permission to open this document.'
          : response.status === 404
          ? 'The uploaded document could not be found.'
          : 'Unable to retrieve the document.'
      );
    }

    const mimeType = (
      response.headers.get('content-type') ?? ''
    ).split(';')[0].trim().toLowerCase();

    const extension = EXTENSIONS[mimeType];

    if (!extension) {
      throw new Error('Unsupported document format.');
    }

    const declaredSize = Number(
      response.headers.get('content-length') ?? 0
    );

    if (declaredSize > MAX_FILE_SIZE) {
      throw new Error('Document exceeds the permitted size.');
    }

    const bytes = new Uint8Array(
      await response.arrayBuffer()
    );

    if (
      bytes.length === 0 ||
      bytes.length > MAX_FILE_SIZE ||
      (declaredSize > 0 && declaredSize !== bytes.length)
    ) {
      throw new Error('Invalid or incomplete document.');
    }

    await assertDocumentSession(session);

    const file = new File(
      Paths.cache,
      `certificate-${id}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2)}.${extension}`
    );

    const dispose = () => {
      if (file.exists) {
        file.delete();
      }
    };

    try {
      file.create();
      file.write(bytes);

      await assertDocumentSession(session);

      return {
        uri: file.uri,
        mimeType,
        size: bytes.length,
        dispose,
      };
    } catch (error) {
      dispose();
      throw error;
    }
  },

  async share(
    document: RetrievedStudentDocument,
    session: StudentDocumentSession
  ): Promise<void> {
    await assertDocumentSession(session);

    if (!(await Sharing.isAvailableAsync())) {
      throw new Error(
        'Document sharing is unavailable on this device.'
      );
    }

    await assertDocumentSession(session);

    await Sharing.shareAsync(document.uri, {
      mimeType: document.mimeType,
      dialogTitle: 'Save or open certificate',
    });
  },
};
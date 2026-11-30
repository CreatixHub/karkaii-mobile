import { apiRequest } from './authApi';
import { tokenStorage } from './tokenStorage';
import type { AuthUser } from '@/types/auth';

export interface StudentDocumentSession {
  readonly accessToken: string;
  readonly userId: string;
  readonly organizationId: string;
}

export async function captureDocumentSession():
  Promise<StudentDocumentSession> {
  const accessToken = await tokenStorage.getAccessToken();

  if (!accessToken || accessToken.startsWith('mock-')) {
    throw new Error('A valid school login is required.');
  }

  const user = await apiRequest<AuthUser>('/api/auth/me', {
    method: 'GET',
    skipAuth: true,
    skipRefresh: true,
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const userId = String(user?.id ?? '');
  const organizationId = String(user?.organization?.id ?? '');

  if (
    !/^[1-9]\d*$/.test(userId) ||
    !/^[1-9]\d*$/.test(organizationId)
  ) {
    throw new Error('Unable to verify the active school session.');
  }

  const role = String(user.role ?? '').toLowerCase();

  if (role !== 'admin' && role !== 'owner') {
    throw new Error('Only administrators can upload student documents.');
  }

  const session: StudentDocumentSession = {
    accessToken,
    userId,
    organizationId,
  };

  await assertDocumentSession(session);

  return session;
}

export async function assertDocumentSession(
  session: StudentDocumentSession,
): Promise<void> {
  const currentToken = await tokenStorage.getAccessToken();

  if (!currentToken || currentToken !== session.accessToken) {
    throw new Error(
      'Your login session changed. Stop and reopen the student record.',
    );
  }

  const currentUser = await tokenStorage.getStoredUser();

  if (
    String(currentUser?.id ?? '') !== session.userId ||
    String(currentUser?.organization?.id ?? '') !== session.organizationId
  ) {
    throw new Error(
      'The active school session changed. Document operation stopped.',
    );
  }
}
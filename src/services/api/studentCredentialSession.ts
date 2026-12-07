import { AppState } from 'react-native';
import { API_URL } from '@/config/env';

import {
  ApiError,
  apiRequest,
  getSessionGeneration,
  isAutomaticRefreshSuspended,
} from './authApi';

import { tokenStorage } from './tokenStorage';
import type { AuthUser } from '@/types/auth';

// STUDENT_CREDENTIAL_SESSION_PROTECTION

export interface StudentCredentialSession {
  readonly accessToken: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly generation: number;
}

function validId(value: unknown): boolean {
  const id = String(value ?? '');

  return (
    /^[1-9]\d{0,18}$/.test(id) &&
    (
      id.length < 19 ||
      id <= '9223372036854775807'
    )
  );
}

function assertSecureConnection(): void {
  const secure =
    /^https:\/\/[^/?#\s]+\/?$/i.test(API_URL);

  // Development-only private IPv4 connections.
  const development =
    __DEV__ &&
    /^http:\/\/(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}):5000\/?$/.test(
      API_URL,
    );

  if (!secure && !development) {
    // Raised on the phone before any request is made, so the screen can say what is really wrong
    // (see `clientGuard`) instead of reporting a server permission problem.
    throw new ApiError(
      'Login credentials open only over a secure (HTTPS) school server connection. This app is connected to an unencrypted address, so nothing was requested. Use an https:// server address (EXPO_PUBLIC_API_URL), or a local http://<LAN-IP>:5000 server in a development build.',
      403,
      { clientGuard: true },
    );
  }
}

function assertSessionAvailable(
  generation: number,
): void {
  if (
    getSessionGeneration() !== generation ||
    isAutomaticRefreshSuspended()
  ) {
    throw new ApiError(
      'Your login session has changed. Reopen the student record.',
      401,
    );
  }

  if (AppState.currentState !== 'active') {
    throw new ApiError(
      'Return to the active application before managing credentials.',
      409,
    );
  }
}

function assertAdministrator(
  user: AuthUser | null,
): void {
  if (
    !user ||
    !validId(user.id) ||
    !validId(user.organization?.id)
  ) {
    throw new ApiError(
      'Unable to verify the active school account.',
      401,
    );
  }

  const role = String(
    user.role ?? '',
  ).toLowerCase();

  if (role !== 'admin' && role !== 'owner') {
    throw new ApiError(
      'Only administrators can manage login credentials.',
      403,
      { clientGuard: true },
    );
  }

  if (
    !Array.isArray(user.permissions) ||
    !(
      user.permissions.includes('*') ||
      user.permissions.includes('students.edit')
    )
  ) {
    throw new ApiError(
      'Student editing permission is required.',
      403,
      { clientGuard: true },
    );
  }

  if (user.mustChangePassword !== false) {
    throw new ApiError(
      'Complete your own password verification first.',
      403,
      { clientGuard: true },
    );
  }
}

/**
 * What to tell the person when the credential lookup fails. A check made on the phone before any request (insecure
 * connection, role, permission) says what it is; only a real 403 from the server means access is genuinely not permitted.
 */
export function credentialLookupErrorMessage(cause: unknown): string {
  const status = cause instanceof ApiError ? cause.status : 0;
  const clientGuard =
    cause instanceof ApiError &&
    (cause.data as { clientGuard?: boolean } | undefined)?.clientGuard === true;

  return clientGuard
    ? (cause as ApiError).message
    : status === 401
      ? 'Session expired. Please sign in again.'
      : status === 403
        ? 'Credential access is not permitted.'
        : status === 429
          ? 'Too many requests. Please wait.'
          : 'Unable to verify login credentials. Please try again.';
}

export async function assertCredentialSession(
  session: StudentCredentialSession,
): Promise<void> {
  assertSecureConnection();
  assertSessionAvailable(session.generation);

  const [
    token,
    user,
    cleanupRequired,
  ] = await Promise.all([
    tokenStorage.getAccessToken(),
    tokenStorage.getStoredUser(),
    tokenStorage.isCleanupRequired(),
  ]);

  assertSessionAvailable(session.generation);

  if (cleanupRequired) {
    throw new ApiError(
      'Complete authentication cleanup first.',
      401,
    );
  }

  assertAdministrator(user);

  if (
    !token ||
    token !== session.accessToken ||
    String(user?.id ?? '') !== session.userId ||
    String(user?.organization?.id ?? '') !==
      session.organizationId
  ) {
    throw new ApiError(
      'The authenticated user or school has changed.',
      401,
    );
  }
}

export async function captureCredentialSession():
  Promise<StudentCredentialSession> {

  assertSecureConnection();

  const generation = getSessionGeneration();

  assertSessionAvailable(generation);

  const [
    accessToken,
    cachedUser,
    cleanupRequired,
  ] = await Promise.all([
    tokenStorage.getAccessToken(),
    tokenStorage.getStoredUser(),
    tokenStorage.isCleanupRequired(),
  ]);

  assertSessionAvailable(generation);

  if (
    !accessToken ||
    accessToken.startsWith('mock-') ||
    cleanupRequired
  ) {
    throw new ApiError(
      'A valid school login is required.',
      401,
    );
  }

  assertAdministrator(cachedUser);

  const freshUser = await apiRequest<AuthUser>(
    '/api/auth/me',
    {
      method: 'GET',
      skipAuth: true,
      skipRefresh: true,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Cache-Control': 'no-store',
      },
    },
  );

  assertSessionAvailable(generation);
  assertAdministrator(freshUser);

  if (
    String(freshUser.id) !==
      String(cachedUser?.id ?? '') ||
    String(freshUser.organization?.id ?? '') !==
      String(cachedUser?.organization?.id ?? '')
  ) {
    throw new ApiError(
      'The verified school session does not match.',
      401,
    );
  }

  const session: StudentCredentialSession =
    Object.freeze({
      accessToken,
      userId: String(freshUser.id),
      organizationId: String(
        freshUser.organization?.id,
      ),
      generation,
    });

  await assertCredentialSession(session);

  return session;
}

export async function credentialRequestOptions(
  session: StudentCredentialSession,
) {
  await assertCredentialSession(session);

  return {
    skipAuth: true,
    skipRefresh: true,
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
      'Cache-Control': 'no-store',
    },
  };
}

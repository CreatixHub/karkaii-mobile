import { API_URL } from '@/config/env';
import { tokenStorage } from './tokenStorage';
import type {
  AuthSession,
  AuthUser,
  ChangePasswordPayload,
  ForgotPasswordPayload,
  LoginCredentials,
  OrganizationInfo,
  ResetPasswordPayload,
} from '@/types/auth';

export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status = 500, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

interface RequestOptions extends RequestInit {
  skipAuth?: boolean;
  skipRefresh?: boolean;
}

let refreshInFlight: Promise<string | null> | null = null;

// MOBILE_REFRESH_SUSPENSION_GUARD
let refreshSuspensionCount = 0;

// MOBILE_SESSION_GENERATION_GUARD
let sessionGeneration = 0;

export function invalidateSessionRequests(): void {
  sessionGeneration += 1;
}

export function getSessionGeneration(): number {
  return sessionGeneration;
}

function assertSessionGeneration(expected: number): void {
  if (sessionGeneration !== expected) {
    throw new ApiError(
      'Your authentication session has changed. Please try again.',
      401,
    );
  }
}

export function suspendAutomaticRefresh(): () => void {
  refreshSuspensionCount += 1;

  let released = false;

  return () => {
    if (released) return;

    released = true;
    refreshSuspensionCount -= 1;
  };
}

export async function waitForPendingRefresh(): Promise<void> {
  const pending = refreshInFlight;

  if (pending) {
    await pending.catch(() => null);
  }
}

export function isAutomaticRefreshSuspended(): boolean {
  return refreshSuspensionCount > 0;
}

// MOBILE_SECURE_SESSION_CLEANUP
let sessionCleanupInFlight: Promise<void> | null = null;

export function clearLocalAuthSession(): Promise<void> {
  if (sessionCleanupInFlight) {
    return sessionCleanupInFlight;
  }

  const releaseRefresh = suspendAutomaticRefresh();

  invalidateSessionRequests();

  sessionCleanupInFlight = (async () => {
    try {
      // Persist cleanup intent before removing credentials.
      let markerWriteFailed = false;

      try {
        await tokenStorage.setCleanupRequired(true);
      } catch {
        markerWriteFailed = true;
      }

      // Drain pending refresh writes before removing credentials.
      await waitForPendingRefresh();

      // Attempt deletion even if writing the marker failed.
      await tokenStorage.clearTokens();
      await tokenStorage.setSessionOnly(false);

      // Verify that authentication credentials are no longer readable.
      const [accessToken, refreshToken, storedUser, sessionOnly] =
        await Promise.all([
          tokenStorage.getAccessToken(),
          tokenStorage.getRefreshToken(),
          tokenStorage.getStoredUser(),
          tokenStorage.isSessionOnly(),
        ]);

      if (accessToken || refreshToken || storedUser || sessionOnly) {
        throw new ApiError(
          'Unable to completely clear the saved session.',
          500,
        );
      }

      // Credentials have been removed and verified.
      // Clear any persistent cleanup restriction.
      await tokenStorage.setCleanupRequired(false);

      if (await tokenStorage.isCleanupRequired()) {
        throw new ApiError(
          'Unable to complete saved session cleanup.',
          500,
        );
      }

      if (markerWriteFailed) {
        // Credential deletion and read-back succeeded despite
        // the initial marker write failure.
      }
    } finally {
      invalidateSessionRequests();
      releaseRefresh();
    }
  })().finally(() => {
    sessionCleanupInFlight = null;
  });

  return sessionCleanupInFlight;
}

export async function waitForSessionCleanup(): Promise<void> {
  const pending = sessionCleanupInFlight;

  if (pending) {
    await pending;
  }
}

async function refreshAccessToken(): Promise<string | null> {
  if (isAutomaticRefreshSuspended()) return null;

  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const refreshToken = await tokenStorage.getRefreshToken();
    if (!refreshToken) {
      await tokenStorage.clearTokens();
      return null;
    }
    try {
      const refreshResponse = await authApi.refresh(refreshToken);
      await tokenStorage.setTokens(refreshResponse.accessToken, refreshResponse.refreshToken);
      if (refreshResponse.user) {
        await tokenStorage.setStoredUser(refreshResponse.user);
      }
      return refreshResponse.accessToken;
    } catch (error) {
      // MOBILE_REFRESH_TEMPORARY_FAILURE_PROTECTION
      // Do not erase credentials for temporary server failures.
      if (
        error instanceof ApiError &&
        (
          error.status === 0 ||
          error.status === 408 ||
          error.status === 409 ||
          error.status === 429 ||
          error.status >= 500
        )
      ) {
        throw error;
      }

      await tokenStorage.clearTokens();
      return null;
    }
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

// MOBILE_AUTH_REQUEST_TIMEOUT
const AUTH_REQUEST_TIMEOUT_MS = 15000;

async function fetchWithAuthTimeout(
  url: string,
  options: RequestOptions,
  authenticationRequest: boolean,
): Promise<Response> {
  if (!authenticationRequest) {
    return fetch(url, options);
  }

  const controller = new AbortController();
  const externalSignal = options.signal;

  let timedOut = false;

  const cancelFromCaller = () => {
    controller.abort();
  };

  if (externalSignal?.aborted) {
    controller.abort();
  } else {
    externalSignal?.addEventListener(
      'abort',
      cancelFromCaller,
    );
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, AUTH_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });

    // Read the response body while the timeout is active.
    const body = await response.text();

    if (timedOut) {
      throw new ApiError(
        'The school server took too long to respond. Please try again.',
        408,
      );
    }

    if (controller.signal.aborted) {
      throw new ApiError('Request cancelled.', 0);
    }

    return new Response(
      response.status === 204 ||
      response.status === 205 ||
      response.status === 304
        ? null
        : body,
      {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      },
    );

  } catch (error) {
    if (timedOut) {
      throw new ApiError(
        'The school server took too long to respond. Please try again.',
        408,
      );
    }

    throw error;

  } finally {
    clearTimeout(timer);

    externalSignal?.removeEventListener(
      'abort',
      cancelFromCaller,
    );
  }
}

export async function apiRequest<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  const expectedGeneration = getSessionGeneration();

  const sessionBound =
    !options.skipAuth ||
    new Headers(options.headers ?? {}).has('Authorization');

  const assertCurrentSession = () => {
    if (sessionBound) {
      assertSessionGeneration(expectedGeneration);
    }
  };

  const url = `${API_URL.replace(/\/$/, '')}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const headers = new Headers(options.headers ?? {});

  const authenticationRequest =
    /^\/?api\/auth(?:\/|$)/.test(endpoint);

  headers.set('Content-Type', 'application/json');
  headers.set('X-Client', 'mobile');

  if (!options.skipAuth) {
    const token = await tokenStorage.getAccessToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  assertCurrentSession();

  let response: Response;
  try {
    response = await fetchWithAuthTimeout(
      url,
      { ...options, headers },
      authenticationRequest,
    );
  } catch (netError: any) {
    if (netError instanceof ApiError) {
      throw netError;
    }
    throw new ApiError(
      `Unable to connect to school server (${API_URL}). Please check your Wi-Fi/network connection.`,
      0,
      netError
    );
  }

  assertCurrentSession();

  // Handle 401 Unauthorized with a single shared token refresh across concurrent requests
  if (response.status === 401 && !options.skipAuth && !options.skipRefresh) {
    if (isAutomaticRefreshSuspended()) {
      throw new ApiError('Authentication is changing. Please try again.', 401);
    }

    const newToken = await refreshAccessToken();

    assertCurrentSession();

    if (isAutomaticRefreshSuspended()) {
      throw new ApiError('Authentication is changing. Please try again.', 401);
    }

    if (!newToken) {
      throw new ApiError('Session expired. Please sign in again.', 401);
    }

    headers.set('Authorization', `Bearer ${newToken}`);
    let retryRes: Response;
    try {
      retryRes = await fetchWithAuthTimeout(
        url,
        { ...options, headers },
        authenticationRequest,
      );
    } catch (netError: any) {
      if (netError instanceof ApiError) {
        throw netError;
      }
      throw new ApiError(
        `Unable to connect to school server (${API_URL}). Please check your Wi-Fi/network connection.`,
        0,
        netError
      );
    }
    assertCurrentSession();

    const retryData = await parseResponse<T>(retryRes);

    assertCurrentSession();

    return retryData;
  }

  const responseData = await parseResponse<T>(response);

  assertCurrentSession();

  return responseData;
}

export const request = apiRequest;

// The backend wraps every successful response as { success: true, data, meta } (see backend/src/lib/respond.ts).
// Error responses are NOT wrapped (e.g. { message, errors }), so only unwrap on the success path.
function unwrapEnvelope<T>(body: unknown): T {
  if (body !== null && typeof body === 'object' && 'success' in body && 'data' in body) {
    return (body as { data: T }).data;
  }
  return body as T;
}

async function parseResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  let json: any = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { message: text };
    }
  }

  if (!response.ok) {
    const message =
      json?.message ||
      json?.error ||
      (response.status === 401 ? 'Invalid email or password' : `Server error (${response.status})`);
    throw new ApiError(message, response.status, json);
  }

  return unwrapEnvelope<T>(json);
}

export const authApi = {
  /**
   * POST /api/auth/login
   * Expects { email, password, organization? } with X-Client: mobile
   * Returns { accessToken, refreshToken, expiresIn, user, organizations }
   */
  async login(credentials: LoginCredentials): Promise<AuthSession> {
    const identifier = credentials.email.trim();
    const who = identifier.includes('@') ? { email: identifier } : { username: identifier };
    const payload: Record<string, string | undefined> = {
      ...who,
      password: credentials.password,
    };
    if (credentials.organization?.trim()) {
      payload.organization = credentials.organization.trim();
    }

    const res = await apiRequest<{
      accessToken: string;
      refreshToken?: string;
      expiresIn?: number | string;
      user: AuthUser;
      organizations?: OrganizationInfo[];
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuth: true,
      skipRefresh: true,
    });

    return {
      accessToken: res.accessToken,
      refreshToken: res.refreshToken,
      expiresIn: res.expiresIn,
      user: res.user,
      organizations: res.organizations ?? [],
    };
  },

  /**
   * POST /api/auth/refresh
   * Mobile clients send { refreshToken } in JSON body
   */
  async refresh(refreshToken: string): Promise<AuthSession> {
    return apiRequest<AuthSession>('/api/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
      skipAuth: true,
      skipRefresh: true,
    });
  },

  /**
   * POST /api/auth/logout
   * Sends { refreshToken } in body to revoke the session chain
   */
  async logout(refreshToken?: string): Promise<void> {
    try {
      await apiRequest<void>('/api/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
        skipAuth: true,
        skipRefresh: true,
      });
    } catch (e) {
      // Logout should never block client-side session cleanup
      console.warn('[authApi.logout] Server logout notice failed:', e);
    }
  },

  /**
   * GET /api/auth/me
   * Fetches current authenticated user profile & tenant organization
   */
  async getCurrentUser(): Promise<{ user: AuthUser; organizations: OrganizationInfo[] }> {
    const res = await apiRequest<AuthUser & { organizations?: OrganizationInfo[] }>('/api/auth/me', {
      method: 'GET',
    });
    const organizations = res.organizations ?? [];
    return { user: res, organizations };
  },

  /**
   * POST /api/auth/switch-organization
   * Switches the active school tenant
   */
  async switchOrganization(organizationSlug: string, refreshToken?: string): Promise<AuthSession> {
    return apiRequest<AuthSession>('/api/auth/switch-organization', {
      method: 'POST',
      body: JSON.stringify({ organization: organizationSlug, refreshToken }),
    });
  },

  /**
   * POST /api/auth/change-password
   * Changes the authenticated account password.
   * The backend revokes all existing sessions on success.
   * The caller must complete local session cleanup.
   */
  async changePassword(
    payload: ChangePasswordPayload,
    expectedAccessToken: string,
  ): Promise<void> {
    if (!expectedAccessToken) {
      throw new ApiError('Session expired. Please sign in again.', 401);
    }

    const activeToken = await tokenStorage.getAccessToken();

    if (activeToken !== expectedAccessToken) {
      throw new ApiError('Your session has changed. Please sign in again.', 401);
    }

    if (!payload.currentPassword || payload.currentPassword.length > 200) {
      throw new ApiError('Enter a valid current password.', 400);
    }

    if (payload.newPassword.length < 8 || payload.newPassword.length > 128) {
      throw new ApiError('New password must contain 8 to 128 characters.', 400);
    }

    if (payload.currentPassword === payload.newPassword) {
      throw new ApiError('New password must be different from the current password.', 400);
    }

    // MOBILE_PASSWORD_CHANGE_NO_REPLAY
    // Pin the request to the caller's authenticated access token.
    await apiRequest<void>('/api/auth/change-password', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${expectedAccessToken}`,
      },
      body: JSON.stringify({
        currentPassword: payload.currentPassword,
        newPassword: payload.newPassword,
      }),
      skipAuth: true,
      skipRefresh: true,
    });
  },

  /**
   * POST /api/auth/forgot-password
   */
  async forgotPassword(payload: ForgotPasswordPayload): Promise<{ message?: string }> {
    return apiRequest<{ message?: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuth: true,
      skipRefresh: true,
    });
  },

  /**
   * POST /api/auth/reset-password
   */
  async resetPassword(payload: ResetPasswordPayload): Promise<{ message?: string }> {
    return apiRequest<{ message?: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuth: true,
      skipRefresh: true,
    });
  },
};


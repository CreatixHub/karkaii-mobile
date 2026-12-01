/**
 * Real authentication against the existing backend (POST /api/auth/login, refresh, logout, GET /api/auth/me).
 * The person's role comes from the backend response and decides the dashboard and menu through ./access.
 * Tokens live in the device's secure storage (Keychain / Keystore); see src/services/api/.
 *
 * The rest of the app still shows its local sample data; only sign-in is real. A student, teacher or parent is linked
 * to the matching local record (by admission number, email or phone) so their own-records views have something to show.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { snapshot } from '@/core/store/store';
import type { StaffRecord, StudentRecord, TeacherRecord } from '@/data/seed/master';
import {
  ApiError,
  authApi,
  clearLocalAuthSession,
  getSessionGeneration,
  invalidateSessionRequests,
  suspendAutomaticRefresh,
  waitForPendingRefresh,
  waitForSessionCleanup,
} from '@/services/api/authApi';
import { tokenStorage } from '@/services/api/tokenStorage';
import { canManage, canOpenModule, canOpenPage, roleHomePage, type RoleKey } from './access';
import { phoneKey } from './accounts';
import { userFromBackend } from './backendUser';
import type { MockUser } from './mockUsers';
import type { AuthUser } from '@/types/auth';

export { MOCK_USERS, type MockUser } from './mockUsers';

interface AuthValue {
  user: MockUser | null;
  role: RoleKey | null;
  isAuthenticated: boolean;
  /** True when the backend requires a password change. */
  mustChangePassword: boolean;
  /** True when a boolean password policy flag is available. */
  passwordPolicyKnown: boolean;
  /** True while the saved session is being restored at start-up. */
  isLoading: boolean;
  isForegroundVerificationRequired: boolean;
  revalidateSession: () => Promise<void>;
  sessionRecoveryError: string | null;
  sessionCleanupRequired: boolean;
  /** `identifier` is the User ID: the email or username the backend knows. Throws an Error with a readable message. */
  login: (identifier: string, password: string, rememberMe?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  homePage: string;
  canManage: boolean;
  canOpenModule: (moduleLabel: string) => boolean;
  canOpenPage: (sectionKey: string, pageKey: string) => boolean;
}

const AuthContext = createContext<AuthValue | null>(null);

// MOBILE_RECOVERABLE_CONNECTION_FAILURE
function isRecoverableSessionError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (
      error.status === 0 ||
      error.status === 408 ||
      error.status === 409 ||
      error.status === 429 ||
      error.status >= 500
    )
  );
}

function sessionRecoveryMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 408) {
      return 'The school server took too long to respond. Please try again.';
    }

    if (error.status === 0) {
      return 'Unable to connect to the school server. Check your internet connection.';
    }

    if (error.status === 429) {
      return 'Too many requests. Please wait before trying again.';
    }

    if (error.status === 409) {
      return 'Session verification is temporarily unavailable. Please try again.';
    }
  }

  return 'The school server is temporarily unavailable. Please try again.';
}

// MOBILE_AUTH_TRANSITION_COORDINATION
let loginInFlight: Promise<void> | null = null;
let logoutInFlight: Promise<void> | null = null;

// MOBILE_FAILED_CLEANUP_RESTRICTION
let cleanupRequired = false;

// MOBILE_STARTUP_SESSION_PROTECTION
let restorationInFlight: Promise<void> | null = null;

// MOBILE_FOREGROUND_REVALIDATION
let foregroundVerificationInFlight: Promise<void> | null = null;
const NOT_ASSIGNED = 'Your account is not assigned to a school role yet. Please contact the school office.';

/** Link the signed-in person to their local sample record, so own-records screens (student, parent, teacher) have data. */
function withRecordLinks(person: MockUser, raw: AuthUser): MockUser {
  const username = (raw.username ?? '').toLowerCase();
  const email = (raw.email ?? '').toLowerCase();
  const phone = phoneKey(raw.phone ?? '');
  const sameContact = (e?: string, p?: string) => (!!email && (e ?? '').toLowerCase() === email) || (phone.length === 10 && phoneKey(p ?? '') === phone);
  if (person.role === 'student') {
    const s = snapshot<StudentRecord>('students').find((x) => (!!username && x.admissionNo.toLowerCase() === username) || sameContact(x.email, x.phone));
    return s ? { ...person, studentId: s.id } : person;
  }
  if (person.role === 'teacher') {
    const t = snapshot<TeacherRecord>('teachers').find((x) => (!!username && x.employeeId.toLowerCase() === username) || sameContact(x.email, x.phone));
    return t ? { ...person, teacherId: t.id } : person;
  }
  if (person.role === 'parent') {
    const kids = snapshot<StudentRecord>('students').filter((x) => phone.length === 10 && phoneKey(x.parentPhone) === phone).map((x) => x.id);
    return kids.length ? { ...person, childIds: kids } : person;
  }
  if (person.role !== 'admin') {
    const st = snapshot<StaffRecord>('staff').find((x) => sameContact(x.email, x.phone));
    return st ? { ...person, title: `${st.designation}, ${st.department}` } : person;
  }
  return person;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<MockUser | null>(null);
  const [isLoading, setLoading] = useState(true);

  const [
    sessionCleanupRequired,
    setSessionCleanupRequired,
  ] = useState(cleanupRequired);

  const [
    sessionRecoveryError,
    setSessionRecoveryError,
  ] = useState<string | null>(null);

  // MOBILE_FOREGROUND_LIFECYCLE_TRACKING
  const appStateRef = useRef<string | null | undefined>(
    AppState.currentState,
  );

  const foregroundRevisionRef = useRef(0);

  // MOBILE_FOREGROUND_PROVIDER_LIFECYCLE
  const providerMountedRef = useRef(false);
  const providerRevisionRef = useRef(0);

  useEffect(() => {
    providerMountedRef.current = true;
    providerRevisionRef.current += 1;

    return () => {
      providerMountedRef.current = false;
      providerRevisionRef.current += 1;
    };
  }, []);

  const [
    foregroundRevision,
    setForegroundRevision,
  ] = useState(0);

  const [
    isForegroundVerificationRequired,
    setForegroundVerificationRequired,
  ] = useState(false);

  useEffect(() => {
    const subscription = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        const previousState = appStateRef.current;

        appStateRef.current = nextState;

        if (
          nextState === 'background' ||
          nextState === 'inactive'
        ) {
          setForegroundVerificationRequired(true);
        }

        if (
          (previousState === 'background' ||
            previousState === 'inactive') &&
          nextState === 'active'
        ) {
          foregroundRevisionRef.current += 1;

          setForegroundRevision(
            foregroundRevisionRef.current,
          );

          setForegroundVerificationRequired(true);
        }
      },
    );

    return () => {
      subscription.remove();
    };
  }, []);

  // Restore a saved session without overwriting a newer login or logout.
  useEffect(() => {
    let alive = true;

    const expectedGeneration = getSessionGeneration();

    const isCurrentRestoration = () =>
      alive &&
      getSessionGeneration() === expectedGeneration;

    const previousRestoration = restorationInFlight;

    const operation = (async () => {
      try {
        if (previousRestoration) {
          await previousRestoration.catch(() => undefined);
        }

        await waitForSessionCleanup();

        if (!isCurrentRestoration()) return;

        // MOBILE_STARTUP_PERSISTENT_CLEANUP_CHECK
        if (
          cleanupRequired ||
          await tokenStorage.isCleanupRequired()
        ) {
          if (!isCurrentRestoration()) return;

          cleanupRequired = true;
          setUser(null);
          setSessionCleanupRequired(true);

          try {
            await clearLocalAuthSession();

            cleanupRequired = false;

            if (alive) {
              setSessionCleanupRequired(false);
            }
          } catch {
            // Keep authentication blocked until cleanup succeeds.
          }

          return;
        }

        if (await tokenStorage.isSessionOnly()) {
          if (!isCurrentRestoration()) return;

          await clearLocalAuthSession();
          return;
        }

        const cached = await tokenStorage.getStoredUser();
        const accessToken = await tokenStorage.getAccessToken();

        if (!isCurrentRestoration()) return;

        if (!cached || !accessToken) {
          await clearLocalAuthSession();
          return;
        }

        try {
          const { user: fresh } = await authApi.getCurrentUser();

          if (!isCurrentRestoration()) return;

          if (
            String(fresh.id) !== String(cached.id) ||
            String(fresh.organization?.id ?? '') !==
              String(cached.organization?.id ?? '')
          ) {
            throw new ApiError(
              'Saved authentication session does not match.',
              401,
            );
          }

          const person = userFromBackend(fresh);

          if (!person) {
            throw new ApiError(NOT_ASSIGNED, 401);
          }

          await tokenStorage.setStoredUser(fresh);

          if (!isCurrentRestoration()) return;

          setUser(withRecordLinks(person, fresh));
        } catch (error) {
          if (!isCurrentRestoration()) return;

          // MOBILE_MANDATORY_ONLINE_AUTHENTICATION
          // Cached authentication must never grant dashboard access.
          if (isRecoverableSessionError(error)) {
            setUser(null);
            setSessionRecoveryError(
              sessionRecoveryMessage(error),
            );

            // Preserve saved credentials for a future online attempt.
            return;
          }

          setUser(null);

          await clearLocalAuthSession();
        }
      } catch {
        if (isCurrentRestoration()) {
          setUser(null);

          try {
            await clearLocalAuthSession();
          } catch {
            // Storage is unavailable. Do not restore the user.
            cleanupRequired = true;

            if (alive) {
              setSessionCleanupRequired(true);
            }
          }
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();

    restorationInFlight = operation;

    void operation.finally(() => {
      if (restorationInFlight === operation) {
        restorationInFlight = null;
      }
    });

    return () => {
      alive = false;
    };
  }, []);

  const login = useCallback(async (
    identifier: string,
    password: string,
    rememberMe = true,
  ) => {
    if (logoutInFlight) {
      await logoutInFlight;
    }

    if (cleanupRequired) {
      throw new ApiError(
        'Please complete sign out before signing in again.',
        409,
      );
    }

    if (loginInFlight) {
      throw new ApiError('Sign-in is already in progress.', 409);
    }

    const releaseRefresh = suspendAutomaticRefresh();

    invalidateSessionRequests();

    const expectedGeneration = getSessionGeneration();

    const assertCurrentLogin = () => {
      if (getSessionGeneration() !== expectedGeneration) {
        throw new ApiError('Sign-in was cancelled.', 401);
      }
    };

    loginInFlight = (async () => {
      try {
        const pendingRestoration = restorationInFlight;

        if (pendingRestoration) {
          await pendingRestoration.catch(() => undefined);
        }

        const pendingVerification =
          foregroundVerificationInFlight;

        if (pendingVerification) {
          await pendingVerification.catch(() => undefined);
        }

        await waitForSessionCleanup();
        await waitForPendingRefresh();

        assertCurrentLogin();

        const session = await authApi.login({
          email: identifier,
          password,
        });

        try {
          assertCurrentLogin();

          const person = userFromBackend(session.user);

          if (!person) {
            throw new Error(NOT_ASSIGNED);
          }

          // Prevent a previous account's refresh token from surviving.
          await tokenStorage.clearTokens();

          assertCurrentLogin();

          await tokenStorage.setTokens(
            session.accessToken,
            session.refreshToken,
          );

          assertCurrentLogin();

          await tokenStorage.setStoredUser(session.user);

          assertCurrentLogin();

          await tokenStorage.setSessionOnly(!rememberMe);

          assertCurrentLogin();

          setUser(withRecordLinks(person, session.user));

          setForegroundVerificationRequired(
            appStateRef.current !== 'active',
          );

          setSessionRecoveryError(null);
        } catch (error) {
          // Revoke a newly issued session if sign-in cannot finish.
          await authApi.logout(session.refreshToken);
          await tokenStorage.clearTokens();
          await tokenStorage.setSessionOnly(false);

          setUser(null);

          throw error;
        }
      } finally {
        releaseRefresh();
      }
    })().finally(() => {
      loginInFlight = null;
    });

    return loginInFlight;
  }, []);

  const logout = useCallback(async () => {
    if (logoutInFlight) {
      return logoutInFlight;
    }

    const releaseRefresh = suspendAutomaticRefresh();

    invalidateSessionRequests();

    cleanupRequired = true;
    setSessionCleanupRequired(true);

    setUser(null);
    setSessionRecoveryError(null);
    setForegroundVerificationRequired(false);

    logoutInFlight = (async () => {
      try {
        try {
          await tokenStorage.setCleanupRequired(true);
        } catch {
          // Continue with server logout and local deletion.
          // The in-memory cleanup restriction remains active.
        }

        // Drain startup restoration before clearing credentials.
        const pendingRestoration = restorationInFlight;

        if (pendingRestoration) {
          await pendingRestoration.catch(() => undefined);
        }

        const pendingVerification =
          foregroundVerificationInFlight;

        if (pendingVerification) {
          await pendingVerification.catch(() => undefined);
        }

        // Prevent a pending login from restoring a signed-out account.
        const pendingLogin = loginInFlight;

        if (pendingLogin) {
          await pendingLogin.catch(() => undefined);
        }

        await waitForPendingRefresh();

        // MOBILE_LOGOUT_STORAGE_FAILURE_PROTECTION
        try {
          const refreshToken =
            await tokenStorage.getRefreshToken();

          if (refreshToken) {
            await authApi.logout(refreshToken);
          }
        } finally {
          // Attempt local cleanup even if reading the token fails.
          await clearLocalAuthSession();

          cleanupRequired = false;
          setSessionCleanupRequired(false);
        }
      } finally {
        setUser(null);
        releaseRefresh();
      }
    })().finally(() => {
      logoutInFlight = null;
    });

    return logoutInFlight;
  }, []);

  const revalidateSession = useCallback(async () => {
    if (cleanupRequired) {
      throw new ApiError(
        'Please complete sign out before verifying another session.',
        409,
      );
    }

    if (foregroundVerificationInFlight) {
      return foregroundVerificationInFlight;
    }

    if (
      loginInFlight ||
      logoutInFlight ||
      restorationInFlight
    ) {
      throw new ApiError(
        'Authentication is changing. Please try again.',
        409,
      );
    }

    const expectedGeneration = getSessionGeneration();

    const expectedForegroundRevision =
      foregroundRevisionRef.current;

    const expectedProviderRevision =
      providerRevisionRef.current;

    const isCurrentVerification = () =>
      providerMountedRef.current &&
      providerRevisionRef.current === expectedProviderRevision &&
      getSessionGeneration() === expectedGeneration;

    setForegroundVerificationRequired(true);

    const operation = (async () => {
      try {
        await waitForSessionCleanup();
        await waitForPendingRefresh();

        if (!isCurrentVerification()) return;

        const cached = await tokenStorage.getStoredUser();
        const accessToken = await tokenStorage.getAccessToken();

        if (!isCurrentVerification()) return;

        if (!cached || !accessToken) {
          setUser(null);
          setSessionRecoveryError(null);
          setForegroundVerificationRequired(false);

          cleanupRequired = true;
          setSessionCleanupRequired(true);

          await clearLocalAuthSession();

          cleanupRequired = false;
          setSessionCleanupRequired(false);

          return;
        }

        const { user: fresh } =
          await authApi.getCurrentUser();

        if (!isCurrentVerification()) return;

        if (
          String(fresh.id) !== String(cached.id) ||
          String(fresh.organization?.id ?? '') !==
            String(cached.organization?.id ?? '')
        ) {
          throw new ApiError(
            'Authentication identity does not match.',
            401,
          );
        }

        const person = userFromBackend(fresh);

        if (!person) {
          throw new ApiError(NOT_ASSIGNED, 401);
        }

        await tokenStorage.setStoredUser(fresh);

        if (!isCurrentVerification()) return;

        setUser(withRecordLinks(person, fresh));
        setSessionRecoveryError(null);

        if (
          foregroundRevisionRef.current ===
            expectedForegroundRevision &&
          appStateRef.current === 'active'
        ) {
          setForegroundVerificationRequired(false);
        }

      } catch (error) {
        if (!isCurrentVerification()) return;

        // Never grant access from cached authentication.
        setUser(null);

        if (isRecoverableSessionError(error)) {
          setSessionRecoveryError(
            sessionRecoveryMessage(error),
          );

          // Preserve credentials for a later online retry.
          throw error;
        }

        setSessionRecoveryError(null);
        setForegroundVerificationRequired(false);

        cleanupRequired = true;
        setSessionCleanupRequired(true);

        await clearLocalAuthSession();

        cleanupRequired = false;
        setSessionCleanupRequired(false);

        // Invalid session handled. Protected routes return to login.
        return;
      }
    })();

    foregroundVerificationInFlight = operation;

    try {
      await operation;
    } finally {
      if (foregroundVerificationInFlight === operation) {
        foregroundVerificationInFlight = null;
      }
    }
  }, []);

  // MOBILE_AUTOMATIC_FOREGROUND_VERIFICATION
  useEffect(() => {
    if (
      isLoading ||
      !user ||
      sessionRecoveryError !== null ||
      sessionCleanupRequired ||
      !isForegroundVerificationRequired ||
      appStateRef.current !== 'active'
    ) {
      return;
    }

    let alive = true;

    const verify = async () => {
      try {
        const pendingTransitions = [
          loginInFlight,
          logoutInFlight,
          restorationInFlight,
          foregroundVerificationInFlight,
        ];

        for (const pending of pendingTransitions) {
          if (pending) {
            await pending.catch(() => undefined);
          }
        }

        if (
          !alive ||
          !providerMountedRef.current ||
          cleanupRequired ||
          appStateRef.current !== 'active' ||
          foregroundRevisionRef.current !== foregroundRevision
        ) {
          return;
        }

        if (
          loginInFlight ||
          logoutInFlight ||
          restorationInFlight
        ) {
          setSessionRecoveryError(
            'Authentication is changing. Please try again.',
          );

          return;
        }

        await revalidateSession();
      } catch {
        // Authentication state is handled by revalidateSession.
        // Do not create an uncontrolled automatic retry loop.
      }
    };

    void verify();

    return () => {
      alive = false;
    };
  }, [
    isLoading,
    user?.id,
    sessionRecoveryError,
    sessionCleanupRequired,
    isForegroundVerificationRequired,
    foregroundRevision,
    revalidateSession,
  ]);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      role: user?.role ?? null,
      isAuthenticated: !!user,
      mustChangePassword: user?.mustChangePassword === true,
      passwordPolicyKnown:
        typeof user?.mustChangePassword === 'boolean',
      isLoading,
      isForegroundVerificationRequired,
      sessionRecoveryError,
      sessionCleanupRequired,
      revalidateSession,
      login,
      logout,
      homePage: user ? roleHomePage(user.role) : 'admin-dashboard',
      canManage: canManage(user?.role),
      canOpenModule: (label) => canOpenModule(user?.role, label),
      canOpenPage: (section, page) => canOpenPage(user?.role, section, page),
    }),
    [
      user,
      isLoading,
      isForegroundVerificationRequired,
      sessionRecoveryError,
      sessionCleanupRequired,
      revalidateSession,
      login,
      logout,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

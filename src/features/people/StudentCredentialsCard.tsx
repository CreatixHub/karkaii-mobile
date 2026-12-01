import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import {
  ActivityIndicator,
  AppState,
  Text,
  View,
} from 'react-native';

import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { Button, Card, Pill } from '@/ui/basics';
import { StudentCredentialEditor } from './StudentCredentialEditor';

import {
  credentialEditorCoordinator,
} from './credentialEditorCoordinator';

import {
  captureCredentialSession,
  assertCredentialSession,
  type StudentCredentialSession,
} from '@/services/api/studentCredentialSession';

import {
  studentCredentialsApi,
  type CredentialAccount,
  type StudentCredentials,
} from '@/services/api/studentCredentialsApi';

import {
  ApiError,
  getSessionGeneration,
} from '@/services/api/authApi';

// STUDENT_CREDENTIAL_DISPLAY

function AccountDetails({
  account,
}: {
  account: CredentialAccount | null;
}) {
  if (!account) {
    return (
      <Text className="mt-2 text-xs text-slate-500 dark:text-[#a29fb0]">
        No accessible login account is linked.
      </Text>
    );
  }

  return (
    <View className="mt-2">
      <View className="flex-row items-center justify-between">
        <Text className="text-xs text-slate-500 dark:text-[#a29fb0]">
          Account status
        </Text>

        <Pill
          label={account.status}
          tone={
            account.status === 'active'
              ? 'success'
              : 'neutral'
          }
        />
      </View>

      <Text className="mt-3 text-[11px] font-semibold text-slate-500 dark:text-[#a29fb0]">
        Username
      </Text>

      <Text
        selectable={false}
        className="mt-1 text-sm font-bold text-[#1b2240] dark:text-[#EFEFF2]"
      >
        {account.username || 'Not assigned'}
      </Text>

      <Text className="mt-3 text-[11px] font-semibold text-slate-500 dark:text-[#a29fb0]">
        Password
      </Text>

      <Text className="mt-1 text-xs text-slate-500 dark:text-[#a29fb0]">
        Existing passwords cannot be viewed.
      </Text>

      <Text className="mt-2 text-xs text-slate-600 dark:text-[#B9B7C0]">
        Password change required: {
          account.mustChangePassword ? 'Yes' : 'No'
        }
      </Text>

      {!account.canManageCredentials ||
        account.sharedAcrossSchools ? (
          <View className="mt-3 rounded-lg bg-amber-50 p-2 dark:bg-[#302719]">
            <Text className="text-xs text-amber-800 dark:text-amber-300">
              Credential changes are restricted for this account.
            </Text>
          </View>
        ) : null}
    </View>
  );
}

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isId(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    /^[1-9]\d{0,18}$/.test(value) &&
    (
      value.length < 19 ||
      value <= '9223372036854775807'
    )
  );
}

function nullableString(value: unknown): boolean {
  return value === null || typeof value === 'string';
}

function validAccount(value: unknown): boolean {
  if (value === null) return true;

  if (!isRecord(value)) return false;

  return (
    isId(value.userId) &&
    nullableString(value.username) &&
    nullableString(value.fullName) &&
    typeof value.userType === 'string' &&
    typeof value.status === 'string' &&
    typeof value.mustChangePassword === 'boolean' &&
    nullableString(value.passwordChangedAt) &&
    typeof value.sharedAcrossSchools === 'boolean' &&
    typeof value.canManageCredentials === 'boolean'
  );
}

function validateDisplayData(
  data: StudentCredentials,
  studentId: string,
): void {
  if (
    !isRecord(data) ||
    data.studentId !== studentId ||
    !validAccount(data.studentAccount) ||
    !Array.isArray(data.parentAccounts)
  ) {
    throw new ApiError(
      'Invalid credential response.',
      409,
    );
  }

  const guardianIds = new Set<string>();

  for (const parent of data.parentAccounts) {
    if (
      !isRecord(parent) ||
      !isId(parent.guardianId) ||
      typeof parent.fullName !== 'string' ||
      typeof parent.relation !== 'string' ||
      !validAccount(parent.account) ||
      guardianIds.has(parent.guardianId)
    ) {
      throw new ApiError(
        'Invalid parent account response.',
        409,
      );
    }

    guardianIds.add(parent.guardianId);

    if (parent.impact === null) continue;

    const impact = parent.impact;

    if (
      !isRecord(impact) ||
      !Array.isArray(impact.affectedChildren) ||
      !Array.isArray(impact.affectedStudentIds) ||
      !impact.affectedStudentIds.every(isId) ||
      impact.affectedStudentIds.length === 0 ||
      new Set(impact.affectedStudentIds).size !==
        impact.affectedStudentIds.length ||
      !impact.affectedStudentIds.includes(studentId) ||
      impact.affectedChildrenCount !==
        impact.affectedStudentIds.length ||
      impact.affectedChildren.length !==
        impact.affectedStudentIds.length ||
      impact.isSharedParentAccount !==
        (impact.affectedStudentIds.length > 1) ||
      impact.requiresSharedAccountConfirmation !==
        (impact.affectedStudentIds.length > 1)
    ) {
      throw new ApiError(
        'Invalid parent relationship response.',
        409,
      );
    }

    const children = new Set<string>();

    for (const child of impact.affectedChildren) {
      if (
        !isRecord(child) ||
        !isId(child.studentId) ||
        !nullableString(child.fullName) ||
        typeof child.admissionNo !== 'string' ||
        typeof child.status !== 'string' ||
        children.has(child.studentId) ||
        !impact.affectedStudentIds.includes(
          child.studentId,
        )
      ) {
        throw new ApiError(
          'Invalid linked student response.',
          409,
        );
      }

      children.add(child.studentId);
    }
  }
}

export function StudentCredentialsCard({
  studentId,
}: {
  studentId: string;
}) {
  const {
    user,
    role,
    isAuthenticated,
    passwordPolicyKnown,
    mustChangePassword,
    isForegroundVerificationRequired,
    sessionRecoveryError,
    sessionCleanupRequired,
  } = useAuth();

  const [data, setData] =
    useState<StudentCredentials | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sessionRef =
    useRef<StudentCredentialSession | null>(null);

  const revisionRef = useRef(0);
  const mountedRef = useRef(false);
  const focusedRef = useRef(false);
  const loadingRef = useRef(false);

  // GLOBAL_CARD_REVISION

  const loadedRevisionRef = useRef<number | null>(null);

  const credentialRevision = useSyncExternalStore(
    credentialEditorCoordinator.subscribe,
    credentialEditorCoordinator.getRevision,
    credentialEditorCoordinator.getRevision,
  );

  const allowed =
    isAuthenticated &&
    !!user &&
    (role === 'admin' || String(role) === 'owner') &&
    passwordPolicyKnown &&
    !mustChangePassword &&
    !isForegroundVerificationRequired &&
    !sessionRecoveryError &&
    !sessionCleanupRequired;

  // CREDENTIAL_LOOKUP_PROTECTION

  const activeEditor = useSyncExternalStore(
    credentialEditorCoordinator.subscribe,
    credentialEditorCoordinator.getSnapshot,
    credentialEditorCoordinator.getSnapshot,
  );

  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;

  const clear = useCallback(() => {
    revisionRef.current += 1;
    sessionRef.current = null;
    loadedRevisionRef.current = null;
    loadingRef.current = false;

    if (mountedRef.current) {
      setData(null);
      setLoading(false);
      setError(null);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    const subscription = AppState.addEventListener(
      'change',
      state => {
        if (state !== 'active') {
          clear();
        }
      },
    );

    return () => {
      mountedRef.current = false;
      revisionRef.current += 1;
      sessionRef.current = null;
      subscription.remove();
    };
  }, [clear]);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;

      return () => {
        focusedRef.current = false;
        clear();
      };
    }, [clear]),
  );

  useEffect(() => {
    clear();
  }, [
    studentId,
    user?.id,
    user?.school,
    role,
    allowed,
    clear,
  ]);

  const load = async () => {
    if (
      loadingRef.current ||
      credentialEditorCoordinator.isBusy() ||
      !allowedRef.current ||
      !focusedRef.current ||
      AppState.currentState !== 'active'
    ) {
      return;
    }

    const revision = ++revisionRef.current;
    const generation = getSessionGeneration();

    const lookupRevision =
      credentialEditorCoordinator.getRevision();

    loadingRef.current = true;
    sessionRef.current = null;

    setData(null);
    setError(null);
    setLoading(true);

    const current = () =>
      mountedRef.current &&
      focusedRef.current &&
      allowedRef.current &&
      !credentialEditorCoordinator.isBusy() &&
      credentialEditorCoordinator.isCurrentRevision(
        lookupRevision,
      ) &&
      revisionRef.current === revision &&
      getSessionGeneration() === generation &&
      AppState.currentState === 'active';

    try {
      const session = await captureCredentialSession();

      if (!current()) return;

      if (session.userId !== String(user?.id)) {
        throw new ApiError(
          'School session changed.',
          401,
        );
      }

      const result = await studentCredentialsApi.fetch(
        studentId,
        session,
      );

      validateDisplayData(result, studentId);

      await assertCredentialSession(session);

      if (!current()) return;

      loadedRevisionRef.current = lookupRevision;
      sessionRef.current = session;
      setData(result);

    } catch (cause) {
      if (!current()) return;

      const status =
        cause instanceof ApiError ? cause.status : 0;

      setError(
        status === 401
          ? 'Session expired. Please sign in again.'
          : status === 403
            ? 'Credential access is not permitted.'
            : status === 429
              ? 'Too many requests. Please wait.'
              : 'Unable to verify login credentials. Please try again.',
      );

    } finally {
      if (
        mountedRef.current &&
        revisionRef.current === revision
      ) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  };

  // Clear visible data when the pinned session changes.
  useEffect(() => {
    if (!data) return;

    let checking = false;

    const timer = setInterval(async () => {
      const session = sessionRef.current;

      if (!session || checking) return;

      const revision = revisionRef.current;
      checking = true;

      try {
        await assertCredentialSession(session);
      } catch {
        if (revisionRef.current === revision) {
          clear();
        }
      } finally {
        checking = false;
      }
    }, 2000);

    return () => clearInterval(timer);
  }, [data, clear]);

  const staleCredentials =
    data !== null &&
    loadedRevisionRef.current !== credentialRevision;

  useEffect(() => {
    if (staleCredentials && activeEditor === null) {
      clear();
    }
  }, [staleCredentials, activeEditor, clear]);

  if (!allowed || !isId(studentId)) return null;

  const visibleData =
    data &&
    (!staleCredentials || activeEditor !== null) &&
    data.studentId === studentId &&
    sessionRef.current?.userId === String(user?.id) &&
    sessionRef.current?.generation ===
      getSessionGeneration()
      ? data
      : null;

  return (
    <View className="mt-3">
      <Card>
        <Text className="text-base font-extrabold text-[#1b2240] dark:text-[#EFEFF2]">
          Login Credentials
        </Text>

        <Text className="mt-1 text-xs text-slate-500 dark:text-[#a29fb0]">
          Restricted administrator access
        </Text>

        {loading ? (
          <View className="mt-4 items-center">
            <ActivityIndicator color="#3D5EE1" />

            <Text className="mt-2 text-xs text-slate-500 dark:text-[#a29fb0]">
              Verifying school credentials...
            </Text>
          </View>
        ) : null}

        {error ? (
          <Text className="mt-3 text-xs text-red-600 dark:text-red-400">
            {error}
          </Text>
        ) : null}

        {visibleData ? (
          <View className="mt-3">
            <View className="rounded-xl border border-slate-200 p-3 dark:border-[#322D46]">
              <Text className="text-sm font-bold text-[#1b2240] dark:text-[#EFEFF2]">
                Student Account
              </Text>

              {!staleCredentials ? (
                <AccountDetails
                  account={visibleData.studentAccount}
                />
              ) : null}
              {visibleData.studentAccount &&
                sessionRef.current ? (
                  <StudentCredentialEditor
                    studentId={studentId}
                    studentStatus={visibleData.studentStatus}
                    account={visibleData.studentAccount}
                    session={sessionRef.current}
                    snapshotRevision={loadedRevisionRef.current ?? -1}
                    onInvalidate={clear}
                  />
                ) : null}
            </View>

            {visibleData.parentAccounts.map(parent => (
              <View
                key={parent.guardianId}
                className="mt-3 rounded-xl border border-slate-200 p-3 dark:border-[#322D46]"
              >
                <Text className="text-sm font-bold text-[#1b2240] dark:text-[#EFEFF2]">
                  Parent Account
                </Text>

                <Text className="mt-1 text-xs text-slate-500 dark:text-[#a29fb0]">
                  {parent.fullName} - {parent.relation}
                </Text>

                {!staleCredentials ? (
                  <AccountDetails account={parent.account} />
                ) : null}
                {parent.account &&
                  sessionRef.current ? (
                    <StudentCredentialEditor
                      studentId={studentId}
                      studentStatus={visibleData.studentStatus}
                      account={parent.account}
                      parent={parent}
                      session={sessionRef.current}
                    snapshotRevision={loadedRevisionRef.current ?? -1}
                      onInvalidate={clear}
                    />
                  ) : null}

                {!staleCredentials && parent.impact ? (
                  <View className="mt-3 rounded-lg bg-slate-50 p-2 dark:bg-[#1B1632]">
                    <Text className="text-xs font-semibold text-[#1b2240] dark:text-[#EFEFF2]">
                      Linked children: {
                        parent.impact.affectedChildrenCount
                      }
                    </Text>

                    {parent.impact.isSharedParentAccount ? (
                      <Text className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                        Shared account. Credential changes affect all linked children.
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ))}

            {visibleData.parentAccounts.length === 0 ? (
              <Text className="mt-3 text-xs text-slate-500 dark:text-[#a29fb0]">
                No linked parent accounts found.
              </Text>
            ) : null}
          </View>
        ) : null}

        <View className="mt-3">
          {visibleData || loading ? (
            <Button
              variant="secondary"
              label={
                loading
                  ? 'Cancel viewing'
                  : 'Hide Login Credentials'
              }
              onPress={clear}
            />
          ) : activeEditor !== null ? (
            <Text className="text-xs text-slate-500 dark:text-[#a29fb0]">
              Finish the active credential operation before
              viewing another account.
            </Text>
          ) : (
            <Button
              label={
                error
                  ? 'Retry credential lookup'
                  : 'View Login Credentials'
              }
              onPress={load}
            />
          )}
        </View>
      </Card>
    </View>
  );
}

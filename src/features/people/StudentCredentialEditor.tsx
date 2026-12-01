import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import {
  AppState,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Button } from '@/ui/basics';

import {
  credentialEditorCoordinator,
} from './credentialEditorCoordinator';

import {
  ApiError,
  getSessionGeneration,
} from '@/services/api/authApi';

import {
  assertCredentialSession,
  type StudentCredentialSession,
} from '@/services/api/studentCredentialSession';

import {
  studentCredentialsApi,
  type CredentialAccount,
  type CredentialTarget,
  type ParentCredentialAccount,
} from '@/services/api/studentCredentialsApi';

// ADMIN_CREDENTIAL_EDITOR

interface Props {
  studentId: string;
  studentStatus: string;
  account: CredentialAccount;
  session: StudentCredentialSession;
  snapshotRevision: number;
  parent?: ParentCredentialAccount;
  onInvalidate: () => void;
}

type EditorMode =
  | 'username'
  | 'password'
  | null;

type ResetMode =
  | 'manual'
  | 'generate';

const inputStyle =
  'mt-2 rounded-lg border border-slate-200 ' +
  'bg-white px-3 py-3 text-sm text-[#1b2240] ' +
  'dark:border-[#322D46] dark:bg-[#1B1632] ' +
  'dark:text-[#EFEFF2]';

export function StudentCredentialEditor({
  studentId,
  studentStatus,
  account,
  session,
  snapshotRevision,
  parent,
  onInvalidate,
}: Props) {

  const [mode, setMode] =
    useState<EditorMode>(null);

  const [resetMode, setResetMode] =
    useState<ResetMode>('manual');

  const [username, setUsername] =
    useState(account.username ?? '');

  const [password, setPassword] =
    useState('');

  const [confirmation, setConfirmation] =
    useState('');

  const [showPassword, setShowPassword] =
    useState(false);

  const [sharedConfirmed, setSharedConfirmed] =
    useState(false);

  const [resetConfirmed, setResetConfirmed] =
    useState(false);

  const [busy, setBusy] =
    useState(false);

  const [error, setError] =
    useState<string | null>(null);

  const [result, setResult] =
    useState<string | null>(null);

  const [temporaryPassword, setTemporaryPassword] =
    useState<string | null>(null);

  // TEMPORARY_PASSWORD_LIFECYCLE

  const [temporaryPasswordExpired, setTemporaryPasswordExpired] =
    useState(false);

  const [blocked, setBlocked] =
    useState(false);

  const mountedRef = useRef(false);
  const revisionRef = useRef(0);
  const busyRef = useRef(false);
  const blockedRef = useRef(false);

  // SHARED_EDITOR_COORDINATION

  const ownerRef = useRef(Symbol('credential-editor'));

  const activeOwner = useSyncExternalStore(
    credentialEditorCoordinator.subscribe,
    credentialEditorCoordinator.getSnapshot,
    credentialEditorCoordinator.getSnapshot,
  );

  const credentialRevision = useSyncExternalStore(
    credentialEditorCoordinator.subscribe,
    credentialEditorCoordinator.getRevision,
    credentialEditorCoordinator.getRevision,
  );

  const staleSnapshot =
    snapshotRevision !== credentialRevision;

  const anotherEditorActive =
    activeOwner !== null &&
    activeOwner !== ownerRef.current;

  function releaseEditor() {
    credentialEditorCoordinator.release(
      ownerRef.current,
    );
  }

  const impact = parent?.impact ?? null;

  const shared =
    impact?.isSharedParentAccount === true;

  const eligible =
    studentStatus === 'active' &&
    account.status === 'active' &&
    account.canManageCredentials === true &&
    account.sharedAcrossSchools === false &&
    account.userId !== session.userId &&
    (
      !parent ||
      (
        parent.account?.userId === account.userId &&
        impact !== null &&
        impact.affectedStudentIds.includes(studentId)
      )
    );

  function clearPasswords() {
    setPassword('');
    setConfirmation('');
    setTemporaryPassword(null);
    setTemporaryPasswordExpired(false);
    setShowPassword(false);
  }

  useEffect(() => {
    mountedRef.current = true;

    const subscription = AppState.addEventListener(
      'change',
      state => {
        if (state !== 'active') {
          revisionRef.current += 1;
          blockedRef.current = true;
          clearPasswords();
          setMode(null);
          setResult(null);
          setBlocked(true);
          onInvalidate();
        }
      },
    );

    return () => {
      mountedRef.current = false;
      revisionRef.current += 1;
      subscription.remove();

      if (!busyRef.current) {
        releaseEditor();
      }
    };
  }, [onInvalidate]);

  useEffect(() => {
    if (!temporaryPassword) return;

    const timer = setTimeout(() => {
      setTemporaryPassword(null);
      setTemporaryPasswordExpired(true);
    }, 60_000);

    return () => clearTimeout(timer);
  }, [temporaryPassword]);

  function openEditor(nextMode: EditorMode) {
    if (
      !eligible ||
      !mountedRef.current ||
      !credentialEditorCoordinator.isCurrentRevision(
        snapshotRevision,
      ) ||
      busyRef.current ||
      blockedRef.current ||
      AppState.currentState !== 'active'
    ) {
      return;
    }

    if (
      !credentialEditorCoordinator.acquire(
        ownerRef.current,
      )
    ) {
      return;
    }

    setUsername(account.username ?? '');
    clearPasswords();
    setError(null);
    setResult(null);
    setResetMode('manual');
    setSharedConfirmed(false);
    setResetConfirmed(false);
    setMode(nextMode);
  }

  function closeEditor() {
    if (busyRef.current) return;

    clearPasswords();
    setError(null);
    setResult(null);
    setMode(null);

    if (blockedRef.current) {
      onInvalidate();
    }

    releaseEditor();
  }

  function buildTarget(): CredentialTarget {
    if (!parent) {
      return {
        type: 'student',
        expectedUserId: account.userId,
      };
    }

    if (!impact) {
      throw new ApiError(
        'Parent relationships must be verified.',
        409,
      );
    }

    if (shared && !sharedConfirmed) {
      throw new ApiError(
        'Confirm the affected children first.',
        400,
      );
    }

    return {
      type: 'parent',
      guardianId: parent.guardianId,
      expectedUserId: account.userId,
      impactConfirmation: {
        expectedAffectedStudentIds: [
          ...impact.affectedStudentIds,
        ],
        confirmSharedAccount: sharedConfirmed,
      },
    };
  }

  async function submit() {
    if (
      !credentialEditorCoordinator.isOwner(
        ownerRef.current,
      ) ||
      busyRef.current ||
      blockedRef.current ||
      !mountedRef.current ||
      !credentialEditorCoordinator.isCurrentRevision(
        snapshotRevision,
      ) ||
      !eligible ||
      !mode ||
      AppState.currentState !== 'active'
    ) {
      return;
    }

    setError(null);

    if (shared && !sharedConfirmed) {
      setError('Confirm all affected children.');
      return;
    }

    if (mode === 'username') {
      const normalized =
        username.trim().toLowerCase();

      if (!/^[a-z0-9._-]{3,50}$/.test(normalized)) {
        setError(
          'Use 3 to 50 letters, numbers, dots, underscores or hyphens.',
        );
        return;
      }

      if (normalized === account.username) {
        setError('Enter a different username.');
        return;
      }
    }

    if (mode === 'password') {
      if (!resetConfirmed) {
        setError('Confirm the password reset first.');
        return;
      }

      if (resetMode === 'manual') {
        if (
          password.length < 12 ||
          password.length > 128 ||
          password.trim().length < 12
        ) {
          setError(
            'Password must contain 12 to 128 characters.',
          );
          return;
        }

        if (password !== confirmation) {
          setError('Passwords do not match.');
          return;
        }
      }
    }

    const revision = ++revisionRef.current;

    busyRef.current = true;
    setBusy(true);

    let dispatched = false;

    const current = () =>
      mountedRef.current &&
      revisionRef.current === revision &&
      getSessionGeneration() === session.generation &&
      AppState.currentState === 'active';

    try {
      await assertCredentialSession(session);

      if (!current()) return;

      if (
        !credentialEditorCoordinator.isOwner(
          ownerRef.current,
        ) ||
        !credentialEditorCoordinator.isCurrentRevision(
          snapshotRevision,
        )
      ) {
        throw new ApiError(
          'Credentials changed. Reload the profile.',
          409,
        );
      }

      const target = buildTarget();

      if (mode === 'username') {
        dispatched = true;

        await studentCredentialsApi.updateUsername(
          studentId,
          {
            target,
            expectedUsername: account.username,
            username: username.trim().toLowerCase(),
          },
          session,
        );

        if (!current()) return;

        blockedRef.current = true;
        setBlocked(true);

        setResult('Username updated successfully.');

      } else {
        dispatched = true;

        const response =
          await studentCredentialsApi.resetPassword(
            studentId,
            {
              target,
              expectedUsername: account.username,
              expectedPasswordChangedAt:
                account.passwordChangedAt,
              reset:
                resetMode === 'manual'
                  ? {
                      mode: 'manual',
                      password,
                    }
                  : {
                      mode: 'generate',
                    },
            },
            session,
          );

        if (!current()) return;

        blockedRef.current = true;
        setBlocked(true);

        setPassword('');
        setConfirmation('');
        setShowPassword(false);

        if (resetMode === 'generate') {
          setTemporaryPasswordExpired(false);
          setTemporaryPassword(
            response.temporaryPassword,
          );
        }

        setResult(
          'Password reset successfully. ' +
          'The user must sign in again and change their password.',
        );
      }

      setMode(null);

    } catch (cause) {
      if (!current()) return;

      clearPasswords();

      blockedRef.current = true;
      setBlocked(true);
      setMode(null);

      const status =
        cause instanceof ApiError
          ? cause.status
          : 0;

      if (status === 401) {
        setError(
          'Session expired. Sign in again.',
        );
      } else if (status === 403) {
        setError(
          'This credential operation is not permitted.',
        );
      } else if (status === 429) {
        setError(
          'Too many requests. Wait before reloading.',
        );
      } else if (dispatched) {
        setError(
          'The credential change could not be confirmed. ' +
          'Reload the credentials before trying again.',
        );
      } else {
        setError(
          'Unable to verify the credential session.',
        );
      }

    } finally {
      // GLOBAL_MUTATION_REVISION
      // A failed or interrupted response does not
      // guarantee that the server rejected the write.
      if (dispatched) {
        credentialEditorCoordinator.invalidateCredentials(
          ownerRef.current,
        );
      }

      busyRef.current = false;

      if (
        !mountedRef.current ||
        revisionRef.current !== revision ||
        getSessionGeneration() !== session.generation ||
        AppState.currentState !== 'active'
      ) {
        releaseEditor();
      }

      if (
        mountedRef.current &&
        revisionRef.current === revision
      ) {
        setBusy(false);
      }
    }
  }

  if (!eligible) return null;

  if (
    staleSnapshot &&
    (
      activeOwner !== ownerRef.current ||
      (!blockedRef.current && !busyRef.current)
    )
  ) {
    return null;
  }

  if (anotherEditorActive) {
    return (
      <View className="mt-3 rounded-lg bg-slate-50 p-3 dark:bg-[#1B1632]">
        <Text className="text-xs text-slate-500 dark:text-[#a29fb0]">
          Another credential editor is active.
          Close it before modifying this account.
        </Text>
      </View>
    );
  }

  if (result || blocked) {
    return (
      <View className="mt-3 rounded-lg border border-slate-200 p-3 dark:border-[#322D46]">

        {result ? (
          <Text className="text-xs font-semibold text-green-700 dark:text-green-400">
            {result}
          </Text>
        ) : null}

        {error ? (
          <Text className="text-xs text-red-600 dark:text-red-400">
            {error}
          </Text>
        ) : null}

        {temporaryPasswordExpired ? (
          <Text className="mt-3 text-xs text-amber-700 dark:text-amber-300">
            Temporary password display has expired.
            The password reset remains successful.
            If the password was not recorded securely,
            reload credentials and perform a new reset.
          </Text>
        ) : null}

        {temporaryPassword &&
          AppState.currentState === 'active' &&
          getSessionGeneration() === session.generation ? (
            <View className="mt-3">
              <Text className="text-xs font-semibold text-[#1b2240] dark:text-[#EFEFF2]">
                Temporary password - shown once
              </Text>

              <Text
                selectable={false}
                className="mt-2 rounded-lg bg-slate-100 p-3 text-base font-bold text-[#1b2240] dark:bg-[#1B1632] dark:text-[#EFEFF2]"
              >
                {temporaryPassword}
              </Text>

              <Text className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                Provide this password securely to the account holder.
                It will be hidden automatically after 60 seconds.
                It cannot be retrieved after closing.
              </Text>
            </View>
          ) : null}

        <View className="mt-3">
          <Button
            label="Close and reload credentials"
            onPress={() => {
              clearPasswords();
              onInvalidate();
              releaseEditor();
            }}
          />
        </View>
      </View>
    );
  }

  if (!mode) {
    return (
      <View className="mt-3 gap-2">
        <Button
          small
          variant="secondary"
          label="Edit Username"
          onPress={() => openEditor('username')}
        />

        <Button
          small
          label="Reset Password"
          onPress={() => openEditor('password')}
        />
      </View>
    );
  }

  return (
    <View className="mt-3 rounded-xl border border-slate-200 p-3 dark:border-[#322D46]">

      <Text className="text-sm font-bold text-[#1b2240] dark:text-[#EFEFF2]">
        {mode === 'username'
          ? 'Change Username'
          : 'Reset Password'}
      </Text>

      <Text className="mt-1 text-xs text-slate-500 dark:text-[#a29fb0]">
        Account: {account.username ?? 'Not assigned'}
      </Text>

      {mode === 'username' ? (
        <View className="mt-3">
          <Text className="text-xs font-semibold text-slate-600 dark:text-[#B9B7C0]">
            New username
          </Text>

          <TextInput
            className={inputStyle}
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={50}
            editable={!busy}
            placeholder="Enter username"
            placeholderTextColor="#94a3b8"
          />
        </View>
      ) : (
        <View className="mt-3 gap-2">

          <Button
            small
            variant="secondary"
            label={
              resetMode === 'manual'
                ? 'Selected: Manual password'
                : 'Set password manually'
            }
            onPress={() => {
              if (busyRef.current) return;
              clearPasswords();
              setResetConfirmed(false);
              setResetMode('manual');
            }}
          />

          <Button
            small
            variant="secondary"
            label={
              resetMode === 'generate'
                ? 'Selected: Generate password'
                : 'Generate temporary password'
            }
            onPress={() => {
              if (busyRef.current) return;
              clearPasswords();
              setResetConfirmed(false);
              setResetMode('generate');
            }}
          />

          {resetMode === 'manual' ? (
            <View>
              <TextInput
                className={inputStyle}
                value={password}
                onChangeText={value => {
                  setPassword(value);
                  setResetConfirmed(false);
                }}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                importantForAutofill="no"
                textContentType="none"
                maxLength={128}
                editable={!busy}
                placeholder="New password"
                placeholderTextColor="#94a3b8"
              />

              <TextInput
                className={inputStyle}
                value={confirmation}
                onChangeText={value => {
                  setConfirmation(value);
                  setResetConfirmed(false);
                }}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={128}
                autoComplete="off"
                importantForAutofill="no"
                textContentType="none"
                editable={!busy}
                placeholder="Confirm password"
                placeholderTextColor="#94a3b8"
              />

              <View className="mt-2">
                <Button
                  small
                  variant="secondary"
                  label={
                    showPassword
                      ? 'Hide passwords'
                      : 'Show passwords'
                  }
                  onPress={() => {
                    if (!busyRef.current) {
                      setShowPassword(value => !value);
                    }
                  }}
                />
              </View>
            </View>
          ) : (
            <Text className="text-xs text-slate-500 dark:text-[#a29fb0]">
              The server will generate a secure temporary password.
            </Text>
          )}

          <View className="rounded-lg bg-amber-50 p-3 dark:bg-[#302719]">
            <Text className="text-xs text-amber-800 dark:text-amber-300">
              Previous login sessions will be invalidated.
              The user must change their password on the next login.
            </Text>

            <View className="mt-2">
              <Button
                small
                variant="secondary"
                label={
                  resetConfirmed
                    ? 'Reset confirmed - undo'
                    : 'I confirm this password reset'
                }
                onPress={() => {
                  if (!busyRef.current) {
                    setResetConfirmed(value => !value);
                  }
                }}
              />
            </View>
          </View>
        </View>
      )}

      {parent && shared && impact ? (
        <View className="mt-3 rounded-lg bg-amber-50 p-3 dark:bg-[#302719]">

          <Text className="text-xs font-bold text-amber-800 dark:text-amber-300">
            Shared parent account
          </Text>

          <Text className="mt-1 text-xs text-amber-800 dark:text-amber-300">
            This change affects the following linked children:
          </Text>

          {impact.affectedChildren.map(child => (
            <Text
              key={child.studentId}
              className="mt-2 text-xs text-[#1b2240] dark:text-[#EFEFF2]"
            >
              {child.fullName ?? 'Student'} -
              {' '}{child.admissionNo}
              {' '}({child.status})
            </Text>
          ))}

          <View className="mt-3">
            <Button
              small
              variant="secondary"
              label={
                sharedConfirmed
                  ? 'All children confirmed - undo'
                  : 'Confirm all affected children'
              }
              onPress={() => {
                if (!busyRef.current) {
                  setSharedConfirmed(value => !value);
                }
              }}
            />
          </View>
        </View>
      ) : null}

      {error ? (
        <Text className="mt-3 text-xs text-red-600 dark:text-red-400">
          {error}
        </Text>
      ) : null}

      <View className="mt-3 gap-2">
        <Button
          label={
            busy
              ? 'Processing...'
              : mode === 'username'
                ? 'Save Username'
                : 'Confirm Reset Password'
          }
          loading={busy}
          onPress={submit}
        />

        <Button
          variant="secondary"
          label="Cancel"
          onPress={closeEditor}
        />
      </View>
    </View>
  );
}

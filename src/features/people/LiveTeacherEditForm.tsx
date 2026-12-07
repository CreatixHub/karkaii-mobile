import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';

import {
  teacherProfileApi,
  TeacherProfileReloadRequiredError,
  type EditableTeacherProfile,
  type TeacherProfileChanges,
} from '@/services/api/teacherProfileApi';

import {
  captureTeacherProfileSession,
  assertTeacherProfileSession,
  type TeacherProfileSession,
} from '@/services/api/teacherProfileSession';

import {
  ApiError,
  getSessionGeneration,
} from '@/services/api/authApi';

const fields = [
  ['firstName', 'First name *'],
  ['lastName', 'Last name'],
  ['dob', 'Date of birth (YYYY-MM-DD)'],
  ['gender', 'Gender'],
  ['bloodGroup', 'Blood group'],
  ['maritalStatus', 'Marital status'],
  ['fatherName', "Father's name"],
  ['email', 'Email address'],
  ['emergencyContactName', 'Emergency contact name'],
  ['emergencyContactPhone', 'Emergency contact phone'],
] as const;

type FieldKey = typeof fields[number][0];
type Values = Record<FieldKey, string>;

function profileValues(
  profile: EditableTeacherProfile,
): Values {
  return Object.fromEntries(
    fields.map(([key]) => [
      key,
      String(profile[key] ?? ''),
    ]),
  ) as Values;
}

function buildChanges(
  original: EditableTeacherProfile,
  values: Values,
): TeacherProfileChanges {
  const previous = profileValues(original);
  const changes: TeacherProfileChanges = {};

  for (const [key] of fields) {
    const value = values[key].trim();

    if (value === previous[key].trim()) {
      continue;
    }

    if (key === 'firstName') {
      changes.firstName = value;
    } else {
      changes[key] = value || null;
    }
  }

  return changes;
}

export function LiveTeacherEditForm({
  teacherId,
  onCancel,
  onSaved,
}: {
  teacherId: string;
  onCancel: () => void;
  onSaved: () => void;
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

  const allowed =
    !!user &&
    isAuthenticated &&
    (role === 'admin' || String(role) === 'owner') &&
    passwordPolicyKnown &&
    !mustChangePassword &&
    !isForegroundVerificationRequired &&
    !sessionRecoveryError &&
    !sessionCleanupRequired;

  const [profile, setProfile] =
    useState<EditableTeacherProfile | null>(null);

  const [values, setValues] =
    useState<Values | null>(null);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reloadRequired, setReloadRequired] =
    useState(false);

  const sessionRef =
    useRef<TeacherProfileSession | null>(null);

  const revisionRef = useRef(0);
  const mountedRef = useRef(false);
  const focusedRef = useRef(false);
  const busyRef = useRef(false);

  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;

  const identity = JSON.stringify([
    teacherId,
    user?.id,
    user?.school,
    role,
  ]);

  const identityRef = useRef(identity);
  identityRef.current = identity;

  const loadedIdentityRef = useRef('');

  const clear = useCallback(() => {
    revisionRef.current += 1;
    sessionRef.current = null;
    loadedIdentityRef.current = '';

    if (mountedRef.current) {
      setProfile(null);
      setValues(null);
      setLoading(false);
      setError('');
      setReloadRequired(true);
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

  useEffect(() => {
    clear();
  }, [identity, allowed, clear]);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;

      return () => {
        focusedRef.current = false;
        clear();
      };
    }, [clear]),
  );

  const isCurrent = (
    revision: number,
    expectedIdentity: string,
  ) =>
    mountedRef.current &&
    focusedRef.current &&
    allowedRef.current &&
    AppState.currentState === 'active' &&
    revisionRef.current === revision &&
    identityRef.current === expectedIdentity;

  const load = async () => {
    if (
      busyRef.current ||
      !allowedRef.current ||
      !focusedRef.current ||
      AppState.currentState !== 'active'
    ) {
      return;
    }

    clear();

    const revision = revisionRef.current;
    const expectedIdentity = identityRef.current;

    busyRef.current = true;
    setLoading(true);

    try {
      const session =
        await captureTeacherProfileSession();

      const result =
        await teacherProfileApi.fetchProfile(
          teacherId,
          session,
        );

      if (
        !isCurrent(revision, expectedIdentity) ||
        getSessionGeneration() !== session.generation
      ) {
        return;
      }

      sessionRef.current = session;
      loadedIdentityRef.current = expectedIdentity;

      setProfile(result);
      setValues(profileValues(result));
      setReloadRequired(false);

    } catch {
      if (isCurrent(revision, expectedIdentity)) {
        setError(
          'Unable to verify the teacher profile. ' +
          'Check your connection and reload.',
        );
      }
    } finally {
      busyRef.current = false;

      if (mountedRef.current) {
        setLoading(false);
      }
    }
  };

  const save = async () => {
    const session = sessionRef.current;

    if (
      busyRef.current ||
      !profile ||
      !values ||
      !session ||
      reloadRequired ||
      loadedIdentityRef.current !== identity ||
      !allowedRef.current ||
      !focusedRef.current
    ) {
      return;
    }

    if (!values.firstName.trim()) {
      setError('First name is required.');
      return;
    }

    if (
      values.email.trim() &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
        values.email.trim(),
      )
    ) {
      setError('Enter a valid email address.');
      return;
    }

    if (
      values.dob.trim() &&
      !/^\d{4}-\d{2}-\d{2}$/.test(
        values.dob.trim(),
      )
    ) {
      setError('Use YYYY-MM-DD for date of birth.');
      return;
    }

    const changes = buildChanges(profile, values);

    if (!Object.keys(changes).length) {
      setError('No changes to save.');
      return;
    }

    const revision = revisionRef.current;
    const expectedIdentity = identityRef.current;

    busyRef.current = true;
    setSaving(true);
    setError('');

    try {
      await assertTeacherProfileSession(session);

      if (!isCurrent(revision, expectedIdentity)) {
        return;
      }

      await teacherProfileApi.updateProfile(
        teacherId,
        profile.updatedAt,
        changes,
        session,
      );

      if (!isCurrent(revision, expectedIdentity)) {
        return;
      }

      clear();
      onSaved();

    } catch (e) {
      if (!isCurrent(revision, expectedIdentity)) {
        return;
      }

      if (
        e instanceof TeacherProfileReloadRequiredError ||
        !(e instanceof ApiError) ||
        e.status === 401 ||
        e.status === 403 ||
        e.status === 404 ||
        e.status === 409
      ) {
        clear();

        setError(
          'The profile or session must be verified again. ' +
          'Reload before attempting another update.',
        );
      } else {
        setError(e.message);
      }
    } finally {
      busyRef.current = false;

      if (mountedRef.current) {
        setSaving(false);
      }
    }
  };

  const session = sessionRef.current;

  const visible =
    allowed &&
    !!profile &&
    !!values &&
    !!session &&
    !reloadRequired &&
    loadedIdentityRef.current === identity &&
    getSessionGeneration() === session.generation &&
    AppState.currentState === 'active';

  if (!allowed) {
    return (
      <View className="p-5">
        <Text className="font-bold text-red-600">
          Teacher editing is unavailable for this session.
        </Text>
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-[#f4f6fb] dark:bg-[#0F0C1C]"
      keyboardShouldPersistTaps="handled"
    >
      <View className="m-4 rounded-2xl bg-white p-5 dark:bg-[#211D30]">
        <Text className="text-xl font-bold text-slate-900 dark:text-white">
          Edit Teacher
        </Text>

        {visible && profile && values ? (
          <>
            <Text className="mt-2 text-slate-500">
              Employee ID: {profile.employeeNo}
            </Text>

            {fields.map(([key, label]) => (
              <View key={key} className="mt-4">
                <Text className="mb-2 font-semibold text-slate-700 dark:text-white">
                  {label}
                </Text>

                <TextInput
                  value={values[key]}
                  editable={!saving && !loading}
                  onChangeText={value =>
                    setValues(previous =>
                      previous
                        ? { ...previous, [key]: value }
                        : previous,
                    )
                  }
                  autoCapitalize={
                    key === 'email' ? 'none' : 'sentences'
                  }
                  keyboardType={
                    key === 'email'
                      ? 'email-address'
                      : key === 'emergencyContactPhone'
                        ? 'phone-pad'
                        : 'default'
                  }
                  className="rounded-xl border border-slate-300 px-3 py-3 text-slate-900 dark:text-white"
                />
              </View>
            ))}

            <Pressable
              disabled={saving || loading}
              onPress={save}
              className="mt-5 rounded-xl bg-blue-600 p-4"
            >
              {saving ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text className="text-center font-bold text-white">
                  Save changes
                </Text>
              )}
            </Pressable>
          </>
        ) : (
          <Pressable
            disabled={loading || saving}
            onPress={load}
            className="mt-4 rounded-xl bg-blue-600 p-4"
          >
            {loading || saving ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text className="text-center font-bold text-white">
                Load verified teacher profile
              </Text>
            )}
          </Pressable>
        )}

        {error ? (
          <Text className="mt-4 rounded-xl bg-red-50 p-3 text-red-700">
            {error}
          </Text>
        ) : null}

        <Pressable
          disabled={saving}
          onPress={onCancel}
          className="mt-3 rounded-xl border border-slate-300 p-4"
        >
          <Text className="text-center font-semibold text-slate-700 dark:text-white">
            Cancel
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
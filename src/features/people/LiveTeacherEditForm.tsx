import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useFocusEffect } from 'expo-router';
import { TeacherEditPhotoField } from './TeacherEditPhotoField';
import type { SelectedTeacherPhoto } from '@/services/api/teacherPhotoApi';
import { teacherPhotoApi } from '@/services/api/teacherPhotoApi';
import { TeacherStatusPanel, isRestrictedStatus } from './TeacherStatusPanel';
import type { TeacherStatus } from '@/services/api/staffApi';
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

  // Employment status lives in the same form state and is saved by the single Save changes button.
  const [status, setStatus] = useState<TeacherStatus>('active');
  const [leftOn, setLeftOn] = useState('');
  const [leftReason, setLeftReason] = useState('');

  const [photo, setPhoto] = useState<SelectedTeacherPhoto | null>(null);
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

  // The verification still runs; it just starts by itself instead of waiting for a button press.
  const loadRef = useRef<() => void>(() => {});

  useEffect(() => {
    mountedRef.current = true;

    const subscription = AppState.addEventListener(
      'change',
      state => {
        if (state !== 'active') {
          clear();
        } else if (focusedRef.current) {
          loadRef.current();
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
    if (focusedRef.current) loadRef.current();
  }, [identity, allowed, clear]);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      loadRef.current();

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
      setStatus((result.status as TeacherStatus) ?? 'active');
      setLeftOn('');
      setLeftReason('');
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


  // Layout effects run before the passive effects that call loadRef on mount/focus.
  useLayoutEffect(() => {
    loadRef.current = () => {
      void load();
    };
  });

  const save = async (confirmed = false) => {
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
    const savedStatus = profile.status ?? 'active';

    if (status !== savedStatus) {
      if (status === 'left' && !/^\d{4}-\d{2}-\d{2}$/.test(leftOn.trim())) {
        setError('Enter the last working date as YYYY-MM-DD.');
        return;
      }

      changes.status = status;

      if (status === 'left') {
        changes.leftOn = leftOn.trim();
        changes.leftReason = leftReason.trim() || null;
      }

      if (isRestrictedStatus(status) && !confirmed) {
        Alert.alert(
          'Confirm Status Change',
          `Change employment status to ${status.replace(/_/g, ' ')}? ` +
            'School access and attendance marking will be restricted.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Confirm', style: 'destructive', onPress: () => void save(true) },
          ],
        );
        return;
      }
    }

    if (!Object.keys(changes).length && !photo) {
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

      if (Object.keys(changes).length) {
        await teacherProfileApi.updateProfile(
          teacherId,
          profile.updatedAt,
          changes,
          session,
        );

        if (!isCurrent(revision, expectedIdentity)) {
          return;
        }
      }

      // The photo goes to POST /api/staff/:id/photo, which stores it in shared storage and links it in one step.
      if (photo) {
        try {
          await teacherPhotoApi.uploadForTeacher(teacherId, photo, session);
        } catch (photoError) {
          const reason = photoError instanceof Error ? photoError.message : 'Photo upload failed.';
          throw new ApiError(
            Object.keys(changes).length ? `Teacher details were saved, but the photo was not: ${reason}` : reason,
            photoError instanceof ApiError && photoError.status !== 401 && photoError.status !== 404 && photoError.status !== 409
              ? photoError.status
              : 400,
          );
        }

        if (!isCurrent(revision, expectedIdentity)) {
          return;
        }

        setPhoto(null);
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

            <TeacherEditPhotoField
              key={`photo-${profile.id}`}
              photo={photo}
              existingFileId={profile.photoFileId}
              name={[profile.firstName, profile.lastName].filter(Boolean).join(' ')}
              disabled={saving || loading}
              onChange={setPhoto}
            />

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

            <TeacherStatusPanel
              key={`status-${profile.id}`}
              savedStatus={profile.status ?? 'active'}
              selected={status}
              onSelect={setStatus}
              leftOn={leftOn}
              onLeftOn={setLeftOn}
              leftReason={leftReason}
              onLeftReason={setLeftReason}
              disabled={saving || loading}
            />

            <Pressable
              disabled={saving || loading}
              onPress={() => void save()}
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
        ) : loading ? (
          <View className="mt-6 items-center">
            <ActivityIndicator color="#2563eb" />
            <Text className="mt-2 text-xs text-slate-500">
              Loading teacher details...
            </Text>
          </View>
        ) : (
          <Pressable
            onPress={load}
            className="mt-4 rounded-xl bg-blue-600 p-4"
          >
            <Text className="text-center font-bold text-white">
              Reload teacher details
            </Text>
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
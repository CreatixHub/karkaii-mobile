import React, {
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  Pressable,
  Text,
  View,
} from 'react-native';

import { Feather } from '@expo/vector-icons';
import { useAuth } from '@/hooks/useAuth';

import {
  teacherPhotoApi,
  type SelectedTeacherPhoto,
  type TeacherPhotoResult,
} from '@/services/api/teacherPhotoApi';

import {
  captureTeacherProfileSession,
  assertTeacherProfileSession,
} from '@/services/api/teacherProfileSession';

import {
  teacherProfileApi,
  type EditableTeacherProfile,
} from '@/services/api/teacherProfileApi';

import {
  getSessionGeneration,
} from '@/services/api/authApi';

import { TeacherAvatar } from './TeacherAvatar';

export function TeacherPhotoField({
  teacherId,
  name,
  photoFileId,
  onSaved,
  onCancel,
}: {
  teacherId: string;
  name: string;
  photoFileId?: string | number | null;
  onSaved: (result: TeacherPhotoResult) => void;
  onCancel: () => void;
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

  const [photo, setPhoto] =
    useState<SelectedTeacherPhoto | null>(null);

  const [profile, setProfile] =
    useState<EditableTeacherProfile | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadRequired, setReloadRequired] =
    useState(false);

  const mounted = useRef(false);
  const busyRef = useRef(false);

  const identity = JSON.stringify([
    teacherId,
    user?.id,
    user?.school,
    role,
    getSessionGeneration(),
  ]);

  const identityRef = useRef(identity);
  identityRef.current = identity;

  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;

  const generation = getSessionGeneration();

  const current = (expected: string) =>
    mounted.current &&
    identityRef.current === expected &&
    allowedRef.current &&
    AppState.currentState === 'active' &&
    getSessionGeneration() === generation;

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    setPhoto(null);
    setProfile(null);
    setError('');
    setReloadRequired(false);
  }, [identity]);

  const run = async (
    action: (expected: string) => Promise<void>,
  ) => {
    if (
      busyRef.current ||
      !allowedRef.current ||
      AppState.currentState !== 'active'
    ) {
      return;
    }

    const expected = identityRef.current;

    busyRef.current = true;
    setBusy(true);
    setError('');

    try {
      await action(expected);
    } catch (e) {
      if (current(expected)) {
        setError(
          e instanceof Error
            ? e.message
            : 'Unable to complete photo operation.',
        );
      }
    } finally {
      busyRef.current = false;

      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  // Verifies the teacher in the background so the Gallery / Camera choice can be shown without an extra step.
  const loadProfile = () =>
    run(async expected => {
      const session =
        await captureTeacherProfileSession();

      const result =
        await teacherProfileApi.fetchProfile(
          teacherId,
          session,
        );

      if (!current(expected)) return;

      if (result.status !== 'active') {
        throw new Error('Teacher is no longer active.');
      }

      setProfile(result);
      setPhoto(null);
      setReloadRequired(false);
      // The user now chooses Gallery or Camera explicitly; nothing opens automatically.
    });

  const pick = (source: 'gallery' | 'camera') =>
    run(expected => selectPhoto(expected, source, profile));

  const selectPhoto = async (
    expected: string,
    source: 'gallery' | 'camera',
    loaded: EditableTeacherProfile | null,
  ) => {
    {
      if (!loaded || reloadRequired && loaded === profile) return;

      const session =
        await captureTeacherProfileSession();

      if (!current(expected)) return;

      const selected =
        source === 'gallery'
          ? await teacherPhotoApi.pickGallery()
          : await teacherPhotoApi.captureCamera();

      // Wait for normal foreground authentication verification.
      const deadline = Date.now() + 30000;

      while (
        mounted.current &&
        identityRef.current === expected &&
        getSessionGeneration() === session.generation &&
        !current(expected) &&
        Date.now() < deadline
      ) {
        await new Promise<void>(resolve =>
          setTimeout(resolve, 200),
        );
      }

      if (!current(expected) || !selected) return;

      // Capture a fresh session after returning from the picker.
      const verified = await captureTeacherProfileSession();

      if (
        verified.userId !== session.userId ||
        verified.organizationId !== session.organizationId ||
        verified.generation !== session.generation
      ) {
        throw new Error(
          'Your school session changed. Reopen the teacher record.',
        );
      }

      await assertTeacherProfileSession(verified);

      if (!current(expected)) return;

      setPhoto(selected);
    }
  };

  const save = () =>
    run(async expected => {
      if (!profile || !photo || reloadRequired) {
        return;
      }

      const selected = photo;
      const revision = profile.updatedAt;

      try {
        const session =
          await captureTeacherProfileSession();

        if (!current(expected)) return;

        const result = await teacherPhotoApi.save(
          teacherId,
          revision,
          selected,
          session,
        );

        if (!current(expected)) return;

        setPhoto(null);
        setProfile(null);

        onSaved(result);

      } catch (e) {
        if (current(expected)) {
          setReloadRequired(true);
          setPhoto(null);
          setProfile(null);
        }

        throw e;
      }
    });

  const remove = () => {
    if (
      !profile ||
      !profile.photoFileId ||
      busyRef.current ||
      reloadRequired ||
      !allowedRef.current
    ) {
      return;
    }

    const expectedIdentity = identityRef.current;
    const revision = profile.updatedAt;

    Alert.alert(
      'Remove teacher photo?',
      `Remove the current profile photo of ${name}?`,
      [
        {
          text: 'Cancel',
          style: 'cancel',
        },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            if (!current(expectedIdentity)) return;

            void run(async expected => {
              try {
                const session =
                  await captureTeacherProfileSession();

                if (!current(expected)) return;

                const result =
                  await teacherPhotoApi.remove(
                    teacherId,
                    revision,
                    session,
                  );

                if (!current(expected)) return;

                setPhoto(null);
                setProfile(null);

                onSaved(result);

              } catch (e) {
                if (current(expected)) {
                  setReloadRequired(true);
                  setPhoto(null);
                  setProfile(null);
                }

                throw e;
              }
            });
          },
        },
      ],
    );
  };

  // Verify once per teacher when the screen opens (no extra button press).
  const autoStarted = useRef('');

  useEffect(() => {
    if (!allowed || autoStarted.current === teacherId) return;
    autoStarted.current = teacherId;
    void loadProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, teacherId]);

  if (!allowed) {
    return (
      <Text className="p-4 text-red-600">
        Teacher photo management is unavailable
        for this session.
      </Text>
    );
  }

  const savedPhotoId = profile
    ? profile.photoFileId
    : photoFileId;

  return (
    <View className="mt-3 rounded-2xl bg-white p-4 dark:bg-[#211D30]">

      <Text className="text-lg font-bold text-slate-900 dark:text-white">
        Teacher Photo
      </Text>

      <Text className="mt-1 text-sm text-slate-500">
        {name}
      </Text>

      <View className="my-4 items-center">

        {photo ? (
          <Image
            source={{ uri: photo.uri }}
            style={{
              width: 112,
              height: 112,
              borderRadius: 56,
            }}
            resizeMode="cover"
          />
        ) : (
          <TeacherAvatar
            name={name}
            photoFileId={savedPhotoId}
            size={112}
          />
        )}

        <Text className="mt-2 text-xs text-slate-500">
          {photo
            ? photo.size > 0
              ? `Selected photo - ${(photo.size / 1024).toFixed(0)} KB`
              : 'Selected photo'
            : 'Current profile photo'}
        </Text>

      </View>

      {!profile || reloadRequired ? (
        busy ? null : (
          <Pressable
            onPress={loadProfile}
            className="rounded-xl bg-blue-600 p-3"
          >
            <Text className="text-center font-bold text-white">
              Reload and choose photo
            </Text>
          </Pressable>
        )
      ) : (
        <>
          <View className="flex-row gap-3">

            <Pressable
              disabled={busy}
              onPress={() => pick('gallery')}
              className="flex-1 flex-row items-center justify-center rounded-xl border border-blue-500 p-3"
            >
              <Feather
                name="image"
                size={18}
                color="#3D5EE1"
              />
              <Text className="ml-2 font-semibold text-blue-600">
                Gallery
              </Text>
            </Pressable>

            <Pressable
              disabled={busy}
              onPress={() => pick('camera')}
              className="flex-1 flex-row items-center justify-center rounded-xl border border-blue-500 p-3"
            >
              <Feather
                name="camera"
                size={18}
                color="#3D5EE1"
              />
              <Text className="ml-2 font-semibold text-blue-600">
                Camera
              </Text>
            </Pressable>

          </View>

          <Text className="mt-3 text-center text-xs text-slate-500">
            JPG, PNG or WebP - Maximum 5 MB
          </Text>

          {photo ? (
            <>
              <Pressable
                disabled={busy}
                onPress={save}
                className="mt-4 rounded-xl bg-blue-600 p-4"
              >
                <Text className="text-center font-bold text-white">
                  Save Photo
                </Text>
              </Pressable>

              <Pressable
                disabled={busy}
                onPress={() => setPhoto(null)}
                className="mt-2 p-2"
              >
                <Text className="text-center text-slate-500">
                  Discard selected image
                </Text>
              </Pressable>
            </>
          ) : null}

          {profile.photoFileId ? (
            <Pressable
              disabled={busy}
              onPress={remove}
              className="mt-3 rounded-xl border border-red-300 p-3"
            >
              <Text className="text-center font-semibold text-red-600">
                Remove Photo
              </Text>
            </Pressable>
          ) : null}
        </>
      )}

      {busy ? (
        <View className="mt-4 items-center">
          <ActivityIndicator color="#3D5EE1" />
          <Text className="mt-2 text-xs text-slate-500">
            Please wait...
          </Text>
        </View>
      ) : null}

      {error ? (
        <Text className="mt-3 rounded-xl bg-red-50 p-3 text-red-700">
          {error}
        </Text>
      ) : null}

      <Pressable
        disabled={busy}
        onPress={onCancel}
        className="mt-3 rounded-xl border border-slate-300 p-3"
      >
        <Text className="text-center font-semibold text-slate-600 dark:text-white">
          Cancel
        </Text>
      </Pressable>

    </View>
  );
}
import React, { useEffect, useState } from 'react';

import {
  ActivityIndicator,
  AppState,
  Image,
  Text,
  View,
} from 'react-native';

import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { API_URL } from '@/config/env';

import {
  captureTeacherProfileSession,
  assertTeacherProfileSession,
} from '@/services/api/teacherProfileSession';

import {
  getSessionGeneration,
} from '@/services/api/authApi';

const MAX_BYTES = 5 * 1024 * 1024;

const MAX_CONCURRENT_PHOTOS = 2;

// Per signed-in user/school/session: loaded photos and photos the server genuinely does not have (404).
// Remembering both stops the same file being requested again every time a card scrolls or a screen refocuses.
const photoCache = new Map<string, string | null>();

function remember(key: string, value: string | null) {
  if (photoCache.size >= 60) {
    const oldest = photoCache.keys().next().value;
    if (oldest !== undefined) photoCache.delete(oldest);
  }
  photoCache.set(key, value);
}

class PhotoMissingError extends Error {}

let activePhotoLoads = 0;

const photoQueue: Array<() => void> = [];

function acquirePhotoSlot(
  signal: AbortSignal,
): Promise<() => void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Photo loading cancelled.'));
      return;
    }

    const cancel = () => {
      const index = photoQueue.indexOf(start);

      if (index >= 0) {
        photoQueue.splice(index, 1);
      }

      reject(new Error('Photo loading cancelled.'));
    };

    const start = () => {
      signal.removeEventListener('abort', cancel);

      if (signal.aborted) {
        reject(new Error('Photo loading cancelled.'));
        return;
      }

      activePhotoLoads += 1;

      let released = false;

      resolve(() => {
        if (released) return;

        released = true;
        activePhotoLoads -= 1;

        while (
          activePhotoLoads < MAX_CONCURRENT_PHOTOS &&
          photoQueue.length > 0
        ) {
          photoQueue.shift()?.();
        }
      });
    };

    if (activePhotoLoads < MAX_CONCURRENT_PHOTOS) {
      start();
    } else {
      photoQueue.push(start);
      signal.addEventListener('abort', cancel, { once: true });
    }
  });
}

const allowedMimeTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function validId(id: string): boolean {
  return (
    /^[1-9]\d{0,18}$/.test(id) &&
    (id.length < 19 || id <= '9223372036854775807')
  );
}

function initialsOf(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(part => part.charAt(0).toUpperCase())
      .join('') || 'T'
  );
}

function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Invalid photo data.'));
      }
    };

    reader.onerror = () => {
      reject(new Error('Unable to read photo.'));
    };

    reader.onabort = () => {
      reject(new Error('Photo reading cancelled.'));
    };

    reader.readAsDataURL(blob);
  });
}

export function TeacherAvatar({
  name,
  photoFileId,
  size = 64,
}: {
  name: string;
  photoFileId?: string | number | null;
  size?: number;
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

  const id = String(photoFileId ?? '');

  const generation = getSessionGeneration();

  const key = JSON.stringify([
    user?.id,
    user?.school,
    generation,
    id,
  ]);

  const [focused, setFocused] = useState(false);

  const [active, setActive] = useState(
    AppState.currentState === 'active',
  );

  const [result, setResult] = useState<{
    key: string;
    uri: string | null;
  } | null>(null);

  const [loading, setLoading] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);

      return () => {
        setFocused(false);
        setResult(null);
      };
    }, []),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener(
      'change',
      state => {
        setActive(state === 'active');

        if (state !== 'active') {
          setResult(null);
        }
      },
    );

    return () => subscription.remove();
  }, []);

  useEffect(() => {
    setResult(null);
    setLoading(false);

    if (__DEV__) {
      console.log('[TEACHER PHOTO STATE]', {
        hasPhoto: validId(id),
        allowed,
        focused,
        active,
      });
    }

    if (
      !allowed ||
      !focused ||
      !active ||
      !validId(id)
    ) {
      return;
    }

    if (photoCache.has(key)) {
      setResult({ key, uri: photoCache.get(key) ?? null });
      return;
    }

    if (__DEV__) {
      console.log('[TEACHER PHOTO] Loading saved image');
    }

    let alive = true;

    const controller = new AbortController();

    const timer = setTimeout(
      () => controller.abort(),
      20000,
    );

    const load = async () => {
      setLoading(true);

      let releaseSlot: (() => void) | undefined;

      try {
        releaseSlot = await acquirePhotoSlot(
          controller.signal,
        );

        if (!alive || controller.signal.aborted) {
          return;
        }

        const session =
          await captureTeacherProfileSession();

        if (
          !alive ||
          controller.signal.aborted ||
          session.generation !== generation
        ) {
          return;
        }

        await assertTeacherProfileSession(session);

        const response = await fetch(
          `${API_URL.replace(/\/$/, '')}/api/files/${id}/content`,
          {
            method: 'GET',
            signal: controller.signal,
            headers: {
              Authorization: `Bearer ${session.accessToken}`,
              'X-Client': 'mobile',
              'Cache-Control': 'no-store',
            },
          },
        );

        if (response.status === 404) {
          throw new PhotoMissingError(
            `Photo file ${id} is not stored on the server (HTTP 404)`,
          );
        }

        if (!response.ok) {
          throw new Error(`Photo unavailable: HTTP ${response.status}`);
        }

        const mime = (
          response.headers.get('content-type') ?? ''
        )
          .split(';')[0]
          .trim()
          .toLowerCase();

        if (!allowedMimeTypes.has(mime)) {
          throw new Error('Invalid image format.');
        }

        const contentLength =
          response.headers.get('content-length');

        if (
          contentLength !== null &&
          Number(contentLength) > MAX_BYTES
        ) {
          throw new Error('Photo exceeds size limit.');
        }

        const blob = await response.blob();

        if (
          blob.size <= 0 ||
          blob.size > MAX_BYTES
        ) {
          throw new Error('Invalid photo size.');
        }

        const uri = await blobToDataUri(blob);

        if (
          !/^data:image\/(?:jpeg|png|webp);base64,/i.test(uri)
        ) {
          throw new Error('Invalid photo encoding.');
        }

        await assertTeacherProfileSession(session);

        if (
          alive &&
          !controller.signal.aborted &&
          AppState.currentState === 'active' &&
          getSessionGeneration() === generation
        ) {
          remember(key, uri);
          setResult({ key, uri });
        }

      } catch (error) {
        if (error instanceof PhotoMissingError) {
          remember(key, null);
        }

        if (__DEV__ && alive) {
          console.warn(
            '[TEACHER PHOTO]',
            error instanceof Error
              ? error.message
              : 'Unknown photo loading error',
          );
        }
        if (alive) {
          setResult({ key, uri: null });
        }
      } finally {
        releaseSlot?.();
        clearTimeout(timer);

        if (alive) {
          setLoading(false);
        }
      }
    };

    void load();

    return () => {
      alive = false;
      controller.abort();
      clearTimeout(timer);
    };

  }, [
    allowed,
    focused,
    active,
    id,
    key,
    generation,
    user,
  ]);

  const uri =
    allowed &&
    focused &&
    active &&
    getSessionGeneration() === generation &&
    result?.key === key
      ? result.uri
      : null;

  const shape = {
    width: size,
    height: size,
    borderRadius: size / 2,
  };

  return (
    <View
      style={shape}
      className="items-center justify-center overflow-hidden bg-blue-100 dark:bg-[#1d2450]"
      accessibilityLabel={`${name} avatar`}
    >
      {uri ? (
        <Image
          source={{ uri }}
          style={shape}
          resizeMode="cover"
          onError={() =>
            setResult(previous =>
              previous?.key === key
                ? { key, uri: null }
                : previous,
            )
          }
        />
      ) : loading && allowed && focused && active ? (
        <ActivityIndicator
          size="small"
          color="#3D5EE1"
        />
      ) : (
        <Text
          style={{ fontSize: size * 0.36 }}
          className="font-extrabold text-blue-700 dark:text-blue-300"
        >
          {initialsOf(name)}
        </Text>
      )}
    </View>
  );
}
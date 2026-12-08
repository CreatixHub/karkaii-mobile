import React, { useState } from 'react';
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';

import {
  teacherPhotoApi,
  type SelectedTeacherPhoto,
} from '@/services/api/teacherPhotoApi';

/** Add Teacher: preview, pick from Gallery, capture with Camera, replace or remove before saving. */
export function TeacherPhotoPicker({
  photo,
  onChange,
  disabled = false,
}: {
  photo: SelectedTeacherPhoto | null;
  onChange: (photo: SelectedTeacherPhoto | null) => void;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const pick = async (source: 'gallery' | 'camera') => {
    if (busy || disabled) return;

    setBusy(true);
    setError('');

    try {
      const selected =
        source === 'gallery'
          ? await teacherPhotoApi.pickGallery()
          : await teacherPhotoApi.captureCamera();

      // Cancelling keeps whatever was selected before.
      if (selected) onChange(selected);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Unable to select the photo.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="mb-4 items-center">
      <Text className="mb-2 self-start text-xs font-semibold text-slate-700 dark:text-white">
        Profile Photo
      </Text>

      <View
        className="h-28 w-28 items-center justify-center overflow-hidden rounded-full bg-blue-100 dark:bg-[#1d2450]"
      >
        {photo ? (
          <Image
            source={{ uri: photo.uri }}
            style={{ width: 112, height: 112 }}
            resizeMode="cover"
          />
        ) : (
          <Feather name="user" size={44} color="#3D5EE1" />
        )}
      </View>

      <Text className="mt-2 text-xs text-slate-500">
        {photo
          ? photo.size > 0
            ? `Selected photo - ${(photo.size / 1024).toFixed(0)} KB`
            : 'Selected photo'
          : 'Optional - JPG, PNG or WebP, up to 5 MB'}
      </Text>

      <View className="mt-3 w-full flex-row gap-3">
        <Pressable
          disabled={busy || disabled}
          onPress={() => void pick('gallery')}
          className="flex-1 flex-row items-center justify-center rounded-xl border border-blue-500 p-3"
        >
          <Feather name="image" size={18} color="#3D5EE1" />
          <Text className="ml-2 font-semibold text-blue-600">Gallery</Text>
        </Pressable>

        <Pressable
          disabled={busy || disabled}
          onPress={() => void pick('camera')}
          className="flex-1 flex-row items-center justify-center rounded-xl border border-blue-500 p-3"
        >
          <Feather name="camera" size={18} color="#3D5EE1" />
          <Text className="ml-2 font-semibold text-blue-600">Camera</Text>
        </Pressable>
      </View>

      {photo ? (
        <Pressable
          disabled={busy || disabled}
          onPress={() => onChange(null)}
          className="mt-2 p-2"
        >
          <Text className="text-center text-red-600">Remove photo</Text>
        </Pressable>
      ) : null}

      {busy ? <ActivityIndicator className="mt-2" color="#3D5EE1" /> : null}

      {error ? (
        <Text className="mt-2 w-full rounded-xl bg-red-50 p-3 text-red-700">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

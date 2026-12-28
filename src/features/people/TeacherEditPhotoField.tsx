import React, { useState } from 'react';
import { Alert, Image, Pressable, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';

import {
  teacherPhotoApi,
  type SelectedTeacherPhoto,
} from '@/services/api/teacherPhotoApi';
import { TeacherAvatar } from './TeacherAvatar';

const SIZE = 88;

/**
 * Photo box at the top of Edit Teacher, laid out like the student photo upload. Choosing a photo only shows a
 * preview; it is uploaded and linked when "Save changes" is pressed.
 */
export function TeacherEditPhotoField({
  photo,
  existingFileId,
  name,
  disabled,
  onChange,
}: {
  photo: SelectedTeacherPhoto | null;
  existingFileId?: string | number | null;
  name: string;
  disabled?: boolean;
  onChange: (photo: SelectedTeacherPhoto | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const hasExisting = !photo && !!existingFileId;
  const shape = { width: SIZE, height: SIZE, borderRadius: SIZE / 2 };
  const locked = disabled || busy;

  const choose = async (source: 'gallery' | 'camera') => {
    setBusy(true);
    setError('');

    try {
      const selected =
        source === 'gallery'
          ? await teacherPhotoApi.pickGallery()
          : await teacherPhotoApi.captureCamera();

      if (selected) onChange(selected);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to select the photo.');
    } finally {
      setBusy(false);
    }
  };

  const pick = () => {
    if (locked) return;

    Alert.alert('Teacher photo', 'Choose where the photo comes from.', [
      { text: 'Gallery', onPress: () => void choose('gallery') },
      { text: 'Camera', onPress: () => void choose('camera') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  return (
    <View className="mt-4">
      <Text className="mb-1.5 text-xs font-semibold text-slate-600 dark:text-[#B9B7C0]">
        Teacher Photo
      </Text>

      <View className="flex-row items-center">
        <Pressable
          onPress={pick}
          disabled={locked}
          accessibilityRole="button"
          accessibilityLabel={photo || hasExisting ? 'Change teacher photo' : 'Upload teacher photo'}
          style={[shape, { opacity: locked ? 0.5 : 1 }]}
          className="items-center justify-center overflow-hidden border border-dashed border-slate-300 bg-slate-50 dark:border-[#3d3756] dark:bg-[#131022]"
        >
          {photo ? (
            <Image source={{ uri: photo.uri }} style={shape} resizeMode="cover" />
          ) : hasExisting ? (
            <TeacherAvatar name={name || 'Teacher'} photoFileId={existingFileId} size={SIZE} />
          ) : (
            <Feather name="camera" size={26} color="#94a3b8" />
          )}
        </Pressable>

        <View className="ml-4 flex-1">
          <Pressable
            onPress={pick}
            disabled={locked}
            className="mb-2 flex-row items-center self-start rounded-lg bg-[#3D5EE1] px-3.5 py-2 active:opacity-80"
            style={{ opacity: locked ? 0.5 : 1 }}
          >
            <Feather name="upload" size={14} color="#fff" />
            <Text className="ml-2 text-xs font-bold text-white">
              {photo || hasExisting ? 'Change Photo' : 'Upload Photo'}
            </Text>
          </Pressable>

          {photo ? (
            <Pressable
              onPress={() => onChange(null)}
              disabled={locked}
              hitSlop={8}
              className="mb-1 self-start"
            >
              <Text className="text-xs font-bold text-red-600 dark:text-red-300">Remove</Text>
            </Pressable>
          ) : null}

          <Text className="text-[11px] text-slate-500 dark:text-[#a29fb0]">
            {photo
              ? photo.size > 0
                ? `Selected photo · ${(photo.size / 1024).toFixed(0)} KB · saved with Save changes`
                : 'Selected photo · saved with Save changes'
              : 'JPG, PNG or WebP · up to 5 MB'}
          </Text>
        </View>
      </View>

      {error ? (
        <Text className="mt-1 text-xs text-red-600 dark:text-red-300">{error}</Text>
      ) : null}
    </View>
  );
}

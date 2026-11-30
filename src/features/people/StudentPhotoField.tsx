import React from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import type { SelectedStudentPhoto } from '@/services/api/studentPhotoUploadApi';
import { StudentAvatar } from './StudentAvatar';

const SIZE = 88;

/**
 * The student photo upload box at the top of Personal Information (the web form's dashed "photo-plus" box). It is empty by
 * default; choosing a photo shows a preview, and when editing a student who already has one, that photo is shown.
 * The photo is uploaded when the form is saved.
 */
export function StudentPhotoField({
  photo,
  existingFileId,
  name,
  userId,
  disabled,
  error,
  onPick,
  onRemove,
}: {
  photo: SelectedStudentPhoto | null;
  /** The photo already saved on the student being edited (empty when adding). */
  existingFileId: string;
  name: string;
  userId: string;
  disabled?: boolean;
  error?: string;
  onPick: () => void;
  onRemove: () => void;
}) {
  const hasExisting = !photo && !!existingFileId;
  const shape = { width: SIZE, height: SIZE, borderRadius: SIZE / 2 };

  return (
    <View className="mb-4">
      <Text className="mb-1.5 text-xs font-semibold text-slate-600 dark:text-[#B9B7C0]">Student Photo</Text>
      <View className="flex-row items-center">
        <Pressable
          onPress={onPick}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={photo || hasExisting ? 'Change student photo' : 'Upload student photo'}
          style={[shape, { opacity: disabled ? 0.5 : 1 }]}
          className="items-center justify-center overflow-hidden border border-dashed border-slate-300 dark:border-[#3d3756] bg-slate-50 dark:bg-[#131022]"
        >
          {photo ? (
            <Image source={{ uri: photo.uri }} style={shape} resizeMode="cover" />
          ) : hasExisting ? (
            <StudentAvatar name={name || 'Student'} photoFileId={existingFileId} own={false} userId={userId} size={SIZE} />
          ) : (
            <Feather name="camera" size={26} color="#94a3b8" />
          )}
        </Pressable>

        <View className="ml-4 flex-1">
          <Pressable
            onPress={onPick}
            disabled={disabled}
            className="mb-2 flex-row items-center self-start rounded-lg bg-[#3D5EE1] px-3.5 py-2 active:opacity-80"
            style={{ opacity: disabled ? 0.5 : 1 }}
          >
            <Feather name="upload" size={14} color="#fff" />
            <Text className="ml-2 text-xs font-bold text-white">{photo || hasExisting ? 'Change Photo' : 'Upload Photo'}</Text>
          </Pressable>
          {photo ? (
            <Pressable onPress={onRemove} disabled={disabled} hitSlop={8} className="mb-1 self-start">
              <Text className="text-xs font-bold text-red-600 dark:text-red-300">Remove</Text>
            </Pressable>
          ) : null}
          <Text className="text-[11px] text-slate-500 dark:text-[#a29fb0]">
            {photo ? `${photo.name} · ${(photo.size / 1024).toFixed(0)} KB` : 'JPG, PNG or WebP · up to 5 MB'}
          </Text>
        </View>
      </View>
      {error ? <Text className="mt-1 text-xs text-red-600 dark:text-red-300">{error}</Text> : null}
    </View>
  );
}

import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Text, View } from 'react-native';
import { studentPhotoApi } from '@/services/api/studentPhotoApi';

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('') || 'S';

/**
 * The student's profile picture. Shows the uploaded photo from the backend; while it loads, a spinner; and when there
 * is no photo (or it cannot be loaded) the student's initials, so the header never looks broken.
 */
export function StudentAvatar({
  name,
  photoFileId,
  own,
  userId,
  size = 64,
}: {
  name: string;
  photoFileId: string;
  /** True when the signed-in user is this student (uses the "my photo" endpoint). */
  own: boolean;
  userId: string;
  size?: number;
}) {
  const wanted = own || !!photoFileId;
  const key = wanted ? `${userId}|${own ? 'me' : 'file'}|${photoFileId}` : '';

  // What the last finished request produced, remembered with the request it belongs to.
  const [result, setResult] = useState<{ key: string; uri: string | null } | null>(null);
  const [brokenKey, setBrokenKey] = useState('');

  useEffect(() => {
    if (!key) return;
    let alive = true;
    studentPhotoApi
      .load(own, photoFileId, userId)
      .then((uri) => alive && setResult({ key, uri }))
      .catch(() => alive && setResult({ key, uri: null }));
    return () => {
      alive = false;
    };
  }, [key, own, photoFileId, userId]);

  const remembered = key ? studentPhotoApi.peek(own, photoFileId, userId) : null;
  const uri = key && result?.key === key ? result.uri : remembered ?? null;
  const loading = !!key && remembered === undefined && result?.key !== key;
  const showPhoto = !!uri && brokenKey !== key;

  const box = { width: size, height: size, borderRadius: size / 2 };

  return (
    <View
      style={box}
      className="items-center justify-center overflow-hidden bg-[#E9EDFC] dark:bg-[#1d2450]"
      accessibilityLabel={showPhoto ? `${name} photo` : `${name} avatar`}
    >
      {showPhoto ? (
        <Image source={{ uri: uri as string }} style={box} resizeMode="cover" onError={() => setBrokenKey(key)} />
      ) : loading ? (
        <ActivityIndicator size="small" color="#3D5EE1" />
      ) : (
        <Text style={{ fontSize: size * 0.36 }} className="font-extrabold text-[#3D5EE1] dark:text-[#7d95f5]">
          {initialsOf(name)}
        </Text>
      )}
    </View>
  );
}

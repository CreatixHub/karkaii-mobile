import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { classApiError, classesApi, type BackendClassDetail } from '@/services/api/classesApi';

const heading = 'mb-1 text-[11px] font-extrabold uppercase tracking-wide text-[#3D5EE1] dark:text-[#7d95f5]';
const row = 'mb-1.5 rounded-xl border border-slate-100 dark:border-[#262038] bg-white dark:bg-[#131022] px-3 py-2';
const title = 'text-sm font-bold text-[#1b2240] dark:text-[#EFEFF2]';
const sub = 'mt-0.5 text-[11px] text-slate-500 dark:text-[#a29fb0]';

const label = (v?: string | null) => (v ? v.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '');

/** The class's sections and subjects, loaded from GET /api/classes/:id when its detail sheet opens. */
export function LiveClassDetail({ classId }: { classId: string }) {
  const [state, setState] = useState<{ id: string; data?: BackendClassDetail; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    classesApi
      .get(classId)
      .then((data) => alive && setState({ id: `${classId}:${attempt}`, data }))
      .catch((err) => alive && setState({ id: `${classId}:${attempt}`, error: classApiError(err).message }));
    return () => {
      alive = false;
    };
  }, [classId, attempt]);

  const current = state?.id === `${classId}:${attempt}` ? state : null;

  if (!current) {
    return (
      <View className="mb-3 flex-row items-center">
        <ActivityIndicator size="small" color="#3D5EE1" />
        <Text className="ml-2 text-xs text-slate-500 dark:text-[#a29fb0]">Loading sections and subjects…</Text>
      </View>
    );
  }

  if (current.error || !current.data) {
    return (
      <View className="mb-3">
        <Text className="mb-1 text-xs text-red-600 dark:text-red-300">{current.error ?? 'Unable to load class details.'}</Text>
        <Pressable onPress={() => setAttempt((n) => n + 1)} hitSlop={8}>
          <Text className="text-xs font-bold text-[#3D5EE1] dark:text-[#7d95f5]">Retry</Text>
        </Pressable>
      </View>
    );
  }

  const { sections, subjects } = current.data;
  return (
    <View>
      <View className="mb-3">
        <Text className={heading}>Sections</Text>
        {sections.length === 0 ? <Text className="py-2 text-xs text-slate-400 dark:text-[#8b879b]">No sections yet.</Text> : null}
        {sections.map((s) => (
          <View key={String(s.id)} className={row}>
            <Text className={title}>Section {s.name}</Text>
            <Text className={sub}>
              {[`Capacity ${s.capacity}`, label(s.shift), s.medium, label(s.status)].filter(Boolean).join(' · ')}
            </Text>
          </View>
        ))}
      </View>

      <View className="mb-3">
        <Text className={heading}>Subjects</Text>
        {subjects.length === 0 ? <Text className="py-2 text-xs text-slate-400 dark:text-[#8b879b]">No subjects assigned yet.</Text> : null}
        {subjects.map((s) => (
          <View key={String(s.subjectId)} className={row}>
            <Text className={title}>{s.name}</Text>
            <Text className={sub}>
              {[
                s.code,
                s.isElective ? 'Elective' : 'Compulsory',
                s.periodsPerWeek != null ? `${s.periodsPerWeek} periods/week` : '',
                `Marks ${Number(s.examMarks) + Number(s.internalMarks)}`,
              ].filter(Boolean).join(' · ')}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

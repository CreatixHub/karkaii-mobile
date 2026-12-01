import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { classApiError, classesApi } from '@/services/api/classesApi';

const heading = 'mb-1 text-[11px] font-extrabold uppercase tracking-wide text-[#3D5EE1] dark:text-[#7d95f5]';
const row = 'mb-1.5 rounded-xl border border-slate-100 dark:border-[#262038] bg-white dark:bg-[#131022] px-3 py-2';

interface Taught {
  classId: string;
  className: string;
  isElective: boolean;
  periodsPerWeek: number | null;
  marks: number;
}

/** Where a subject is taught: the classes whose subject list (GET /api/classes/:id) includes it. */
export function LiveSubjectDetail({ subjectId }: { subjectId: string }) {
  const [state, setState] = useState<{ key: string; taught?: Taught[]; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${subjectId}:${attempt}`;

  useEffect(() => {
    let alive = true;
    (async () => {
      const classes = await classesApi.list();
      const details = await Promise.all(classes.slice(0, 60).map((c) => classesApi.get(c.id)));
      const taught: Taught[] = [];
      for (const c of details) {
        const s = c.subjects.find((x) => String(x.subjectId) === subjectId);
        if (s) taught.push({ classId: c.id, className: c.name, isElective: s.isElective, periodsPerWeek: s.periodsPerWeek ?? null, marks: Number(s.examMarks) + Number(s.internalMarks) });
      }
      return taught;
    })()
      .then((taught) => alive && setState({ key, taught }))
      .catch((err) => alive && setState({ key, error: classApiError(err).message }));
    return () => {
      alive = false;
    };
  }, [subjectId, key]);

  const current = state?.key === key ? state : null;

  if (!current) {
    return (
      <View className="mb-3 flex-row items-center">
        <ActivityIndicator size="small" color="#3D5EE1" />
        <Text className="ml-2 text-xs text-slate-500 dark:text-[#a29fb0]">Loading classes…</Text>
      </View>
    );
  }

  if (current.error || !current.taught) {
    return (
      <View className="mb-3">
        <Text className="mb-1 text-xs text-red-600 dark:text-red-300">{current.error ?? 'Unable to load the classes for this subject.'}</Text>
        <Pressable onPress={() => setAttempt((n) => n + 1)} hitSlop={8}>
          <Text className="text-xs font-bold text-[#3D5EE1] dark:text-[#7d95f5]">Retry</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View className="mb-3">
      <Text className={heading}>Taught in</Text>
      {current.taught.length === 0 ? <Text className="py-2 text-xs text-slate-400 dark:text-[#8b879b]">Not assigned to any class yet.</Text> : null}
      {current.taught.map((t) => (
        <View key={t.classId} className={row}>
          <Text className="text-sm font-bold text-[#1b2240] dark:text-[#EFEFF2]">{t.className}</Text>
          <Text className="mt-0.5 text-[11px] text-slate-500 dark:text-[#a29fb0]">
            {[t.isElective ? 'Elective' : 'Compulsory', t.periodsPerWeek != null ? `${t.periodsPerWeek} periods/week` : '', `Marks ${t.marks}`].filter(Boolean).join(' · ')}
          </Text>
        </View>
      ))}
    </View>
  );
}

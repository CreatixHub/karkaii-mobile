import React from 'react';
import { StudentAvatar } from '@/features/people/StudentAvatar';
import { useAuth } from '@/hooks/useAuth';

/**
 * The round picture on a record card or detail sheet (a page opts in with `ResourceConfig.avatar`). It shows the uploaded
 * photo from the school server, and the person's initials while it loads or when there is no photo.
 */
export function RecordAvatar({ name, photoFileId, size }: { name: string; photoFileId?: string; size: number }) {
  const { user } = useAuth();
  return <StudentAvatar name={name} photoFileId={photoFileId ?? ''} own={false} userId={String(user?.id ?? '')} size={size} />;
}

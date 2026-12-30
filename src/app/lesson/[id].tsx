import { useLocalSearchParams } from 'expo-router';

import { LessonForm } from '@/components/lesson-form';
import { getLesson } from '@/db/queries';
import { useLastPresent, useQuery } from '@/db/use-query';

export default function EditLessonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: lesson } = useQuery((db) => getLesson(db, Number(id)), [id]);

  const shown = useLastPresent(lesson);

  if (!shown) return null;
  return <LessonForm existing={shown} />;
}

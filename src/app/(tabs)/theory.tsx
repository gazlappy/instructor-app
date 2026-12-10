import { useCallback, useMemo } from 'react';
import { useSQLiteContext } from 'expo-sqlite';

import { TheoryPractice, type NewTheoryAttempt } from '@/components/theory-practice';
import { createTheoryAttempt, listStudents, listTheoryAttempts } from '@/db/queries';
import { useQuery } from '@/db/use-query';

export default function TheoryScreen() {
  const db = useSQLiteContext();
  const { data: students } = useQuery((db) => listStudents(db, { includePassed: false }));
  const { data: attempts, refresh } = useQuery((db) => listTheoryAttempts(db));

  const studentOptions = useMemo(
    () =>
      (students ?? []).map((s) => ({
        id: s.id,
        label: `${s.firstName} ${s.lastName}`.trim(),
        dotColor: s.instructorColor,
      })),
    [students]
  );

  const save = useCallback(
    async (attempt: NewTheoryAttempt) => {
      await createTheoryAttempt(db, attempt);
      refresh();
    },
    [db, refresh]
  );

  return (
    <TheoryPractice
      students={studentOptions}
      attempts={attempts ?? []}
      onSave={save}
    />
  );
}

import { useCallback, useEffect, useState } from 'react';

import { PupilGate } from '@/components/pupil/gate';
import { TheoryPractice, type NewTheoryAttempt } from '@/components/theory-practice';
import { type TheoryAttempt } from '@/db/types';
import { usePupilSession } from '@/hooks/pupil-session';
import { loadTheoryAttempts, saveTheoryAttempt, type PupilStudent } from '@/lib/pupil-data';

function PupilTheoryPractice({ student }: { student: PupilStudent }) {
  const [attempts, setAttempts] = useState<TheoryAttempt[]>([]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    loadTheoryAttempts(student.uid)
      .then((result) => live && setAttempts(result))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [student.uid, version]);

  const save = useCallback(
    async (attempt: NewTheoryAttempt) => {
      await saveTheoryAttempt(student, attempt);
      setVersion((v) => v + 1);
    },
    [student]
  );

  return <TheoryPractice attempts={attempts} onSave={save} />;
}

export default function PupilTheory() {
  const { state } = usePupilSession();
  return state.status === 'ready' ? <PupilTheoryPractice student={state.data.student} /> : <PupilGate />;
}

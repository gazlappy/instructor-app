import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { RoadSign } from '@/components/road-sign';
import { MODE_TITLES, PASS_MARK } from '@/components/theory-practice';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Chip } from '@/components/ui/chip';
import { Spacing } from '@/constants/theme';
import { type TheoryAttempt } from '@/db/types';
import { useCloudSync } from '@/hooks/cloud-sync';
import { useTheme } from '@/hooks/use-theme';
import { formatDateUK } from '@/lib/dates';
import { loadTheoryAttempts } from '@/lib/pupil-data';

const LETTERS = ['A', 'B', 'C', 'D'];

function AttemptRow({ attempt }: { attempt: TheoryAttempt }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const pct = Math.round((attempt.score / attempt.total) * 100);
  const ok = attempt.score / attempt.total >= PASS_MARK;
  const label = attempt.mode === 'topic' ? (attempt.topic ?? 'Topic') : MODE_TITLES[attempt.mode];
  const reviewable = attempt.wrong.length > 0;

  const row = (
    <View style={styles.row}>
      <View style={styles.flex}>
        <ThemedText type="small">{label}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {formatDateUK(attempt.takenAt.slice(0, 10))}
          {reviewable ? ` · ${open ? 'hide' : 'see'} ${attempt.wrong.length} missed ›` : ''}
        </ThemedText>
      </View>
      <ThemedText type="smallBold" style={{ color: ok ? theme.success : theme.danger }}>
        {attempt.score}/{attempt.total} · {pct}%
      </ThemedText>
    </View>
  );

  return (
    <View style={styles.attempt}>
      {reviewable ? (
        <Pressable onPress={() => setOpen((o) => !o)} style={({ pressed }) => pressed && styles.pressed}>
          {row}
        </Pressable>
      ) : (
        row
      )}
      {open &&
        attempt.wrong.map((item, i) => (
          <ThemedView key={i} type="backgroundSelected" style={styles.missed}>
            {item.signId && <RoadSign id={item.signId} size={48} />}
            <ThemedText type="small">{item.question}</ThemedText>
            <ThemedText type="small" style={{ color: theme.danger }}>
              {item.given === null
                ? 'Not answered'
                : `Answered ${LETTERS[item.given]}: ${item.options[item.given]}`}
            </ThemedText>
            <ThemedText type="small" style={{ color: theme.success }}>
              Correct {LETTERS[item.correct]}: {item.options[item.correct]}
            </ThemedText>
          </ThemedView>
        ))}
    </View>
  );
}

/** A pupil's own theory practice from the pupil app, read from the cloud. */
export function PupilTheoryCard({ studentUid }: { studentUid: string }) {
  const { session } = useCloudSync();
  const [attempts, setAttempts] = useState<TheoryAttempt[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const signedIn = !!session;

  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      let live = true;
      loadTheoryAttempts(studentUid)
        .then((result) => {
          if (!live) return;
          setAttempts(result);
          setError(null);
        })
        .catch((e: Error) => live && setError(e.message));
      return () => {
        live = false;
      };
    }, [studentUid, signedIn])
  );

  let content;
  if (!signedIn) {
    content = (
      <ThemedText type="small" themeColor="textSecondary">
        Sign in under Settings → Pupil app to see the practice this pupil does in the pupil app.
      </ThemedText>
    );
  } else if (error) {
    content = (
      <ThemedText type="small" themeColor="danger">
        Couldn’t load their practice: {error}
      </ThemedText>
    );
  } else if (attempts === null) {
    content = (
      <ThemedText type="small" themeColor="textSecondary">
        Loading…
      </ThemedText>
    );
  } else if (attempts.length === 0) {
    content = (
      <ThemedText type="small" themeColor="textSecondary">
        No practice yet. When they practise in the pupil app, their scores show here.
      </ThemedText>
    );
  } else {
    const mocks = attempts.filter((a) => a.mode === 'mock');
    const bestMock = mocks.reduce<TheoryAttempt | null>(
      (best, a) => (!best || a.score / a.total > best.score / best.total ? a : best),
      null
    );
    const average = Math.round(
      (attempts.reduce((sum, a) => sum + a.score / a.total, 0) / attempts.length) * 100
    );
    content = (
      <>
        <ThemedText type="small" themeColor="textSecondary">
          Last {attempts.length} {attempts.length === 1 ? 'session' : 'sessions'} · average {average}%
          {bestMock ? ` · best mock ${bestMock.score}/${bestMock.total}` : ''}
        </ThemedText>
        {attempts.map((attempt, i) => (
          <AttemptRow key={`${attempt.takenAt}-${i}`} attempt={attempt} />
        ))}
      </>
    );
  }

  return (
    <ThemedView type="backgroundElement" style={styles.card}>
      {content}
      {signedIn && attempts !== null && (
        <View style={styles.buttons}>
          <Chip
            label="Refresh"
            onPress={() =>
              loadTheoryAttempts(studentUid)
                .then(setAttempts)
                .catch((e: Error) => setError(e.message))
            }
          />
        </View>
      )}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  attempt: {
    gap: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  flex: {
    flex: 1,
  },
  missed: {
    borderRadius: 8,
    padding: Spacing.two,
    gap: Spacing.one,
  },
  buttons: {
    flexDirection: 'row',
  },
  pressed: {
    opacity: 0.7,
  },
});

import { type Session } from '@supabase/supabase-js';
import { Link, type Href } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Chip } from '@/components/ui/chip';
import { FormInput } from '@/components/ui/form';
import { RoadProgress } from '@/components/ui/road-progress';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { LESSON_TYPE_LABELS, MAX_SKILL_LEVEL, SKILL_LEVELS, type LessonType } from '@/db/types';
import { useTheme } from '@/hooks/use-theme';
import { formatDateUK, formatTimeRange, shortDayTitle, todayKey } from '@/lib/dates';
import { loadPupilData, type PupilData } from '@/lib/pupil-data';
import { sendSignInLink, supabase } from '@/lib/supabase';

function SectionTitle({ label }: { label: string }) {
  const theme = useTheme();
  return (
    <View style={styles.sectionTitle}>
      <ThemedText style={[styles.chevrons, { color: theme.tint }]}>››</ThemedText>
      <ThemedText type="smallBold" themeColor="textSecondary">
        {label}
      </ThemedText>
    </View>
  );
}

function PrivacyLink() {
  return (
    <Link href={'/privacy' as Href}>
      <ThemedText type="small" themeColor="textSecondary" style={styles.underline}>
        How we use your information
      </ThemedText>
    </Link>
  );
}

function SignIn() {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const send = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setProblem('Enter the email address your instructor invited.');
      return;
    }
    setSending(true);
    const failure = await sendSignInLink(email, window.location.origin);
    setSending(false);
    if (failure) setProblem(`The sign-in email couldn’t be sent: ${failure}`);
    else {
      setProblem(null);
      setSentTo(email.trim());
    }
  };

  return (
    <View style={styles.card}>
      <ThemedText type="subtitle">My driving lessons</ThemedText>
      {sentTo ? (
        <>
          <ThemedText>Check your inbox at {sentTo}.</ThemedText>
          <ThemedText themeColor="textSecondary">
            Tap the link in the email to sign in. It can take a minute to arrive, so check your spam
            folder too.
          </ThemedText>
          <View style={styles.row}>
            <Chip label="Use a different email" onPress={() => setSentTo(null)} />
          </View>
        </>
      ) : (
        <>
          <ThemedText themeColor="textSecondary">
            See your lessons and progress. Enter the email your instructor invited and we’ll send you
            a sign-in link — no password needed.
          </ThemedText>
          <FormInput
            placeholder="Your email"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={send}
          />
          {problem && <ThemedText themeColor="danger">{problem}</ThemedText>}
          <View style={styles.row}>
            <Chip label={sending ? 'Sending…' : 'Email me a sign-in link'} selected onPress={send} />
          </View>
          <PrivacyLink />
        </>
      )}
    </View>
  );
}

function LessonRow({ lesson }: { lesson: PupilData['lessons'][number] }) {
  const theme = useTheme();
  const isTest = lesson.type === 'driving_test';
  const inactive = lesson.status === 'cancelled' || lesson.status === 'no_show';
  return (
    <ThemedView type="backgroundElement" style={[styles.plate, inactive && styles.inactive]}>
      <View
        style={[
          styles.badge,
          { backgroundColor: isTest ? theme.success : theme.tint, borderColor: theme.tintBorder },
        ]}>
        <ThemedText type="smallBold" style={{ color: theme.onTint }}>
          {shortDayTitle(lesson.date)}
        </ThemedText>
      </View>
      <View style={styles.flex}>
        <ThemedText type="smallBold">
          {formatTimeRange(lesson.start_minutes, lesson.duration_minutes)} ·{' '}
          {LESSON_TYPE_LABELS[lesson.type as LessonType] ?? lesson.type}
        </ThemedText>
        <ThemedText type="small" themeColor={inactive ? 'danger' : 'textSecondary'}>
          {inactive
            ? `Cancelled${lesson.cancellation_reason ? ` — ${lesson.cancellation_reason}` : ''}`
            : lesson.pickup_location
              ? `Pickup: ${lesson.pickup_location}`
              : 'Pickup to be confirmed'}
        </ThemedText>
      </View>
    </ThemedView>
  );
}

function LevelBar({ level }: { level: number }) {
  const theme = useTheme();
  return (
    <View style={styles.levelBar}>
      {Array.from({ length: MAX_SKILL_LEVEL }, (_, i) => (
        <View
          key={i}
          style={[styles.levelDot, { backgroundColor: i < level ? theme.tint : theme.backgroundSelected }]}
        />
      ))}
    </View>
  );
}

function Dashboard({ data, onSignOut }: { data: PupilData; onSignOut: () => void }) {
  const theme = useTheme();
  const today = todayKey();
  const upcoming = data.lessons.filter((l) => l.date >= today && l.status === 'scheduled');
  const skillName = new Map(data.skills.map((s) => [s.uid, s.name]));
  const totalLevels = data.skills.reduce((sum, s) => sum + s.level, 0);
  const percent = data.skills.length
    ? Math.round((totalLevels / (data.skills.length * MAX_SKILL_LEVEL)) * 100)
    : 0;

  const categories = useMemo(() => {
    const groups: { category: string; skills: PupilData['skills'] }[] = [];
    for (const skill of data.skills) {
      const last = groups[groups.length - 1];
      if (last && last.category === skill.category) last.skills.push(skill);
      else groups.push({ category: skill.category, skills: [skill] });
    }
    return groups;
  }, [data.skills]);

  return (
    <>
      <View>
        {!!data.schoolName && (
          <ThemedText type="eyebrow" themeColor="tint">
            {data.schoolName}
          </ThemedText>
        )}
        <ThemedText type="subtitle">Hi {data.student.first_name}</ThemedText>
        {data.instructorName && (
          <ThemedText themeColor="textSecondary">Your instructor: {data.instructorName}</ThemedText>
        )}
      </View>

      {data.student.status === 'passed' && (
        <ThemedView type="backgroundElement" style={styles.cardInner}>
          <ThemedText type="smallBold" style={{ color: theme.success }}>
            You passed — congratulations!
          </ThemedText>
        </ThemedView>
      )}

      <SectionTitle label="UPCOMING LESSONS" />
      {upcoming.length === 0 ? (
        <ThemedText themeColor="textSecondary">Nothing booked yet.</ThemedText>
      ) : (
        upcoming.map((lesson) => <LessonRow key={lesson.uid} lesson={lesson} />)
      )}

      <SectionTitle label="ROAD TO TEST DAY" />
      <RoadProgress percent={percent} />
      <ThemedText type="small" themeColor="textSecondary">
        {percent}% of the way through the syllabus.
        {data.student.test_date
          ? ` Driving test: ${formatDateUK(data.student.test_date)}${data.student.test_centre ? ` at ${data.student.test_centre}` : ''}.`
          : ''}
        {data.student.theory_passed ? ' Theory test passed ✓' : ''}
      </ThemedText>

      {categories.map((group) => (
        <ThemedView key={group.category} type="backgroundElement" style={styles.cardInner}>
          <ThemedText type="smallBold">{group.category}</ThemedText>
          {group.skills.map((skill) => (
            <View key={skill.uid} style={styles.skillRow}>
              <View style={styles.flex}>
                <ThemedText type="small">{skill.name}</ThemedText>
                <ThemedText type="small" themeColor="textSecondary" style={styles.levelLabel}>
                  {SKILL_LEVELS[skill.level]}
                </ThemedText>
              </View>
              <LevelBar level={skill.level} />
            </View>
          ))}
        </ThemedView>
      ))}

      {data.recaps.length > 0 && (
        <>
          <SectionTitle label="LESSON NOTES" />
          {data.recaps.map((recap) => (
            <ThemedView key={recap.lesson_uid} type="backgroundElement" style={styles.cardInner}>
              <ThemedText type="smallBold">
                {recap.lessonDate ? shortDayTitle(recap.lessonDate) : 'Lesson'}
              </ThemedText>
              {recap.skill_uids.length > 0 && (
                <ThemedText type="small" themeColor="textSecondary">
                  Covered: {recap.skill_uids.map((uid) => skillName.get(uid)).filter(Boolean).join(', ')}
                </ThemedText>
              )}
              {!!recap.note && <ThemedText type="small">{recap.note}</ThemedText>}
            </ThemedView>
          ))}
        </>
      )}

      {data.mockTests.length > 0 && (
        <>
          <SectionTitle label="MOCK TESTS" />
          {data.mockTests.map((test) => {
            const passed = test.result === 'pass';
            return (
              <ThemedView key={test.uid} type="backgroundElement" style={styles.cardInner}>
                <ThemedText type="smallBold" style={{ color: passed ? theme.success : theme.danger }}>
                  {formatDateUK(test.taken_at.slice(0, 10))} — {passed ? 'Pass' : 'Fail'}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {test.driving_faults} driving · {test.serious_faults} serious · {test.dangerous_faults}{' '}
                  dangerous
                </ThemedText>
                {!!test.notes && <ThemedText type="small">{test.notes}</ThemedText>}
              </ThemedView>
            );
          })}
        </>
      )}

      <View style={[styles.row, styles.footer]}>
        <Chip label="Sign out" onPress={onSignOut} />
      </View>
      <PrivacyLink />
    </>
  );
}

export default function PupilHome() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [data, setData] = useState<PupilData | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: result }) => setSession(result.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => listener.subscription.unsubscribe();
  }, []);

  const email = session?.user.email ?? null;
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  if (email !== loadedFor) {
    // Adjust during render: reset when the signed-in pupil changes.
    setLoadedFor(email);
    setData(undefined);
    setError(null);
  }

  useEffect(() => {
    if (!email) return;
    let live = true;
    loadPupilData(email)
      .then((result) => live && setData(result))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [email]);

  let content;
  if (session === undefined || (session && data === undefined && !error)) {
    content = <ActivityIndicator style={styles.spinner} />;
  } else if (!session) {
    content = <SignIn />;
  } else if (error) {
    content = (
      <View style={styles.card}>
        <ThemedText type="subtitle">Something went wrong</ThemedText>
        <ThemedText themeColor="textSecondary">{error}</ThemedText>
      </View>
    );
  } else if (!data) {
    content = (
      <View style={styles.card}>
        <ThemedText type="subtitle">Not set up yet</ThemedText>
        <ThemedText themeColor="textSecondary">
          {email} hasn’t been invited by an instructor yet. Ask your instructor to invite this email
          address, then sign in again.
        </ThemedText>
        <View style={styles.row}>
          <Chip label="Sign out" onPress={() => supabase.auth.signOut()} />
        </View>
      </View>
    );
  } else {
    content = <Dashboard data={data} onSignOut={() => supabase.auth.signOut()} />;
  }

  return (
    <ThemedView style={styles.screen}>
      <SafeAreaView edges={['top']} style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scroll}>{content}</ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
  },
  safe: {
    flex: 1,
    maxWidth: MaxContentWidth,
  },
  scroll: {
    padding: Spacing.three,
    paddingTop: Spacing.five,
    gap: Spacing.three,
  },
  spinner: {
    marginTop: Spacing.six,
  },
  card: {
    gap: Spacing.three,
    maxWidth: 480,
  },
  cardInner: {
    borderRadius: 12,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  underline: {
    textDecorationLine: 'underline',
  },
  footer: {
    paddingTop: Spacing.four,
  },
  flex: {
    flex: 1,
  },
  sectionTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: Spacing.two,
  },
  chevrons: {
    fontWeight: '900',
    fontSize: 16,
    lineHeight: 20,
    letterSpacing: -1,
  },
  plate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    borderRadius: 12,
    padding: Spacing.three,
  },
  badge: {
    borderRadius: 8,
    borderWidth: 2,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  inactive: {
    opacity: 0.55,
  },
  skillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  levelLabel: {
    fontSize: 12,
    lineHeight: 16,
  },
  levelBar: {
    flexDirection: 'row',
    gap: 6,
  },
  levelDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
});

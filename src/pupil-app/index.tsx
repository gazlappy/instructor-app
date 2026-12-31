import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PrivacyLink, PupilGate } from '@/components/pupil/gate';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Chip } from '@/components/ui/chip';
import { RoadProgress } from '@/components/ui/road-progress';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import {
  LESSON_TYPE_LABELS,
  MAX_SKILL_LEVEL,
  SKILL_LEVELS,
  STUDENT_STATUS_LABELS,
  TRANSMISSION_LABELS,
  type LessonType,
  type StudentStatus,
  type Transmission,
} from '@/db/types';
import { usePupilSession } from '@/hooks/pupil-session';
import { useTheme } from '@/hooks/use-theme';
import { formatDateUK, formatMinutes, formatTimeRange, shortDayTitle, todayKey } from '@/lib/dates';
import { shownTestTime, testDayText } from '@/lib/test-time';
import { type PupilData } from '@/lib/pupil-data';

function SectionTitle({ label }: { label: string }) {
  return (
    <View style={styles.sectionTitle}>
      <ThemedText type="eyebrow">{label}</ThemedText>
    </View>
  );
}


/** A lesson as the test-time helpers take it. */
const testInfo = (lesson: PupilData['lessons'][number]) => ({
  date: lesson.date,
  type: lesson.type,
  startMinutes: lesson.start_minutes,
  durationMinutes: lesson.duration_minutes,
  testMinutes: lesson.test_minutes,
});

function LessonRow({ lesson }: { lesson: PupilData['lessons'][number] }) {
  const theme = useTheme();
  const isTest = lesson.type === 'driving_test';
  const testTime = shownTestTime(testInfo(lesson));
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
        {testTime !== null && (
          <ThemedText type="smallBold" themeColor="success">
            Your test is at {formatMinutes(testTime)}
          </ThemedText>
        )}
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

function DetailRow({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <View style={styles.detailRow}>
      <ThemedText type="small" themeColor="textSecondary" style={styles.detailLabel}>
        {label}
      </ThemedText>
      <ThemedText type="small" style={styles.flex}>
        {value}
      </ThemedText>
    </View>
  );
}

const PAST_LESSONS_SHOWN = 10;

function Dashboard({ data, onSignOut }: { data: PupilData; onSignOut: () => void }) {
  const theme = useTheme();
  const today = todayKey();
  const [showAllPast, setShowAllPast] = useState(false);
  const upcoming = data.lessons.filter((l) => l.date >= today && l.status === 'scheduled');
  const past = data.lessons
    .filter((l) => !(l.date >= today && l.status === 'scheduled'))
    .reverse();
  const student = data.student;
  const nextTest = upcoming.find((l) => l.type === 'driving_test');
  const testDay = testDayText(nextTest && testInfo(nextTest), student.test_date);
  const testDetails = testDay && `${testDay}${student.test_centre ? ` · ${student.test_centre}` : ''}`;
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

      {past.length > 0 && (
        <>
          <SectionTitle label={`PAST LESSONS (${past.length})`} />
          {(showAllPast ? past : past.slice(0, PAST_LESSONS_SHOWN)).map((lesson) => (
            <LessonRow key={lesson.uid} lesson={lesson} />
          ))}
          {!showAllPast && past.length > PAST_LESSONS_SHOWN && (
            <View style={styles.row}>
              <Chip label={`Show all ${past.length}`} onPress={() => setShowAllPast(true)} />
            </View>
          )}
        </>
      )}

      <SectionTitle label="ROAD TO TEST DAY" />
      <RoadProgress percent={percent} />
      <ThemedText type="small" themeColor="textSecondary">
        {percent}% of the way through the syllabus.
        {testDetails ? ` Driving test: ${testDetails}.` : ''}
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
                {(test.faults_json ?? [])
                  .filter((f) => f.driving > 0 || f.serious || f.dangerous)
                  .map((f) => (
                    <ThemedText key={f.item} type="small">
                      {f.item}:{' '}
                      {[
                        f.driving > 0 ? `${f.driving} driving` : null,
                        f.serious ? 'serious' : null,
                        f.dangerous ? 'dangerous' : null,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </ThemedText>
                  ))}
                {!!test.notes && <ThemedText type="small">{test.notes}</ThemedText>}
              </ThemedView>
            );
          })}
        </>
      )}

      <SectionTitle label="MY DETAILS" />
      <ThemedView type="backgroundElement" style={styles.cardInner}>
        <DetailRow label="Name" value={`${student.first_name} ${student.last_name}`.trim()} />
        <DetailRow label="Signed in as" value={student.pupil_email} />
        <DetailRow label="Phone" value={student.phone} />
        <DetailRow label="Email" value={student.email} />
        <DetailRow label="Pickup address" value={student.pickup_address} />
        <DetailRow label="Date of birth" value={student.date_of_birth && formatDateUK(student.date_of_birth)} />
        <DetailRow label="Licence number" value={student.licence_number} />
        <DetailRow label="Car" value={TRANSMISSION_LABELS[student.transmission as Transmission] ?? student.transmission} />
        <DetailRow label="Status" value={STUDENT_STATUS_LABELS[student.status as StudentStatus] ?? student.status} />
        <DetailRow
          label="Theory test"
          value={
            student.theory_passed
              ? 'Passed'
              : student.theory_test_date
                ? `Booked for ${formatDateUK(student.theory_test_date)}`
                : 'Not booked yet'
          }
        />
        <DetailRow
          label="Driving test"
          value={testDetails ?? 'Not booked yet'}
        />
      </ThemedView>
      <ThemedText type="small" themeColor="textSecondary">
        Something wrong here? Tell your instructor and they’ll update it.
      </ThemedText>

      <View style={[styles.row, styles.footer]}>
        <Chip label="Sign out" onPress={onSignOut} />
      </View>
      <PrivacyLink />
    </>
  );
}


export default function PupilHome() {
  const { state, signOut } = usePupilSession();
  if (state.status !== 'ready') return <PupilGate />;

  return (
    <ThemedView style={styles.screen}>
      <SafeAreaView edges={['top']} style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <Dashboard data={state.data} onSignOut={signOut} />
        </ScrollView>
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
    paddingBottom: BottomTabInset + Spacing.six,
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
  detailRow: {
    flexDirection: 'row',
    gap: Spacing.three,
  },
  detailLabel: {
    width: 120,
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

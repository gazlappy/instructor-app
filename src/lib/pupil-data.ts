import { type NewTheoryAttempt } from '@/components/theory-practice';
import { type MockFaultEntry, type TheoryAttempt, type TheoryMode, type TheoryReviewItem } from '@/db/types';

import { supabase } from './supabase';

export interface PupilStudent {
  uid: string;
  owner_id: string;
  instructor_uid: string | null;
  first_name: string;
  last_name: string;
  phone: string | null;
  email: string | null;
  pickup_address: string | null;
  date_of_birth: string | null;
  licence_number: string | null;
  pupil_email: string | null;
  transmission: string;
  theory_passed: boolean;
  theory_test_date: string | null;
  test_date: string | null;
  test_centre: string | null;
  status: string;
}

export interface PupilLesson {
  uid: string;
  date: string;
  start_minutes: number;
  duration_minutes: number;
  test_minutes: number | null;
  type: string;
  pickup_location: string | null;
  status: string;
  cancellation_reason: string | null;
}

export interface PupilSkill {
  uid: string;
  category: string;
  name: string;
  sort: number;
  level: number;
}

export interface PupilRecap {
  lesson_uid: string;
  note: string | null;
  skill_uids: string[];
  created_at: string;
  lessonDate: string | null;
}

export interface PupilMockTest {
  uid: string;
  taken_at: string;
  result: string;
  driving_faults: number;
  serious_faults: number;
  dangerous_faults: number;
  faults_json: MockFaultEntry[] | null;
  notes: string | null;
}

export interface PupilData {
  student: PupilStudent;
  schoolName: string;
  instructorName: string | null;
  lessons: PupilLesson[];
  skills: PupilSkill[];
  recaps: PupilRecap[];
  mockTests: PupilMockTest[];
}

function check<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

/**
 * Everything the signed-in pupil may see, or null when no instructor has
 * invited this email yet. Filters by the pupil's own email explicitly, so an
 * instructor signed in as a pupil sees the pupil view rather than every pupil.
 */
export async function loadPupilData(email: string): Promise<PupilData | null> {
  const students = check(
    await supabase
      .from('students')
      .select(
        'uid, owner_id, instructor_uid, first_name, last_name, phone, email, pickup_address, date_of_birth, licence_number, pupil_email, transmission, theory_passed, theory_test_date, test_date, test_centre, status'
      )
      .ilike('pupil_email', email)
      .limit(1)
  ) as PupilStudent[];
  const student = students[0];
  if (!student) return null;

  const [school, instructors, lessons, skills, progress, recaps, mockTests] = await Promise.all([
    supabase.from('schools').select('name').eq('owner_id', student.owner_id).maybeSingle(),
    supabase.from('instructors').select('uid, name').eq('owner_id', student.owner_id),
    supabase
      .from('lessons')
      .select('uid, date, start_minutes, duration_minutes, test_minutes, type, pickup_location, status, cancellation_reason')
      .eq('student_uid', student.uid)
      .order('date')
      .order('start_minutes'),
    supabase.from('skills').select('uid, category, name, sort').eq('owner_id', student.owner_id).order('sort'),
    supabase.from('skill_progress').select('skill_uid, level').eq('student_uid', student.uid),
    supabase
      .from('lesson_recaps')
      .select('lesson_uid, note, skill_uids, created_at')
      .eq('student_uid', student.uid)
      .order('created_at', { ascending: false }),
    supabase
      .from('mock_test_results')
      .select('uid, taken_at, result, driving_faults, serious_faults, dangerous_faults, faults_json, notes')
      .eq('student_uid', student.uid)
      .order('taken_at', { ascending: false }),
  ]);

  const lessonRows = check(lessons) as PupilLesson[];
  const levelBySkill = new Map(
    (check(progress) as { skill_uid: string; level: number }[]).map((p) => [p.skill_uid, p.level])
  );
  // In the instructor's order, with each category in one piece.
  const skillRows = check(skills) as Omit<PupilSkill, 'level'>[];
  const categories = [...new Set(skillRows.map((s) => s.category))];
  const lessonDate = new Map(lessonRows.map((l) => [l.uid, l.date]));
  const instructorRows = check(instructors) as { uid: string; name: string }[];

  return {
    student,
    schoolName: (check(school) as { name: string } | null)?.name ?? '',
    instructorName: instructorRows.find((i) => i.uid === student.instructor_uid)?.name ?? null,
    lessons: lessonRows,
    skills: categories
      .flatMap((category) => skillRows.filter((s) => s.category === category))
      .map((s) => ({ ...s, level: levelBySkill.get(s.uid) ?? 0 })),
    recaps: (check(recaps) as Omit<PupilRecap, 'lessonDate'>[]).map((r) => ({
      ...r,
      lessonDate: lessonDate.get(r.lesson_uid) ?? null,
    })),
    mockTests: check(mockTests) as PupilMockTest[],
  };
}

/** The pupil's own theory practice, newest first, shaped like the instructor app's attempts. */
export async function loadTheoryAttempts(studentUid: string): Promise<TheoryAttempt[]> {
  const rows = check(
    await supabase
      .from('pupil_theory_attempts')
      .select('score, total, mode, topic, wrong_json, taken_at')
      .eq('student_uid', studentUid)
      .order('taken_at', { ascending: false })
      .limit(15)
  ) as {
    score: number;
    total: number;
    mode: TheoryMode;
    topic: string | null;
    wrong_json: TheoryReviewItem[] | null;
    taken_at: string;
  }[];
  return rows.map((row, index) => ({
    id: index,
    studentId: null,
    score: row.score,
    total: row.total,
    takenAt: row.taken_at,
    mode: row.mode,
    topic: row.topic,
    wrong: row.wrong_json ?? [],
    studentFirstName: null,
    studentLastName: null,
  }));
}

/** Saves a practice attempt against the pupil's record, under their school. */
export async function saveTheoryAttempt(student: PupilStudent, attempt: NewTheoryAttempt): Promise<void> {
  const { error } = await supabase.from('pupil_theory_attempts').insert({
    owner_id: student.owner_id,
    student_uid: student.uid,
    score: attempt.score,
    total: attempt.total,
    mode: attempt.mode,
    topic: attempt.topic,
    wrong_json: attempt.wrong,
  });
  if (error) throw new Error(error.message);
}

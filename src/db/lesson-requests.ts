import { type SQLiteDatabase } from 'expo-sqlite';

import {
  createLesson,
  findLessonConflicts,
  getStudentByUid,
  getLessonByUid,
  moveLesson,
  setLessonDetails,
  setLessonStatus,
} from './queries';
import { getSettings } from './settings';
import { addNotice } from './sync/notices';
import { type Lesson, LESSON_TYPE_LABELS, type LessonType } from './types';

import { formatDateUK, formatMinutes, shortDayTitle, todayKey } from '@/lib/dates';
import { isWithinLesson } from '@/lib/test-time';

/** Everything this version can carry out: the cloud hands over nothing else. */
export const REQUEST_ACTIONS = ['book', 'record', 'move', 'cancel', 'complete', 'no_show', 'edit'] as const;

export interface LessonRequest {
  id: string;
  action: (typeof REQUEST_ACTIONS)[number];
  student_uid: string;
  lesson_uid: string;
  date: string;
  start_minutes: number;
  duration_minutes: number | null;
  type: LessonType | null;
  /** When a driving test itself starts. */
  test_minutes: number | null;
  reason: string | null;
  from_date: string | null;
  from_start_minutes: number | null;
}

export interface RequestOutcome {
  status: 'applied' | 'rejected';
  /** Sent back to the assistant, so it must not give away private details. */
  message: string | null;
}

const VERBS: Record<LessonRequest['action'], string> = {
  book: 'book',
  record: 'add',
  move: 'move',
  cancel: 'cancel',
  complete: 'mark as completed',
  no_show: 'mark as a no-show',
  edit: 'change',
};

const NEW_STATUS = { cancel: 'cancelled', complete: 'completed', no_show: 'no_show' } as const;

function alreadyDone(request: LessonRequest, lesson: Lesson): boolean {
  switch (request.action) {
    case 'book':
    case 'record':
      return true;
    case 'move':
      return lesson.date === request.date && lesson.startMinutes === request.start_minutes;
    case 'edit':
      return (
        lesson.durationMinutes === (request.duration_minutes ?? lesson.durationMinutes) &&
        lesson.type === (request.type ?? lesson.type) &&
        lesson.testMinutes === (request.test_minutes ?? lesson.testMinutes)
      );
    default:
      return lesson.status === NEW_STATUS[request.action];
  }
}

/**
 * Books or changes one lesson, with the checks the lesson form makes, and leaves the instructor a
 * notice. A lesson already as asked counts as done.
 */
export async function applyLessonRequest(db: SQLiteDatabase, request: LessonRequest): Promise<RequestOutcome> {
  const settings = await getSettings(db);
  const clock = (minutes: number) => formatMinutes(minutes, settings.use12HourTime);
  const day = request.action === 'record' ? formatDateUK(request.date) : shortDayTitle(request.date);
  const when = `${day}, ${clock(request.start_minutes)}`;

  const student = await getStudentByUid(db, request.student_uid);
  if (!student) return { status: 'rejected', message: 'That pupil is no longer available.' };
  const name = `${student.firstName} ${student.lastName}`.trim();
  const tell = (notice: string) => addNotice(db, request.id, 'assistant', [notice]);
  const reject = async (message: string): Promise<RequestOutcome> => {
    await tell(`Didn’t ${VERBS[request.action]} ${name}, ${when}: ${message}`);
    return { status: 'rejected', message };
  };

  const lesson = await getLessonByUid(db, request.lesson_uid);
  if (request.action === 'book' || request.action === 'record') {
    if (lesson) return { status: 'applied', message: null };
    if (student.status === 'passed' && request.action === 'book') return reject('That pupil has passed.');
  } else {
    if (!lesson) return reject('That lesson is no longer in the diary.');
    if (alreadyDone(request, lesson)) return { status: 'applied', message: null };
    if (
      lesson.status !== 'scheduled' ||
      lesson.date !== request.from_date ||
      lesson.startMinutes !== request.from_start_minutes
    ) {
      return reject('That lesson has changed since this was asked for.');
    }
  }

  const now = new Date();
  const today = todayKey();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const started = request.date < today || (request.date === today && request.start_minutes <= nowMinutes);

  if (lesson && (request.action === 'cancel' || request.action === 'complete' || request.action === 'no_show')) {
    if (request.action !== 'cancel' && !started) return reject('That lesson has not started yet.');
    await setLessonStatus(db, lesson.id, NEW_STATUS[request.action], request.reason);
    const reason = request.reason ? `: ${request.reason}` : '';
    await tell(
      request.action === 'cancel'
        ? `Cancelled ${name}, ${when}${reason}`
        : `Marked ${name}, ${when} as ${request.action === 'complete' ? 'completed' : 'a no-show'}${reason}`
    );
    return { status: 'applied', message: null };
  }

  if (request.action === 'record') {
    if (!started) return reject('That time has not passed yet.');
  } else if (request.action !== 'edit') {
    if (started) return reject('That time has already passed.');
    // The time of a driving test isn't the instructor's to choose.
    const outOfHours =
      request.start_minutes < settings.dayStartMinutes || request.start_minutes > settings.dayEndMinutes;
    if (outOfHours && request.test_minutes === null) {
      return reject(
        `Lessons start between ${clock(settings.dayStartMinutes)} and ${clock(settings.dayEndMinutes)}.`
      );
    }
  }

  const slot = {
    studentId: student.id,
    instructorId: lesson?.instructorId ?? student.instructorId,
    date: request.date,
    startMinutes: request.start_minutes,
    durationMinutes: request.duration_minutes ?? lesson?.durationMinutes ?? settings.defaultDurationMinutes,
  };
  // A lesson that already overlaps another can still be shortened or given another type.
  const needsRoom = request.action !== 'edit' || slot.durationMinutes > (lesson?.durationMinutes ?? 0);
  const clashes = needsRoom
    ? await findLessonConflicts(db, { ...slot, excludeLessonId: lesson?.id, past: request.action === 'record' })
    : [];
  if (clashes.length > 0) return reject('That time clashes with something else in the diary.');

  const type = request.type ?? lesson?.type ?? settings.defaultLessonType;
  const testMinutes = type === 'driving_test' ? (request.test_minutes ?? lesson?.testMinutes ?? null) : null;
  if (
    request.action !== 'move' &&
    testMinutes !== null &&
    !isWithinLesson(testMinutes, slot.startMinutes, slot.durationMinutes)
  ) {
    return reject(`The test time, ${clock(testMinutes)}, would be outside the lesson.`);
  }
  const testNote = testMinutes === null ? '' : `, test at ${clock(testMinutes)}`;

  if (lesson && request.action === 'edit') {
    await setLessonDetails(db, lesson.id, slot.durationMinutes, type, testMinutes);
    const changes = [
      slot.durationMinutes !== lesson.durationMinutes && `${lesson.durationMinutes} to ${slot.durationMinutes} min`,
      type !== lesson.type && `${LESSON_TYPE_LABELS[lesson.type]} to ${LESSON_TYPE_LABELS[type]}`,
      testMinutes !== null && testMinutes !== lesson.testMinutes && `test at ${clock(testMinutes)}`,
    ].filter(Boolean);
    await tell(`Changed ${name}, ${when}: ${changes.join(', ')}`);
  } else if (lesson) {
    await moveLesson(db, lesson.id, request.date, request.start_minutes);
    await tell(`Moved ${name} from ${shortDayTitle(lesson.date)}, ${clock(lesson.startMinutes)} to ${when}`);
  } else {
    await createLesson(db, {
      ...slot,
      uid: request.lesson_uid,
      type,
      testMinutes,
      pickupLocation: request.action === 'record' ? null : student.pickupAddress,
      status: request.action === 'record' ? 'completed' : 'scheduled',
    });
    await tell(`${request.action === 'record' ? 'Added past lesson:' : 'Booked'} ${name}, ${when} (${slot.durationMinutes} min${testNote})`);
  }
  return { status: 'applied', message: null };
}

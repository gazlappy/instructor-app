import { type SQLiteDatabase } from 'expo-sqlite';

import {
  addAssistantNotice,
  createLesson,
  findLessonConflicts,
  getInvitedStudentByUid,
  getLessonByUid,
  moveLesson,
} from './queries';
import { getSettings } from './settings';
import type { LessonType } from './types';

import { formatMinutes, shortDayTitle, todayKey } from '@/lib/dates';
import { supabase } from '@/lib/supabase';

const KEEP_RESOLVED_MS = 30 * 24 * 60 * 60 * 1000;

export interface LessonRequest {
  id: string;
  action: 'book' | 'move';
  student_uid: string;
  lesson_uid: string;
  date: string;
  start_minutes: number;
  duration_minutes: number | null;
  type: LessonType | null;
  from_date: string | null;
  from_start_minutes: number | null;
}

interface Outcome {
  status: 'applied' | 'rejected';
  /** Sent back to the assistant, so it must not describe pupils it can't see. */
  message: string | null;
}

/**
 * Books or moves one lesson, with the checks the lesson form makes. Safe to repeat: a request
 * already carried out (but not yet marked so in the cloud) is reported as applied again.
 */
export async function applyLessonRequest(db: SQLiteDatabase, request: LessonRequest): Promise<Outcome> {
  const settings = await getSettings(db);
  const clock = (minutes: number) => formatMinutes(minutes, settings.use12HourTime);
  const when = `${shortDayTitle(request.date)}, ${clock(request.start_minutes)}`;

  const student = await getInvitedStudentByUid(db, request.student_uid);
  if (!student) return { status: 'rejected', message: 'That pupil is no longer available.' };
  const name = `${student.firstName} ${student.lastName}`.trim();
  const reject = async (message: string): Promise<Outcome> => {
    const verb = request.action === 'book' ? 'book' : 'move';
    await addAssistantNotice(db, `Didn’t ${verb} ${name}, ${when}: ${message}`);
    return { status: 'rejected', message };
  };

  const lesson = await getLessonByUid(db, request.lesson_uid);
  if (request.action === 'book') {
    if (lesson) return { status: 'applied', message: null };
    if (student.status === 'passed') return reject('That pupil has passed.');
  } else {
    if (!lesson) return reject('That lesson is no longer in the diary.');
    if (lesson.date === request.date && lesson.startMinutes === request.start_minutes) {
      return { status: 'applied', message: null };
    }
    if (
      lesson.status !== 'scheduled' ||
      lesson.date !== request.from_date ||
      lesson.startMinutes !== request.from_start_minutes
    ) {
      return reject('That lesson has changed since the move was asked for.');
    }
  }

  const now = new Date();
  const today = todayKey();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  if (request.date < today || (request.date === today && request.start_minutes <= nowMinutes)) {
    return reject('That time has already passed.');
  }
  if (request.start_minutes < settings.dayStartMinutes || request.start_minutes > settings.dayEndMinutes) {
    return reject(
      `Lessons start between ${clock(settings.dayStartMinutes)} and ${clock(settings.dayEndMinutes)}.`
    );
  }

  const slot = {
    studentId: student.id,
    instructorId: lesson?.instructorId ?? student.instructorId,
    date: request.date,
    startMinutes: request.start_minutes,
    durationMinutes: lesson?.durationMinutes ?? request.duration_minutes ?? settings.defaultDurationMinutes,
  };
  const clashes = await findLessonConflicts(db, { ...slot, excludeLessonId: lesson?.id });
  if (clashes.length > 0) return reject('That time clashes with something else in the diary.');

  if (lesson) {
    await moveLesson(db, lesson.id, request.date, request.start_minutes);
    await addAssistantNotice(
      db,
      `Moved ${name} from ${shortDayTitle(lesson.date)}, ${clock(lesson.startMinutes)} to ${when}`
    );
  } else {
    await createLesson(db, {
      ...slot,
      uid: request.lesson_uid,
      type: request.type ?? settings.defaultLessonType,
      pickupLocation: student.pickupAddress,
      status: 'scheduled',
    });
    await addAssistantNotice(db, `Booked ${name}, ${when} (${slot.durationMinutes} min)`);
  }
  return { status: 'applied', message: null };
}

/** Carries out every waiting request, oldest first. Returns how many were dealt with. */
export async function applyLessonRequests(db: SQLiteDatabase, ownerId: string): Promise<number> {
  const { data, error } = await supabase
    .from('lesson_requests')
    .select(
      'id, action, student_uid, lesson_uid, date, start_minutes, duration_minutes, type, from_date, from_start_minutes'
    )
    .eq('owner_id', ownerId)
    .eq('status', 'pending')
    .order('created_at');
  if (error) throw new Error(`lesson requests: ${error.message}`);

  const requests = (data ?? []) as LessonRequest[];
  for (const request of requests) {
    const outcome = await applyLessonRequest(db, request);
    const { error: updateError } = await supabase
      .from('lesson_requests')
      .update({ ...outcome, resolved_at: new Date().toISOString() })
      .eq('id', request.id);
    if (updateError) throw new Error(`lesson requests: ${updateError.message}`);
  }
  return requests.length;
}

/** Drops old outcomes, and everything about pupils who no longer have access. */
export async function pruneLessonRequests(ownerId: string, invitedUids: string[]): Promise<void> {
  const old = await supabase
    .from('lesson_requests')
    .delete()
    .eq('owner_id', ownerId)
    .lt('resolved_at', new Date(Date.now() - KEEP_RESOLVED_MS).toISOString());
  if (old.error) throw new Error(`lesson requests: ${old.error.message}`);

  let removed = supabase.from('lesson_requests').delete().eq('owner_id', ownerId);
  if (invitedUids.length > 0) removed = removed.not('student_uid', 'in', `(${invitedUids.join(',')})`);
  const { error } = await removed;
  if (error) throw new Error(`lesson requests: ${error.message}`);
}

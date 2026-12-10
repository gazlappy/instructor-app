import { type SQLiteDatabase } from 'expo-sqlite';

import { getCloudSnapshotRows } from './queries';

import { supabase } from '@/lib/supabase';

type Row = Record<string, unknown>;

export interface CloudSnapshot {
  schools: Row[];
  instructors: Row[];
  skills: Row[];
  students: Row[];
  lessons: Row[];
  skill_progress: Row[];
  lesson_recaps: Row[];
  mock_test_results: Row[];
}

function parseJson(text: unknown, fallback: unknown): unknown {
  try {
    return typeof text === 'string' ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
}

/** The cloud's view of this device's data, shaped as cloud rows. */
export async function buildSnapshot(db: SQLiteDatabase): Promise<CloudSnapshot> {
  const local = await getCloudSnapshotRows(db);
  const skillUidById = new Map(local.skills.map((s) => [s.id, s.uid]));

  return {
    schools: [{ name: local.schoolName }],
    instructors: local.instructors,
    skills: local.skills.map(({ uid, category, name, sort }) => ({ uid, category, name, sort })),
    students: local.students.map((s) => ({ ...s, theory_passed: Boolean(s.theory_passed) })),
    lessons: local.lessons,
    skill_progress: local.progress,
    lesson_recaps: local.recaps.map((r) => ({
      lesson_uid: r.lesson_uid,
      student_uid: r.student_uid,
      note: r.note,
      created_at: r.created_at,
      skill_uids: (parseJson(r.skill_ids, []) as number[])
        .map((id) => skillUidById.get(id))
        .filter(Boolean),
    })),
    mock_test_results: local.mockTests.map((m) => ({ ...m, faults_json: parseJson(m.faults_json, []) })),
  };
}

/** Primary key of each cloud table, used to find rows deleted on this device. */
const KEYS: Record<keyof CloudSnapshot, string[]> = {
  schools: ['owner_id'],
  instructors: ['uid'],
  skills: ['uid'],
  students: ['uid'],
  lessons: ['uid'],
  skill_progress: ['student_uid', 'skill_uid'],
  lesson_recaps: ['lesson_uid'],
  mock_test_results: ['uid'],
};

const PUSH_ORDER: (keyof CloudSnapshot)[] = [
  'schools',
  'instructors',
  'skills',
  'students',
  'lessons',
  'skill_progress',
  'lesson_recaps',
  'mock_test_results',
];

const keyOf = (row: Row, cols: string[]) => cols.map((c) => String(row[c])).join('|');

/**
 * Makes the cloud match the snapshot for the signed-in owner: upserts every
 * row, then deletes the owner's cloud rows that no longer exist locally.
 */
export async function pushSnapshot(snapshot: CloudSnapshot, ownerId: string): Promise<void> {
  for (const table of PUSH_ORDER) {
    const cols = KEYS[table];
    const rows = snapshot[table].map((r) => ({ ...r, owner_id: ownerId }));

    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase
        .from(table)
        .upsert(rows.slice(i, i + 500), { onConflict: cols.join(',') });
      if (error) throw new Error(`${table}: ${error.message}`);
    }

    if (table === 'schools') continue;
    const { data: existing, error } = await supabase.from(table).select(cols.join(',')).eq('owner_id', ownerId);
    if (error) throw new Error(`${table}: ${error.message}`);

    const keep = new Set(rows.map((r) => keyOf(r, cols)));
    const stale = ((existing ?? []) as unknown as Row[]).filter((r) => !keep.has(keyOf(r, cols)));
    if (stale.length === 0) continue;

    if (cols.length === 1) {
      const ids = stale.map((r) => r[cols[0]] as string);
      for (let i = 0; i < ids.length; i += 200) {
        const { error: delError } = await supabase.from(table).delete().in(cols[0], ids.slice(i, i + 200));
        if (delError) throw new Error(`${table}: ${delError.message}`);
      }
    } else {
      for (const r of stale) {
        let query = supabase.from(table).delete();
        for (const c of cols) query = query.eq(c, r[c] as string);
        const { error: delError } = await query;
        if (delError) throw new Error(`${table}: ${delError.message}`);
      }
    }
  }

  // Pupils write their own theory practice; it goes when their access does.
  const invited = snapshot.students.map((s) => s.uid as string);
  let cleanup = supabase.from('pupil_theory_attempts').delete().eq('owner_id', ownerId);
  if (invited.length > 0) cleanup = cleanup.not('student_uid', 'in', `(${invited.join(',')})`);
  const { error: cleanupError } = await cleanup;
  if (cleanupError) throw new Error(`pupil_theory_attempts: ${cleanupError.message}`);
}

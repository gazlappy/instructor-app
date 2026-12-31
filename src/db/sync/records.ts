import { type SQLiteDatabase } from 'expo-sqlite';

import { DEVICE_SETTINGS } from '../schema';
import { type Data, type Diary, type DiaryRecord, keyOf, type Kind, sameData, type Value } from './merge';

/** How each kind of record is stored. Parents come before children. */
interface Table {
  kind: Kind;
  table: string;
  columns: string[];
  /** Fields holding another record's uid, and the column holding its row id. */
  refs: { field: string; column: string; kind: Kind }[];
}

export const TABLES: Table[] = [
  { kind: 'instructor', table: 'instructors', columns: ['name', 'color', 'phone', 'email', 'archived'], refs: [] },
  { kind: 'skill', table: 'skills', columns: ['category', 'name', 'sort'], refs: [] },
  {
    kind: 'student',
    table: 'students',
    columns: [
      'first_name', 'last_name', 'phone', 'email', 'pickup_address', 'date_of_birth', 'licence_number',
      'transmission', 'theory_passed', 'theory_test_date', 'test_date', 'test_centre', 'emergency_contact',
      'pupil_email', 'status', 'notes', 'created_at',
    ],
    refs: [{ field: 'instructor', column: 'instructor_id', kind: 'instructor' }],
  },
  {
    kind: 'lesson',
    table: 'lessons',
    columns: [
      'date', 'start_minutes', 'duration_minutes', 'type', 'pickup_location', 'notes', 'status',
      'cancellation_reason', 'test_minutes', 'created_at',
    ],
    refs: [
      { field: 'student', column: 'student_id', kind: 'student' },
      { field: 'instructor', column: 'instructor_id', kind: 'instructor' },
    ],
  },
  {
    kind: 'recap',
    table: 'lesson_recaps',
    columns: ['note', 'created_at'],
    refs: [{ field: 'lesson', column: 'lesson_id', kind: 'lesson' }],
  },
  {
    kind: 'progress',
    table: 'skill_progress',
    columns: ['level', 'updated_at'],
    refs: [
      { field: 'student', column: 'student_id', kind: 'student' },
      { field: 'skill', column: 'skill_id', kind: 'skill' },
    ],
  },
  {
    kind: 'theory',
    table: 'theory_attempts',
    columns: ['score', 'total', 'taken_at', 'mode', 'topic', 'wrong_json'],
    refs: [{ field: 'student', column: 'student_id', kind: 'student' }],
  },
  {
    kind: 'mock',
    table: 'mock_test_results',
    columns: ['taken_at', 'result', 'driving_faults', 'serious_faults', 'dangerous_faults', 'faults_json', 'notes'],
    refs: [{ field: 'student', column: 'student_id', kind: 'student' }],
  },
  { kind: 'setting', table: 'settings', columns: ['value'], refs: [] },
];

const KINDS = new Set<string>(TABLES.map((t) => t.kind));

/** Text Postgres can store: no NUL characters and no broken emoji. */
function clean(value: unknown): Value {
  if (typeof value !== 'string') return (value ?? null) as Value;
  return value
    .replaceAll('\0', '')
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (c) => (c.length === 2 ? c : '\uFFFD'));
}

function parseList(text: unknown): unknown[] {
  try {
    const list: unknown = JSON.parse(String(text));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export interface Mark {
  changedAt: number;
  rev: number;
  force: boolean;
}

export async function readMarks(db: SQLiteDatabase): Promise<Map<string, Mark>> {
  const rows = await db.getAllAsync<{ kind: Kind; uid: string; changed_at: number; rev: number; force: number }>(
    'SELECT kind, uid, changed_at, rev, force FROM sync_changes'
  );
  return new Map(rows.map((r) => [keyOf(r), { changedAt: r.changed_at, rev: r.rev, force: r.force === 1 }]));
}

/** The diary as this device last had it from the cloud. */
export async function readBase(db: SQLiteDatabase): Promise<Diary> {
  const rows = await db.getAllAsync<{
    kind: Kind; uid: string; data: string | null; deleted: number; cause: string | null; changed_at: number;
  }>('SELECT kind, uid, data, deleted, cause, changed_at FROM sync_records');
  return new Map(
    rows.map((r) => [
      keyOf(r),
      {
        kind: r.kind,
        uid: r.uid,
        data: r.data === null ? null : (JSON.parse(r.data) as Data),
        deleted: r.deleted === 1,
        cause: r.cause,
        changedAt: r.changed_at,
      },
    ])
  );
}

export async function writeBase(db: SQLiteDatabase, records: Iterable<DiaryRecord>): Promise<void> {
  const rows = [...records].map((r) => ({
    kind: r.kind,
    uid: r.uid,
    // The cloud keeps a deleted record's details for a while; this device has no use for them.
    data: r.deleted || !r.data ? null : JSON.stringify(r.data),
    deleted: r.deleted ? 1 : 0,
    cause: r.cause,
    changedAt: r.changedAt,
  }));
  if (rows.length === 0) return;
  // One statement, however many records: the rest of the app waits while this runs.
  await db.runAsync(
    `INSERT INTO sync_records (kind, uid, data, deleted, cause, changed_at)
     SELECT value ->> 'kind', value ->> 'uid', value ->> 'data', value ->> 'deleted', value ->> 'cause',
            value ->> 'changedAt'
     FROM json_each(?) WHERE true
     ON CONFLICT (kind, uid) DO UPDATE SET data = excluded.data, deleted = excluded.deleted,
       cause = excluded.cause, changed_at = excluded.changed_at`,
    JSON.stringify(rows)
  );
}

export async function writeMarks(db: SQLiteDatabase, records: DiaryRecord[]): Promise<void> {
  await db.runAsync('DELETE FROM sync_changes');
  if (records.length === 0) return;
  await db.runAsync(
    `INSERT INTO sync_changes (kind, uid, changed_at, force)
     SELECT value ->> 'kind', value ->> 'uid', value ->> 'changedAt', value ->> 'force' FROM json_each(?)`,
    JSON.stringify(records.map((r) => ({ kind: r.kind, uid: r.uid, changedAt: r.changedAt, force: r.force ? 1 : 0 })))
  );
}

/** The rows as they are, without comparing them with anything. */
export async function readRows(
  db: SQLiteDatabase
): Promise<{ records: Diary; ids: Map<string, number>; loose: Set<string> }> {
  const records: Diary = new Map();
  const ids = new Map<string, number>();
  const uids = new Map<string, string>();
  const loose = new Set<string>();

  for (const { kind, table, columns, refs } of TABLES) {
    const uidColumn = kind === 'setting' ? 'key' : 'uid';
    const picked = [
      `${uidColumn} AS _uid`,
      ...(['recap', 'progress', 'setting'].includes(kind) ? [] : ['id AS _id']),
      ...(kind === 'recap' ? ['skill_ids AS _skills'] : []),
      ...refs.map((r) => `${r.column} AS _ref_${r.field}`),
      ...columns,
    ];
    const where =
      kind === 'setting' ? `WHERE key NOT IN (${DEVICE_SETTINGS.map((k) => `'${k}'`).join(', ')})` : '';
    const rows = await db.getAllAsync<Record<string, string | number | null>>(
      `SELECT ${picked.join(', ')} FROM ${table} ${where}`
    );
    for (const row of rows) {
      const uid = row._uid as string;
      const key = keyOf({ kind, uid });
      if (row._id !== undefined) {
        ids.set(key, row._id as number);
        uids.set(`${kind}:${row._id}`, uid);
      }
      const data: Data = {};
      for (const { field, kind: parent } of refs) {
        const id = row[`_ref_${field}`];
        data[field] = id === null ? null : (uids.get(`${parent}:${id}`) ?? null);
      }
      for (const column of columns) data[column] = clean(row[column]);
      if (kind === 'recap') {
        // Row ids, or the uid itself where the skill isn't on this device.
        const listed = parseList(row._skills);
        if (listed.some((v) => typeof v === 'string')) loose.add(key);
        const skills = listed.map((v) => (typeof v === 'string' ? v : uids.get(`skill:${v}`)));
        data.skills = [...new Set(skills.filter((v) => v !== undefined))].sort();
      }
      records.set(key, { kind, uid, data, deleted: false, cause: null, changedAt: 0 });
    }
  }
  return { records, ids, loose };
}

export interface LocalDiary {
  /** This device's version of every record, including the ones deleted on it. */
  local: Diary;
  /** Exactly the rows that are there now. */
  rows: Diary;
  ids: Map<string, number>;
  /** Recaps naming a skill by uid, because it was deleted from this device. */
  loose: Set<string>;
}

export async function readLocal(db: SQLiteDatabase, base: Diary, marks: Map<string, Mark>): Promise<LocalDiary> {
  const { records: rows, ids, loose } = await readRows(db);
  const local: Diary = new Map();

  for (const [key, row] of rows) {
    const b = base.get(key);
    const mark = marks.get(key);
    if (b && !b.deleted && !mark) {
      // Not changed here. It can still differ, by a field this version of the app has only just learnt of.
      local.set(key, b);
      continue;
    }
    const record: DiaryRecord = {
      ...row,
      // Fields a newer version of the app added go back untouched.
      data: b?.data ? { ...b.data, ...row.data } : row.data,
      cause: b && !b.deleted && b.data?.student === null && row.data?.student === null ? b.cause : null,
      changedAt: mark?.changedAt ?? b?.changedAt ?? 0,
    };
    if (mark?.force) record.force = true;
    local.set(key, record);
  }

  /** Deleted here, and known to be: a row that is missing with no mark was lost, not deleted. */
  const deletedHere = (key: string) => {
    const b = base.get(key);
    return Boolean(b && !b.deleted && !rows.has(key) && marks.has(key));
  };
  const causeOf = (data: Data | null): string | null => {
    for (const kind of ['student', 'lesson', 'skill'] as const) {
      const uid = data?.[kind];
      if (typeof uid === 'string' && deletedHere(`${kind}:${uid}`)) return `${kind}:${uid}`;
    }
    return null;
  };

  for (const [key, b] of base) {
    if (rows.has(key)) {
      const record = local.get(key)!;
      if (b.kind === 'theory' && record.data?.student === null && b.data?.student) {
        record.cause = causeOf({ student: b.data.student });
      }
      continue;
    }
    if (!deletedHere(key)) {
      local.set(key, b);
      continue;
    }
    const mark = marks.get(key)!;
    local.set(key, {
      ...b,
      deleted: true,
      cause: mark.force ? null : causeOf(b.data),
      changedAt: mark.changedAt,
      ...(mark.force ? { force: true } : {}),
    });
  }
  return { local, rows, ids, loose };
}

/** Makes the tables hold `target` and returns how many rows that took. Ones that match are left alone. */
export async function writeRows(
  db: SQLiteDatabase,
  target: Diary,
  { rows, ids, loose }: Omit<LocalDiary, 'local'>
): Promise<number> {
  const idOf = new Map(ids);
  let written = 0;

  for (const { kind, table, columns, refs } of TABLES) {
    for (const [key, record] of target) {
      if (record.kind !== kind || record.deleted || !record.data) continue;
      const { data, uid } = record;
      const row = rows.get(key);
      const relink =
        loose.has(key) && Array.isArray(data.skills) && data.skills.some((s) => idOf.has(`skill:${s}`));
      if (row && !relink && sameData({ ...data, ...row.data }, data)) continue;
      written++;

      const values = new Map<string, string | number | null>();
      for (const { field, column, kind: parent } of refs) {
        const parentUid = data[field];
        const id = typeof parentUid === 'string' ? idOf.get(`${parent}:${parentUid}`) : null;
        if (id === undefined) throw new Error(`${key} refers to ${parent} ${String(parentUid)}, which is missing.`);
        values.set(column, id);
      }
      for (const column of columns) {
        const value = data[column];
        if (value !== undefined && !Array.isArray(value)) values.set(column, value);
      }
      if (kind === 'recap') {
        const skills = Array.isArray(data.skills) ? data.skills : [];
        values.set('skill_ids', JSON.stringify(skills.map((s) => idOf.get(`skill:${s}`) ?? s)));
      }

      const uidColumn = kind === 'setting' ? 'key' : 'uid';
      const names = [...values.keys()];
      if (row) {
        await db.runAsync(
          `UPDATE ${table} SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE ${uidColumn} = ?`,
          ...values.values(),
          uid
        );
      } else {
        const result = await db.runAsync(
          `INSERT INTO ${table} (${uidColumn}, ${names.join(', ')}) VALUES (?${', ?'.repeat(names.length)})`,
          uid,
          ...values.values()
        );
        idOf.set(key, result.lastInsertRowId);
      }
    }
  }

  for (const { kind, table } of [...TABLES].reverse()) {
    for (const [key, row] of rows) {
      if (row.kind !== kind || target.get(key)?.deleted === false) continue;
      written++;
      await db.runAsync(`DELETE FROM ${table} WHERE ${kind === 'setting' ? 'key' : 'uid'} = ?`, row.uid);
    }
  }
  return written;
}

/** Records of kinds this version of the app doesn't know are kept in the base and otherwise left alone. */
export const isKnownKind = (kind: string): boolean => KINDS.has(kind);

import { type SQLiteDatabase } from 'expo-sqlite';

import {
  type Conflict, type Data, type Diary, type DiaryRecord, keyOf, type Kind, QUIET, sameRecord, type Value,
} from './merge';
import { readRows } from './records';

import { formatMinutes, shortDayTitle } from '@/lib/dates';

/**
 * Messages for the instructor, kept as settings so that every device shows them until they are
 * dismissed on one. They hold private details, but settings never reach pupils or helpers.
 */
export interface Notice {
  key: string;
  from: 'assistant' | 'sync';
  at: number;
  lines: string[];
}

const PREFIX = 'notice:';

export async function listNotices(db: SQLiteDatabase): Promise<Notice[]> {
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    `SELECT key, value FROM settings WHERE substr(key, 1, ${PREFIX.length}) = ?`,
    PREFIX
  );
  const notices: Notice[] = [];
  for (const { key, value } of rows) {
    try {
      const { from, at, lines } = JSON.parse(value) as Omit<Notice, 'key'>;
      if (Array.isArray(lines)) notices.push({ key, from, at, lines: lines.map(String) });
    } catch {}
  }
  return notices.sort((a, b) => a.at - b.at);
}

export async function addNotice(
  db: SQLiteDatabase,
  id: string,
  from: Notice['from'],
  lines: string[]
): Promise<void> {
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    PREFIX + id,
    JSON.stringify({ from, at: Date.now(), lines })
  );
}

export async function dismissNotices(db: SQLiteDatabase, keys: string[]): Promise<void> {
  for (const key of keys) await db.runAsync('DELETE FROM settings WHERE key = ?', key);
}

const FIELD_LABELS: Record<string, string> = {
  first_name: 'first name',
  last_name: 'last name',
  pickup_address: 'pickup address',
  pickup_location: 'pickup',
  date_of_birth: 'date of birth',
  licence_number: 'licence number',
  theory_passed: 'theory passed',
  theory_test_date: 'theory test date',
  test_date: 'test date',
  test_centre: 'test centre',
  emergency_contact: 'emergency contact',
  pupil_email: 'pupil app email',
  start_minutes: 'start time',
  duration_minutes: 'length in minutes',
  test_minutes: 'test time',
  cancellation_reason: 'cancellation reason',
  skills: 'skills covered',
};

const KIND_LABELS: Record<DiaryRecord['kind'], string> = {
  instructor: 'Instructor',
  skill: 'Skill',
  student: 'Pupil',
  lesson: 'Lesson',
  recap: 'Lesson recap',
  progress: 'Progress',
  theory: 'Theory practice',
  mock: 'Mock test',
  setting: 'Setting',
};

const text = (value: Value | undefined): string => (typeof value === 'string' ? value : '');

function describe(record: DiaryRecord, diary: Diary): string {
  const data = record.data ?? {};
  const student = (d: Data) => {
    const s = diary.get(`student:${text(d.student)}`)?.data;
    return s ? `${text(s.first_name)} ${text(s.last_name)}`.trim() : 'a pupil';
  };
  const lesson = (d: Data) =>
    `${student(d)}, ${shortDayTitle(text(d.date))}, ${formatMinutes(Number(d.start_minutes))}`;
  const name = (() => {
    switch (record.kind) {
      case 'student':
        return `${text(data.first_name)} ${text(data.last_name)}`.trim();
      case 'lesson':
        return lesson(data);
      case 'recap': {
        const of = diary.get(`lesson:${text(data.lesson)}`)?.data;
        return of ? lesson(of) : '';
      }
      case 'progress':
        return `${student(data)}, ${text(diary.get(`skill:${text(data.skill)}`)?.data?.name)}`;
      case 'theory':
      case 'mock':
        return student(data);
      case 'setting':
        return record.uid.replace(/([A-Z])/g, ' $1').toLowerCase();
      default:
        return text(data.name);
    }
  })();
  return `${KIND_LABELS[record.kind]}: ${name}`;
}

/** Lists are stored as JSON: lesson lengths, and block-booking deals. */
function settingText(value: string): string {
  try {
    const list: unknown = JSON.parse(value);
    if (!Array.isArray(list)) return value;
    const items = list.map((item) =>
      item && typeof item === 'object' ? `${item.hours} hours for ${item.price}` : String(item)
    );
    return items.join(', ') || 'none';
  } catch {
    return value;
  }
}

function show(field: string, value: Value, diary: Diary): string {
  if (value === null || value === '') return 'nothing';
  if (field === 'start_minutes' || field === 'test_minutes') return formatMinutes(Number(value));
  if (field === 'date') return shortDayTitle(String(value));
  if (field === 'theory_passed') return value ? 'yes' : 'no';
  if (field === 'student' || field === 'instructor') {
    const data = diary.get(`${field}:${String(value)}`)?.data;
    return data ? `${text(data.first_name ?? data.name)} ${text(data.last_name)}`.trim() : 'someone removed';
  }
  if (Array.isArray(value)) {
    return value.map((uid) => text(diary.get(`skill:${uid}`)?.data?.name)).filter(Boolean).join(', ') || 'nothing';
  }
  return `“${field === 'value' ? settingText(String(value)) : String(value)}”`;
}

/**
 * What the instructor should know about a merge: whatever was changed on two devices at once. In
 * full, since a version that lost may exist nowhere else.
 */
export function conflictLines(conflicts: Conflict[], diary: Diary): string[] {
  return conflicts
    .filter(({ record }) => !record.uid.startsWith(PREFIX))
    .map(({ record, fields }) =>
      fields
        ? `${describe(record, diary)}. Changed on two devices. ` +
          fields
            .map(
              (f) =>
                `Kept ${f.name === 'value' ? '' : `${FIELD_LABELS[f.name] ?? f.name} `}${show(f.name, f.kept, diary)}, ` +
                `not ${show(f.name, f.dropped, diary)}.`
            )
            .join(' ')
        : `${describe(record, diary)}. Deleted on one device but changed on another, so it was kept.`
    );
}

/** Lessons booked on different devices that turn out to overlap. */
export function clashLines(base: Diary, local: Diary, remote: Diary, merged: Diary, today: string): string[] {
  const here: DiaryRecord[] = [];
  const there: DiaryRecord[] = [];
  for (const [key, record] of merged) {
    if (record.kind !== 'lesson' || record.deleted || record.data?.status !== 'scheduled') continue;
    if (text(record.data.date) < today) continue;
    const l = local.get(key);
    const r = remote.get(key);
    if (sameRecord(l, r)) continue;
    if (!sameRecord(l, base.get(key))) here.push(record);
    if (!sameRecord(r, base.get(key))) there.push(record);
  }
  const lines: string[] = [];
  for (const a of here) {
    for (const b of there) {
      const x = a.data!;
      const y = b.data!;
      if (a === b || x.date !== y.date || (x.instructor !== y.instructor && x.student !== y.student)) continue;
      const [xStart, yStart] = [Number(x.start_minutes), Number(y.start_minutes)];
      if (xStart < yStart + Number(y.duration_minutes) && yStart < xStart + Number(x.duration_minutes)) {
        lines.push(`${describe(a, merged)} overlaps ${describe(b, merged)}. They were booked on different devices.`);
      }
    }
  }
  return lines;
}

/**
 * Runs `write`, which saves a form over `fields` that another device changed while it was open, and
 * leaves a notice of what that replaced.
 */
export async function noteReplaced(
  tx: SQLiteDatabase,
  record: { kind: Kind; uid: string },
  fields: string[],
  write: () => Promise<unknown>
): Promise<void> {
  const before = (await readRows(tx)).records.get(keyOf(record))?.data;
  await write();
  const diary = (await readRows(tx)).records;
  const saved = diary.get(keyOf(record));
  const replaced = fields
    .filter((name) => !QUIET.has(name))
    .map((name) => ({ name, kept: saved?.data?.[name] ?? null, dropped: before?.[name] ?? null }));
  if (!saved || replaced.length === 0) return;
  const id = `${Date.now().toString(36)}-${record.uid}`;
  await addNotice(tx, id, 'sync', conflictLines([{ record: saved, fields: replaced }], diary));
}

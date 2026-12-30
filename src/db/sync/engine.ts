import { type SQLiteDatabase } from 'expo-sqlite';

import { exclusive } from '../exclusive';
import { applyLessonRequest, type LessonRequest, type RequestOutcome } from '../lesson-requests';
import { forgetCloudCopy, SKILL_SYLLABUS } from '../schema';
import { type Diary, type DiaryRecord, keyOf, mergeDiary, sameRecord } from './merge';
import { clashLines, conflictLines } from './notices';
import { isKnownKind, type Mark, readBase, readLocal, readMarks, writeBase, writeMarks, writeRows } from './records';

import { todayKey } from '@/lib/dates';

/** Two-way sync of the diary with the cloud. See docs/two-way-sync.md. */

export type PullReply =
  | { status: 'reset' }
  | { status: 'ok'; epoch: string | null; seq: number; publishedSeq?: number | null;
      /** Pupils left out when it was last published, because another account has published them. */
      heldBack?: number;
      /** Every push since the cursor, as '<device>:<push id>'. */
      pushes?: string[]; records: DiaryRecord[] };

export type PushReply =
  | { status: 'ok'; epoch: string; seq: number }
  | { status: 'stale' }
  | { status: 'reset' }
  | { status: 'requests' };

export interface Cloud {
  pull(epoch: string | null, cursor: number): Promise<PullReply>;
  push(
    epoch: string | null,
    cursor: number,
    device: string,
    changes: DiaryRecord[],
    outcomes?: (RequestOutcome & { id: string })[]
  ): Promise<PushReply>;
  /** Missing on a test copy, which must leave pupils and helpers alone. */
  live?: {
    publish(): Promise<void>;
    claim(device: string, cursor: number): Promise<LessonRequest[]>;
  };
}

export interface SyncOptions {
  owner: string;
  cloud: Cloud;
  /** Asked before a diary is first put in an account that has none. */
  mayStart: () => Promise<boolean>;
  /** Saves this device's diary before it is first merged with the cloud's. */
  keepBackup: () => Promise<void>;
  /** Something on this device changed, so screens should look again. */
  onChanged: () => Promise<void>;
}

export type SyncResult = {
  /** `empty`: no diary here or in the cloud. `confirm`: mayStart said no. */
  status: 'synced' | 'empty' | 'confirm' | 'other-account';
  /** The diary is safe, but something after it (publishing, a helper's booking) failed. */
  warning?: unknown;
};

interface State {
  device: string;
  generation: number;
  owner: string | null;
  epoch: string | null;
  cursor: number;
  /** The pushes whose fate isn't known (PendingPush[]), as JSON. */
  pushes: string;
}

interface PendingPush {
  id: string;
  sent: DiaryRecord[];
}

const MAX_ATTEMPTS = 8;
/** Far more than can be in doubt at once. */
const MAX_PUSHES = 20;

async function readState(db: SQLiteDatabase): Promise<State> {
  const state = await db.getFirstAsync<State>(
    'SELECT device, generation, owner, epoch, cursor, pushes FROM sync_state WHERE id = 1'
  );
  if (!state) throw new Error('The sync tables are missing.');
  return state;
}

export async function getDeviceId(db: SQLiteDatabase): Promise<string> {
  return (await readState(db)).device;
}

/** The account whose diary this device holds, or null if it has never synced. */
export async function getLinkedOwner(db: SQLiteDatabase): Promise<string | null> {
  return (await readState(db)).owner;
}

/** True when the device holds nothing of its own, so it can simply be filled from the cloud. */
export async function isBlank(db: SQLiteDatabase): Promise<boolean> {
  const row = await db.getFirstAsync<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM students) + (SELECT COUNT(*) FROM lessons)
       + (SELECT COUNT(*) FROM theory_attempts) AS n`
  );
  return (row?.n ?? 0) === 0;
}

export async function syncDiary(db: SQLiteDatabase, options: SyncOptions): Promise<SyncResult> {
  const { owner, cloud } = options;
  let requestsTried = false;
  let warning: unknown;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const state = await readState(db);
    if (state.owner && state.owner !== owner) return { status: 'other-account' };

    const pulled = await cloud.pull(state.epoch, state.cursor);
    if (pulled.status === 'reset') {
      await exclusive(db, async (tx) => {
        if ((await readState(tx)).generation === state.generation) await forgetCloudCopy(tx);
      });
      continue;
    }
    if (!state.owner) {
      const blank = await isBlank(db);
      if (pulled.epoch === null) {
        if (blank) return { status: 'empty' };
        if (!(await options.mayStart())) return { status: 'confirm' };
      } else if (!blank || (await readMarks(db)).size > 0) {
        await options.keepBackup();
      }
    }

    const applied = await exclusive(db, (tx) => applyPull(tx, owner, state, pulled));
    if (!applied) continue;
    if (applied.written > 0) await options.onChanged();

    let { epoch, seq } = pulled;
    if (applied.outgoing.length > 0) {
      const pushed = await cloud.push(epoch, seq, `${state.device}:${applied.push}`, applied.outgoing);
      if (pushed.status !== 'ok') continue;
      ({ epoch, seq } = pushed);
      const kept = await exclusive(db, (tx) => confirmPush(tx, owner, state, pushed, applied.outgoing));
      // The device was erased or unlinked meanwhile.
      if (!kept) return { status: 'synced' };
    }

    if (cloud.live) {
      if (!requestsTried) {
        requestsTried = true;
        try {
          // What a helper asked for comes back with the next pull, like any other device's change.
          if (epoch && (await carryOutRequests(db, cloud, state.device, epoch, seq))) continue;
        } catch (error) {
          warning = error;
        }
      }
      const heldBack = pulled.heldBack ?? 0;
      if ((pulled.publishedSeq ?? -1) < seq || heldBack > 0) {
        try {
          await cloud.live.publish();
        } catch (error) {
          warning ??= error;
        }
      }
      if (heldBack > 0) {
        warning ??= new Error(
          `${heldBack === 1 ? 'One pupil' : `${heldBack} pupils`} can’t see their lessons, because another account still shares them. Remove their pupil app access there.`
        );
      }
    }
    return { status: 'synced', warning };
  }
  throw new Error('Another device keeps changing the diary. This will be tried again shortly.');
}

async function applyPull(
  tx: SQLiteDatabase,
  owner: string,
  before: State,
  pulled: Extract<PullReply, { status: 'ok' }>
): Promise<{ outgoing: DiaryRecord[]; written: number; push: string } | null> {
  const state = await readState(tx);
  if (state.generation !== before.generation || state.cursor !== before.cursor) return null;
  const link = () =>
    tx.runAsync('UPDATE sync_state SET owner = ?, epoch = ?, cursor = ?', owner, pulled.epoch, pulled.seq);

  const push = Math.random().toString(36).slice(2);
  const marks = await readMarks(tx);
  if (state.owner && pulled.records.length === 0 && marks.size === 0) {
    if (pulled.seq !== state.cursor) await link();
    return { outgoing: [], written: 0, push };
  }

  const base = await readBase(tx);
  for (const [key, record] of base) if (!isKnownKind(record.kind)) base.delete(key);
  const remote: Diary = new Map(base);
  const pending = JSON.parse(state.pushes) as PendingPush[];
  const landed = pending.find((p) => pulled.pushes?.includes(`${state.device}:${p.id}`));
  if (landed) {
    // A push from here whose reply never arrived. What it sent is what the cloud had, whatever other
    // devices have made of it since. Going by the device alone would mistake what it pushed after
    // this copy of its database was made, if one is put back.
    for (const record of landed.sent) if (isKnownKind(record.kind)) base.set(keyOf(record), record);
  } else {
    // What was being restored hasn't reached the cloud yet, so it still wins.
    for (const record of pending.flatMap((p) => p.sent)) {
      const mark = marks.get(keyOf(record));
      if (mark && record.force) mark.force = true;
    }
  }
  for (const record of pulled.records) {
    if (!isKnownKind(record.kind)) continue;
    remote.set(keyOf(record), record);
  }

  const first = !state.owner && pulled.epoch !== null;
  // A device can be set up (prices, skills, instructors) before it has any pupils.
  const blank = first && marks.size === 0 && (await isBlank(tx));
  const theirs = first && !blank ? await pairByName(tx, remote, marks) : undefined;
  const { local, ...tables } = await readLocal(tx, base, marks);

  let merged: Diary;
  if (blank) {
    merged = remote;
  } else {
    const result = mergeDiary(base, local, remote, { theirs, first });
    merged = result.merged;
    const lines = [
      ...conflictLines(result.conflicts, merged),
      ...clashLines(base, local, remote, merged, todayKey()),
    ];
    if (lines.length > 0) {
      const now = Date.now();
      const notice: DiaryRecord = {
        kind: 'setting',
        uid: `notice:${now.toString(36)}-${state.device}`,
        data: { value: JSON.stringify({ from: 'sync', at: now, lines }) },
        deleted: false,
        cause: null,
        changedAt: now,
      };
      merged.set(keyOf(notice), notice);
    }
  }

  const written = await writeRows(tx, merged, tables);
  const outgoing = [...merged.values()].filter((r) => {
    const theirs = remote.get(keyOf(r));
    // Deleted there along with something else but here outright: it must not come back with that.
    const outright = r.deleted && !r.cause && theirs?.deleted && theirs.cause;
    return outright || !sameRecord(r, theirs);
  });
  // The triggers have just marked every row written above; only what the cloud lacks still counts.
  // Whether something is being restored goes with the push: once that lands, it is done.
  await writeMarks(tx, outgoing.map((r) => ({ ...r, force: false })));
  if (pulled.epoch !== null) {
    await writeBase(tx, pulled.records);
    await link();
  }
  // An earlier push can still arrive only while the cloud hasn't moved on.
  const inDoubt = pulled.seq === state.cursor ? pending : [];
  const last = inDoubt.at(-1);
  // Sending the same again, as when there is no signal: only one of the two can land.
  if (last && outgoing.length > 0 && JSON.stringify(last.sent) === JSON.stringify(outgoing)) {
    return { outgoing, written, push: last.id };
  }
  if (outgoing.length > 0) inDoubt.push({ id: push, sent: outgoing });
  await tx.runAsync('UPDATE sync_state SET pushes = ?', JSON.stringify(inDoubt.slice(-MAX_PUSHES)));
  return { outgoing, written, push };
}

async function confirmPush(
  tx: SQLiteDatabase,
  owner: string,
  before: State,
  pushed: { epoch: string; seq: number },
  sent: DiaryRecord[]
): Promise<boolean> {
  if ((await readState(tx)).generation !== before.generation) return false;
  await writeBase(tx, sent);
  const keys = JSON.stringify(sent.map(({ kind, uid }) => ({ kind, uid })));
  const isSent = "(kind, uid) IN (SELECT value ->> 'kind', value ->> 'uid' FROM json_each(?))";
  // A record changed again while it was being sent has a higher `rev`, and stays marked.
  await tx.runAsync(`DELETE FROM sync_changes WHERE rev = 1 AND ${isSent}`, keys);
  await tx.runAsync(
    "UPDATE sync_state SET owner = ?, epoch = ?, cursor = ?, pushes = '[]'",
    owner,
    pushed.epoch,
    pushed.seq
  );
  return true;
}

/**
 * Works out what a helper's requests do to the diary and sends that with their outcomes, in one
 * push, before anything is written here. Nobody is told a lesson is booked unless it is.
 */
async function carryOutRequests(
  db: SQLiteDatabase,
  cloud: Cloud,
  device: string,
  epoch: string,
  seq: number
): Promise<boolean> {
  const as = `${device}:requests`;
  const requests = (await cloud.live?.claim(as, seq)) ?? [];
  if (requests.length === 0) return false;

  const { changes, outcomes } = await exclusive<{
    changes: DiaryRecord[];
    outcomes: (RequestOutcome & { id: string })[];
  }>(db, async (tx, undoAndReturn) => {
    const base = await readBase(tx);
    const { local: earlier } = await readLocal(tx, base, await readMarks(tx));
    const results: (RequestOutcome & { id: string })[] = [];
    for (const request of requests) results.push({ id: request.id, ...(await applyLessonRequest(tx, request)) });
    const { local: later } = await readLocal(tx, base, await readMarks(tx));
    return undoAndReturn({
      changes: [...later.values()].filter((r) => !sameRecord(r, earlier.get(keyOf(r)))),
      outcomes: results,
    });
  });
  return (await cloud.push(epoch, seq, as, changes, outcomes)).status === 'ok';
}

/**
 * On a first sync, gives this device's skills and instructors the cloud's ids where they are plainly
 * the same, and drops the starter rows every new device has. Returns the records to take from the
 * cloud as they are. Moves the entries in `marks` along with the ids: the triggers' own marks for
 * this would make every row look newly changed.
 */
async function pairByName(tx: SQLiteDatabase, remote: Diary, marks: Map<string, Mark>): Promise<Set<string>> {
  const theirs = new Set<string>();
  const moveMark = (from: string, to: string) => {
    const mark = marks.get(from);
    if (mark) marks.set(to, mark);
    marks.delete(from);
  };
  const starters = new Set(SKILL_SYLLABUS.flatMap(([category, names]) => names.map((n) => `${category}\n${n}`)));

  for (const { kind, table, name, unused, isStarter } of [
    {
      kind: 'skill' as const,
      table: 'skills',
      name: (r: Record<string, unknown>) => `${r.category}\n${r.name}`,
      unused: `NOT EXISTS (SELECT 1 FROM skill_progress p WHERE p.skill_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM lesson_recaps r,
          json_each(CASE WHEN json_valid(r.skill_ids) THEN r.skill_ids ELSE '[]' END) j WHERE j.value = t.id)`,
      isStarter: (r: Record<string, unknown>) => starters.has(`${r.category}\n${r.name}`),
    },
    {
      kind: 'instructor' as const,
      table: 'instructors',
      name: (r: Record<string, unknown>) => String(r.name),
      unused: `NOT EXISTS (SELECT 1 FROM students s WHERE s.instructor_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM lessons l WHERE l.instructor_id = t.id)`,
      isStarter: (r: Record<string, unknown>) => r.name === 'Me' && !r.phone && !r.email,
    },
  ]) {
    const rows = await tx.getAllAsync<Record<string, unknown> & { id: number; uid: string; unused: number }>(
      `SELECT t.*, ${unused} AS unused FROM ${table} t ORDER BY id`
    );
    const here = new Set(rows.map((r) => r.uid));
    const cloud = [...remote.values()].filter((r) => r.kind === kind && !r.deleted && r.data);
    const free = cloud.filter((r) => !here.has(r.uid));
    const pair = async (row: { id: number; uid: string }, match: DiaryRecord) => {
      free.splice(free.indexOf(match), 1);
      await tx.runAsync(`UPDATE ${table} SET uid = ? WHERE id = ?`, match.uid, row.id);
      moveMark(keyOf({ kind, uid: row.uid }), keyOf(match));
    };

    const unmatched: typeof rows = [];
    for (const row of rows) {
      // An id the cloud knows, even as deleted, is already settled.
      if (remote.has(keyOf({ kind, uid: row.uid }))) continue;
      const match = free.find((r) => name(r.data!) === name(row));
      if (match) {
        await pair(row, match);
        // An instructor's phone and email may differ, and are merged.
        if (kind === 'skill') theirs.add(keyOf(match));
      } else {
        unmatched.push(row);
      }
    }
    for (const row of unmatched) {
      if (!isStarter(row) || cloud.length === 0) continue;
      if (row.unused === 1 && !marks.has(keyOf({ kind, uid: row.uid }))) {
        await tx.runAsync(`DELETE FROM ${table} WHERE id = ?`, row.id);
      } else if (kind === 'instructor' && cloud.length === 1 && free.length === 1) {
        theirs.add(keyOf(free[0]));
        await pair(row, free[0]);
      }
    }
  }
  const uid = `(SELECT uid FROM students WHERE id = student_id) || ':' || (SELECT uid FROM skills WHERE id = skill_id)`;
  const moved = await tx.getAllAsync<{ was: string; now: string }>(
    `SELECT uid AS was, ${uid} AS now FROM skill_progress WHERE uid IS NOT ${uid}`
  );
  await tx.execAsync(`UPDATE skill_progress SET uid = ${uid} WHERE uid IS NOT ${uid}`);
  for (const { was, now } of moved) moveMark(`progress:${was}`, `progress:${now}`);
  return theirs;
}

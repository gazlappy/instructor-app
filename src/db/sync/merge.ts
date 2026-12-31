/**
 * The three-way merge behind two-way sync (docs/two-way-sync.md). Pure: no database, no network.
 *
 * `base` is the diary as this device last had it from the cloud, `local` as it is on this device,
 * and `remote` as it is in the cloud now.
 */

export type Value = string | number | null | string[];
export type Data = Record<string, Value>;

export type Kind =
  | 'instructor' | 'skill' | 'student' | 'lesson' | 'recap' | 'progress' | 'theory' | 'mock' | 'setting';

export interface DiaryRecord {
  kind: Kind;
  uid: string;
  /** A deleted record keeps its data for a while, so another device's change can bring it back. */
  data: Data | null;
  deleted: boolean;
  /** 'student:<uid>' and so on, when the record went (or lost its link) because that one did. */
  cause: string | null;
  /** When it was last changed, in ms. 0 = unknown, but before this device kept track. */
  changedAt: number;
  /** Local only: put there by a restore, so it wins whatever the cloud has. */
  force?: boolean;
}

export type Diary = Map<string, DiaryRecord>;

export const keyOf = (r: { kind: string; uid: string }) => `${r.kind}:${r.uid}`;

/** The records each kind belongs to. Optional ones are unlinked, not deleted, along with the parent. */
export const PARENTS: Record<Kind, { field: string; kind: Kind; optional?: boolean }[]> = {
  instructor: [],
  skill: [],
  student: [{ field: 'instructor', kind: 'instructor' }],
  lesson: [
    { field: 'student', kind: 'student' },
    { field: 'instructor', kind: 'instructor' },
  ],
  recap: [{ field: 'lesson', kind: 'lesson' }],
  progress: [
    { field: 'student', kind: 'student' },
    { field: 'skill', kind: 'skill' },
  ],
  theory: [{ field: 'student', kind: 'student', optional: true }],
  mock: [{ field: 'student', kind: 'student' }],
  setting: [],
};

/** Fields that only make sense together, so they are never taken from two devices. */
const GROUPS: Partial<Record<Kind, string[][]>> = {
  lesson: [
    ['date', 'start_minutes', 'duration_minutes', 'test_minutes'],
    ['status', 'cancellation_reason'],
  ],
  progress: [['level', 'updated_at']],
};

/** Differences not worth telling anyone about. */
export const QUIET = new Set(['sort', 'created_at', 'updated_at', 'color']);

export interface Conflict {
  record: DiaryRecord;
  /** The fields that were changed on both devices, or null when one deleted what the other changed. */
  fields: { name: string; kept: Value; dropped: Value }[] | null;
}

export interface MergeOptions {
  /** Records to take from the cloud whatever this device has (paired on a first sync). */
  theirs?: Set<string>;
  /** This device and the cloud have never been compared, so there is no base to go by. */
  first?: boolean;
}

export interface MergeResult {
  merged: Diary;
  conflicts: Conflict[];
}

const same = (a: Value | undefined, b: Value | undefined): boolean =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((v, i) => v === b[i])
    : (a ?? null) === (b ?? null);

export function sameData(a: Data | null, b: Data | null): boolean {
  if (!a || !b) return a === b;
  return Object.keys({ ...a, ...b }).every((name) => same(a[name], b[name]));
}

/** Whether two versions of a record come to the same thing. Deleted ones do, whatever they held. */
export function sameRecord(a: DiaryRecord | undefined, b: DiaryRecord | undefined): boolean {
  const aGone = !a || a.deleted;
  const bGone = !b || b.deleted;
  if (aGone || bGone) return aGone && bGone;
  return a.cause === b.cause && sameData(a.data, b.data);
}

function mergeFields(
  base: DiaryRecord | undefined,
  local: DiaryRecord,
  remote: DiaryRecord,
  conflicts: Conflict[]
): DiaryRecord {
  const b = base && !base.deleted ? base.data : null;
  const l = local.data ?? {};
  const r = remote.data ?? {};
  const data: Data = { ...r };
  const grouped = GROUPS[local.kind] ?? [];
  const names = Object.keys({ ...r, ...l });
  const groups = [...grouped, ...names.filter((n) => !grouped.some((g) => g.includes(n))).map((n) => [n])];
  const clashes: { name: string; kept: Value; dropped: Value }[] = [];
  let usedLocal = false;

  for (const group of groups) {
    if (group.every((n) => same(l[n], r[n]))) continue;
    const localChanged = !b || group.some((n) => !same(l[n], b[n]));
    const remoteChanged = !b || group.some((n) => !same(r[n], b[n]));
    let useLocal = localChanged && (!remoteChanged || local.changedAt > remote.changedAt);
    // Access that was taken away on either device stays away. Without a base, an empty email here may
    // only mean an old copy, from before the pupil was invited.
    if (group[0] === 'pupil_email' && localChanged && remoteChanged && !(l.pupil_email && r.pupil_email)) {
      useLocal = Boolean(b) && !l.pupil_email;
    }
    if (useLocal) {
      usedLocal = true;
      for (const n of group) data[n] = l[n] ?? null;
    }
    if (localChanged && remoteChanged) {
      for (const name of group) {
        if (QUIET.has(name) || same(l[name], r[name])) continue;
        clashes.push({
          name,
          kept: (useLocal ? l : r)[name] ?? null,
          dropped: (useLocal ? r : l)[name] ?? null,
        });
      }
    }
  }
  const merged: DiaryRecord = {
    kind: local.kind,
    uid: local.uid,
    data,
    deleted: false,
    cause: same(data.student, l.student) && !same(l.student, r.student) ? local.cause : remote.cause,
    changedAt: usedLocal ? Math.max(local.changedAt, remote.changedAt) : remote.changedAt,
  };
  if (clashes.length > 0) conflicts.push({ record: merged, fields: clashes });
  return merged;
}

export function mergeDiary(base: Diary, local: Diary, remote: Diary, options: MergeOptions = {}): MergeResult {
  const merged: Diary = new Map();
  const conflicts: Conflict[] = [];
  /** Records something was done to, on either device. */
  const changed = new Set<string>();
  const keys = new Set([...base.keys(), ...local.keys(), ...remote.keys()]);

  for (const key of keys) {
    const b = base.get(key);
    const l = local.get(key);
    const r = remote.get(key);
    const pick = (record: DiaryRecord | undefined) => {
      if (record) merged.set(key, record);
    };

    if (options.theirs?.has(key) && r) {
      pick(r);
      continue;
    }
    if (l?.force) {
      if (!sameRecord(l, r)) changed.add(key);
      pick(sameRecord(l, r) ? (r ?? l) : l);
      continue;
    }
    const localChanged = Boolean(l) && !sameRecord(l, b);
    const remoteChanged = Boolean(r) && !sameRecord(r, b);
    if (localChanged || remoteChanged) changed.add(key);

    if (!localChanged) {
      pick(r ?? l);
    } else if (!remoteChanged && b) {
      pick(l);
    } else if (!l || !r) {
      pick(l ?? r);
    } else if (l.deleted && r.deleted) {
      // Deleted outright on one device outranks going along with something else on the other.
      pick(r.cause && !l.cause ? l : r);
    } else if (l.deleted) {
      pick(r);
      if (!l.cause) conflicts.push({ record: r, fields: null });
    } else if (r.deleted) {
      // On a first sync only an edit made since the deletion counts.
      if (options.first && !b && l.changedAt <= r.changedAt) {
        pick(r);
        changed.delete(key);
      } else {
        pick(l);
        if (!r.cause) conflicts.push({ record: l, fields: null });
      }
    } else {
      pick(mergeFields(b, l, r, conflicts));
    }
  }

  repair(merged, { base, local, remote, changed, conflicts });
  return { merged, conflicts };
}

interface Sources {
  base: Diary;
  local: Diary;
  remote: Diary;
  changed: Set<string>;
  conflicts: Conflict[];
}

/** Makes the merged diary whole: nothing refers to a missing record, and what comes back comes back complete. */
function repair(merged: Diary, sources: Sources): void {
  const { base, local, remote, changed, conflicts } = sources;
  const lastData = (key: string): Data | null =>
    merged.get(key)?.data ?? remote.get(key)?.data ?? base.get(key)?.data ?? local.get(key)?.data ?? null;
  const wasDeleted = (key: string) =>
    Boolean(local.get(key)?.deleted || remote.get(key)?.deleted || base.get(key)?.deleted);
  const alive = (key: string) => merged.get(key)?.deleted === false;

  const revive = (key: string): boolean => {
    const data = lastData(key);
    const record = merged.get(key) ?? remote.get(key) ?? base.get(key) ?? local.get(key);
    if (!data || !record) return false;
    const { force: _force, ...rest } = record;
    merged.set(key, { ...rest, data, deleted: false, cause: null });
    changed.add(key);
    return true;
  };

  // Each pass brings back or removes at least one record, or is the last.
  for (let settled = false; !settled; ) {
    settled = true;

    for (const [key, record] of [...merged]) {
      if (record.deleted || !record.data) continue;
      for (const parent of PARENTS[record.kind]) {
        const uid = record.data[parent.field];
        if (typeof uid !== 'string') continue;
        const parentKey = keyOf({ kind: parent.kind, uid });
        if (alive(parentKey)) continue;
        settled = false;
        if (parent.kind === 'instructor') {
          if (revive(parentKey)) break;
          const substitute = [...merged.values()]
            .filter((r) => r.kind === 'instructor' && !r.deleted)
            .map((r) => r.uid)
            .sort()[0];
          if (substitute) {
            merged.set(key, { ...record, data: { ...record.data, instructor: substitute } });
            break;
          }
        } else if (parent.optional) {
          merged.set(key, { ...record, data: { ...record.data, [parent.field]: null }, cause: parentKey });
          break;
        } else if (changed.has(key) && revive(parentKey)) {
          const back = merged.get(parentKey);
          if (back && !conflicts.some((c) => keyOf(c.record) === parentKey)) {
            conflicts.push({ record: back, fields: null });
          }
          break;
        }
        merged.set(key, { ...record, deleted: true, cause: parentKey });
        break;
      }
    }

    // Whatever went only because a record did returns with it.
    for (const [key, record] of [...merged]) {
      const cause = record.cause ?? null;
      if (!cause || !alive(cause)) continue;
      // The cause may have come back earlier, and only now the other record this one needs.
      const needs = PARENTS[record.kind].map((p) => `${p.kind}:${lastData(key)?.[p.field]}`);
      if (![cause, ...needs].some(wasDeleted)) continue;
      if (!record.deleted) {
        if (record.kind === 'theory' && record.data && record.data.student === null) {
          merged.set(key, {
            ...record,
            data: { ...record.data, student: cause.slice(cause.indexOf(':') + 1) },
            cause: null,
          });
          changed.add(key);
          settled = false;
        }
        continue;
      }
      const data = lastData(key);
      if (!data) continue;
      const whole = PARENTS[record.kind].every((p) => {
        const uid = data[p.field];
        return p.optional || typeof uid !== 'string' || p.kind === 'instructor' || alive(keyOf({ kind: p.kind, uid }));
      });
      if (whole && revive(key)) settled = false;
    }
  }
}

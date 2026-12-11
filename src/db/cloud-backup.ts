import { type Backup } from './backup';

import { supabase } from '@/lib/supabase';

/** How long each kind of slot is kept before the app prunes it. */
const KEEP_HOURLY_MS = 48 * 60 * 60 * 1000;
const KEEP_DAILY_MS = 90 * 24 * 60 * 60 * 1000;

export interface CloudBackupInfo {
  slot: string;
  savedAt: string;
  schemaVersion: number;
  studentCount: number;
  lessonCount: number;
}

interface InfoRow {
  slot: string;
  saved_at: string;
  schema_version: number;
  student_count: number;
  lesson_count: number;
}

const toInfo = (row: InfoRow): CloudBackupInfo => ({
  slot: row.slot,
  savedAt: row.saved_at,
  schemaVersion: row.schema_version,
  studentCount: row.student_count,
  lessonCount: row.lesson_count,
});

/** True when the device holds anything worth keeping. An empty device is never uploaded. */
export function backupHasRecords(backup: Backup): boolean {
  return (backup.tables.students?.length ?? 0) + (backup.tables.lessons?.length ?? 0) > 0;
}

/** Content identity of a backup, ignoring when it was taken. */
export function backupFingerprint(backup: Backup): string {
  return JSON.stringify(backup.tables);
}

/**
 * Saves the backup into this hour's and today's slot, then prunes old slots.
 * Earlier hours and days are never touched, so a mistake can be undone from them.
 */
export async function uploadBackup(backup: Backup, ownerId: string): Promise<void> {
  const now = new Date();
  const iso = now.toISOString();
  const base = {
    owner_id: ownerId,
    saved_at: iso,
    schema_version: backup.schemaVersion,
    student_count: backup.tables.students?.length ?? 0,
    lesson_count: backup.tables.lessons?.length ?? 0,
    data: backup,
  };
  const { error } = await supabase.from('instructor_backups').upsert(
    [
      { ...base, slot: `hour:${iso.slice(0, 13)}` },
      { ...base, slot: `day:${iso.slice(0, 10)}` },
    ],
    { onConflict: 'owner_id,slot' }
  );
  if (error) throw new Error(`backup: ${error.message}`);

  for (const [prefix, keepMs] of [
    ['hour:', KEEP_HOURLY_MS],
    ['day:', KEEP_DAILY_MS],
  ] as const) {
    const { error: pruneError } = await supabase
      .from('instructor_backups')
      .delete()
      .eq('owner_id', ownerId)
      .like('slot', `${prefix}%`)
      .lt('saved_at', new Date(now.getTime() - keepMs).toISOString());
    if (pruneError) throw new Error(`backup: ${pruneError.message}`);
  }
}

/** Every saved backup, newest first. Hourly and daily slots holding the same save are merged. */
export async function listBackups(ownerId: string): Promise<CloudBackupInfo[]> {
  const { data, error } = await supabase
    .from('instructor_backups')
    .select('slot, saved_at, schema_version, student_count, lesson_count')
    .eq('owner_id', ownerId)
    .order('saved_at', { ascending: false });
  if (error) throw new Error(error.message);
  const seen = new Set<string>();
  const result: CloudBackupInfo[] = [];
  for (const row of (data ?? []) as InfoRow[]) {
    if (seen.has(row.saved_at)) continue;
    seen.add(row.saved_at);
    result.push(toInfo(row));
  }
  return result;
}

export async function fetchBackup(ownerId: string, slot: string): Promise<unknown> {
  const { data, error } = await supabase
    .from('instructor_backups')
    .select('data')
    .eq('owner_id', ownerId)
    .eq('slot', slot)
    .single();
  if (error) throw new Error(error.message);
  return (data as { data: unknown }).data;
}

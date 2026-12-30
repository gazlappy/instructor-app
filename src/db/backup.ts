import { type SQLiteDatabase } from 'expo-sqlite';

import { exclusive } from './exclusive';

/**
 * Full-database backup as portable JSON. Tables are listed in FK-safe
 * insert order (parents before children); restore wipes in reverse.
 */
const BACKUP_TABLES = [
  'instructors',
  'skills',
  'students',
  'lessons',
  'lesson_recaps',
  'skill_progress',
  'theory_attempts',
  'mock_test_results',
  'settings',
] as const;

type BackupTable = (typeof BACKUP_TABLES)[number];
type Row = Record<string, string | number | null>;

export interface Backup {
  app: 'instructor-app';
  schemaVersion: number;
  exportedAt: string;
  tables: Record<BackupTable, Row[]>;
}

export async function createBackup(db: SQLiteDatabase): Promise<Backup> {
  const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const tables = {} as Record<BackupTable, Row[]>;
  for (const table of BACKUP_TABLES) {
    tables[table] = await db.getAllAsync<Row>(`SELECT * FROM ${table}`);
  }
  return {
    app: 'instructor-app',
    schemaVersion: version?.user_version ?? 0,
    exportedAt: new Date().toISOString(),
    tables,
  };
}

/** Throws with a human-readable message if `parsed` isn't one of our backups. */
export function validateBackup(parsed: unknown, currentSchemaVersion: number): Backup {
  const backup = parsed as Backup;
  if (!backup || typeof backup !== 'object' || backup.app !== 'instructor-app' || !backup.tables) {
    throw new Error('This file is not an Instructor App backup.');
  }
  if (backup.schemaVersion > currentSchemaVersion) {
    throw new Error('This backup was made by a newer version of the app. Update the app first.');
  }
  for (const table of BACKUP_TABLES) {
    if (backup.tables[table] !== undefined && !Array.isArray(backup.tables[table])) {
      throw new Error('This backup file looks damaged.');
    }
  }
  return backup;
}

/** What tells a row apart in a backup from before rows had uids. Row ids are never reused. */
const IDENTITY: Partial<Record<BackupTable, string[]>> = {
  instructors: ['id', 'name'],
  skills: ['category', 'name'],
  students: ['id', 'created_at'],
  lessons: ['id', 'created_at'],
  mock_test_results: ['id', 'taken_at'],
};

/** Gives rows of an old backup the uids those records have on this device, so they stay the same records. */
async function withKnownUids(db: SQLiteDatabase, table: BackupTable, rows: Row[]): Promise<Row[]> {
  if (table === 'theory_attempts') {
    return rows.map((row) => (row.uid ? row : { ...row, uid: `t${row.id}-${row.taken_at}` }));
  }
  const columns = IDENTITY[table];
  if (!columns || rows.every((row) => row.uid)) return rows;
  const identity = (row: Row) => JSON.stringify(columns.map((c) => row[c]));
  const present = new Map((await db.getAllAsync<Row>(`SELECT * FROM ${table}`)).map((r) => [identity(r), r]));
  const taken = new Set(rows.map((row) => row.uid));
  return rows.map((row) => {
    const match = present.get(identity(row));
    if (row.uid || !match || taken.has(match.uid)) return row;
    taken.add(match.uid);
    return {
      ...row,
      uid: match.uid,
      // Such a backup can't say who was invited to the pupil app.
      ...(table === 'students' && !('pupil_email' in row) ? { pupil_email: match.pupil_email } : {}),
    };
  });
}

/**
 * Replaces everything in the database with the backup's contents. On a device that syncs, the
 * backup then replaces the diary on every device; on one that doesn't yet, it counts as older
 * than whatever the cloud holds. Rows may omit columns added since the backup was made, which
 * fall back to the schema defaults.
 */
export async function restoreBackup(db: SQLiteDatabase, backup: Backup): Promise<void> {
  await exclusive(db, async (tx) => {
    const rowsOf = new Map<BackupTable, Row[]>();
    for (const table of BACKUP_TABLES) {
      rowsOf.set(table, await withKnownUids(tx, table, backup.tables[table] ?? []));
    }
    for (const table of [...BACKUP_TABLES].reverse()) {
      await tx.runAsync(`DELETE FROM ${table}`);
    }
    for (const table of BACKUP_TABLES) {
      for (const row of rowsOf.get(table) ?? []) {
        // Column names come from the file, so only accept plain identifiers.
        const columns = Object.keys(row).filter((name) => /^[a-z_][a-z0-9_]*$/i.test(name));
        if (columns.length === 0) continue;
        await tx.runAsync(
          `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
          ...columns.map((column) => row[column])
        );
      }
    }
    // The app assumes at least one instructor exists (old backups might lack one).
    const instructor = await tx.getFirstAsync('SELECT id FROM instructors LIMIT 1');
    if (!instructor) {
      await tx.runAsync('INSERT INTO instructors (name, color) VALUES (?, ?)', 'Me', '#3c87f7');
    }
    // The triggers have marked everything that was deleted or put back.
    await tx.runAsync(
      `UPDATE sync_changes SET force = 1 WHERE (SELECT owner FROM sync_state) IS NOT NULL`
    );
    await tx.runAsync('DELETE FROM sync_changes WHERE (SELECT owner FROM sync_state) IS NULL');
  });
}

export async function getSchemaVersion(db: SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  return row?.user_version ?? 0;
}

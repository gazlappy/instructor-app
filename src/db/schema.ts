import { type SQLiteDatabase } from 'expo-sqlite';

export const DATABASE_NAME = 'instructor-app.db';

/**
 * Skills syllabus seeded on first launch, loosely based on the DVSA
 * "learning to drive" syllabus. Grouped by category.
 */
export const SKILL_SYLLABUS: [category: string, skills: string[]][] = [
  [
    'Basics',
    [
      'Cockpit checks & controls',
      'Moving away & stopping',
      'Safe road positioning',
      'Use of mirrors',
      'Signals',
      'Anticipation & planning',
    ],
  ],
  [
    'Junctions',
    [
      'Approaching junctions',
      'Emerging at junctions',
      'Crossroads',
      'Roundabouts',
      'Pedestrian crossings',
      'Dual carriageways',
    ],
  ],
  [
    'Manoeuvres',
    [
      'Parallel parking',
      'Bay parking',
      'Pull up on right & reverse',
      'Emergency stop',
      'Turn in the road',
    ],
  ],
  [
    'Independent driving',
    ['Following a sat nav', 'Following road signs'],
  ],
  [
    'Advanced',
    [
      'Rural roads',
      'Night driving',
      'Adverse weather',
      'Motorways',
      'Eco-safe driving',
    ],
  ],
];

export async function migrateDb(db: SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const version = row?.user_version ?? 0;
  await db.execAsync('PRAGMA foreign_keys = ON;');

  // Stamp the version after each step so an interrupted run resumes cleanly.
  const migrations = [
    migrateToV1,
    migrateToV2,
    migrateToV3,
    migrateToV4,
    migrateToV5,
    migrateToV6,
    migrateToV7,
    migrateToV8,
    migrateToV9,
    migrateToV10,
    migrateToV11,
  ];
  for (let v = version; v < migrations.length; v++) {
    await migrations[v](db);
    await db.execAsync(`PRAGMA user_version = ${v + 1}`);
  }

  // Safety net: these steps are pure CREATE TABLE IF NOT EXISTS, so re-running
  // them heals a database whose version was stamped ahead of its actual schema
  // (e.g. by an interrupted update).
  await migrateToV2(db);
  await migrateToV4(db);
  await createV6Tables(db);

  // ALTER TABLE ADD COLUMN is not idempotent, so the loop above cannot re-run
  // it to heal a database whose version got ahead of its actual columns. Add
  // any missing columns explicitly, which is safe to run on every launch.
  await ensureColumns(db, 'theory_attempts', [
    ['mode', "TEXT NOT NULL DEFAULT 'practice'"],
    ['topic', 'TEXT'],
    ['wrong_json', 'TEXT'],
  ]);
  await ensureColumns(db, 'lessons', [
    ['cancellation_reason', 'TEXT'],
    ['test_minutes', 'INTEGER'],
  ]);
  await ensureSyncIds(db);
  await ensureColumns(db, 'students', [
    ['date_of_birth', 'TEXT'],
    ['licence_number', 'TEXT'],
    ['transmission', "TEXT NOT NULL DEFAULT 'manual'"],
    ['theory_passed', 'INTEGER NOT NULL DEFAULT 0'],
    ['theory_test_date', 'TEXT'],
    ['test_centre', 'TEXT'],
    ['emergency_contact', 'TEXT'],
    ['pupil_email', 'TEXT'],
  ]);
  await ensureChangeTracking(db);
}

/** Adds any of `columns` that the table is missing. Idempotent — safe every launch. */
async function ensureColumns(
  db: SQLiteDatabase,
  table: string,
  columns: [name: string, definition: string][]
): Promise<void> {
  const info = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
  const existing = new Set(info.map((c) => c.name));
  for (const [name, definition] of columns) {
    if (!existing.has(name)) {
      await db.execAsync(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    }
  }
}

async function migrateToV1(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS instructors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      archived INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      instructor_id INTEGER NOT NULL REFERENCES instructors(id),
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      pickup_address TEXT,
      test_date TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS lessons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      instructor_id INTEGER NOT NULL REFERENCES instructors(id),
      date TEXT NOT NULL,
      start_minutes INTEGER NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 60,
      type TEXT NOT NULL DEFAULT 'lesson',
      pickup_location TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'scheduled',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_lessons_date ON lessons(date);
    CREATE INDEX IF NOT EXISTS idx_lessons_student ON lessons(student_id);

    CREATE TABLE IF NOT EXISTS skills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      sort INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS skill_progress (
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      skill_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
      level INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (student_id, skill_id)
    );
  `);

  let sort = 0;
  for (const [category, skills] of SKILL_SYLLABUS) {
    for (const name of skills) {
      await db.runAsync('INSERT INTO skills (category, name, sort) VALUES (?, ?, ?)', category, name, sort++);
    }
  }

  // A starter instructor so the app is usable immediately; rename in Settings.
  await db.runAsync('INSERT INTO instructors (name, color) VALUES (?, ?)', 'Me', '#3c87f7');
}

async function migrateToV2(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
}

async function migrateToV3(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    ALTER TABLE students ADD COLUMN date_of_birth TEXT;
    ALTER TABLE students ADD COLUMN licence_number TEXT;
    ALTER TABLE students ADD COLUMN transmission TEXT NOT NULL DEFAULT 'manual';
    ALTER TABLE students ADD COLUMN theory_passed INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE students ADD COLUMN theory_test_date TEXT;
    ALTER TABLE students ADD COLUMN test_centre TEXT;
    ALTER TABLE students ADD COLUMN emergency_contact TEXT;
  `);
}

async function migrateToV4(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS theory_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
      score INTEGER NOT NULL,
      total INTEGER NOT NULL,
      taken_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
  `);
}

async function migrateToV5(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    ALTER TABLE theory_attempts ADD COLUMN mode TEXT NOT NULL DEFAULT 'practice';
    ALTER TABLE theory_attempts ADD COLUMN topic TEXT;
  `);
}

/** Idempotent half of v6, re-run as a safety net (see migrateDb). */
async function createV6Tables(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS lesson_recaps (
      lesson_id INTEGER PRIMARY KEY REFERENCES lessons(id) ON DELETE CASCADE,
      note TEXT,
      skill_ids TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS mock_test_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      taken_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      result TEXT NOT NULL,
      driving_faults INTEGER NOT NULL DEFAULT 0,
      serious_faults INTEGER NOT NULL DEFAULT 0,
      dangerous_faults INTEGER NOT NULL DEFAULT 0,
      faults_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_mock_tests_student ON mock_test_results(student_id);
  `);
}

async function migrateToV6(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`ALTER TABLE lessons ADD COLUMN cancellation_reason TEXT;`);
  await createV6Tables(db);
}

/** Stores each attempt's wrong questions, so they can be reviewed later. */
async function migrateToV7(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`ALTER TABLE theory_attempts ADD COLUMN wrong_json TEXT;`);
}

/** Tables whose rows sync to the cloud, so each needs an ID that is unique across devices. */
const SYNCED_TABLES = ['instructors', 'students', 'lessons', 'skills', 'mock_test_results'] as const;

/**
 * Gives every synced row a random `uid`, now and on every future insert.
 * Idempotent, so it doubles as a safety net on each launch.
 */
async function ensureSyncIds(db: SQLiteDatabase): Promise<void> {
  for (const table of SYNCED_TABLES) {
    await ensureColumns(db, table, [['uid', 'TEXT']]);
    await db.execAsync(`
      UPDATE ${table} SET uid = lower(hex(randomblob(16))) WHERE uid IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_${table}_uid ON ${table}(uid);
      CREATE TRIGGER IF NOT EXISTS ${table}_uid AFTER INSERT ON ${table}
        WHEN NEW.uid IS NULL
        BEGIN
          UPDATE ${table} SET uid = lower(hex(randomblob(16))) WHERE rowid = NEW.rowid;
        END;
    `);
  }
}

/** Cross-device IDs for cloud sync. */
async function migrateToV8(db: SQLiteDatabase): Promise<void> {
  await ensureSyncIds(db);
}

/** The email a pupil signs in to the pupil app with; set when they are invited. */
async function migrateToV9(db: SQLiteDatabase): Promise<void> {
  await ensureColumns(db, 'students', [['pupil_email', 'TEXT']]);
}

/** Milliseconds since 1970, as Date.now() gives them. */
const SQL_NOW_MS = "CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER)";

/** Rows named after what they belong to, so two devices make the same one. */
const DERIVED_UIDS: Record<'skill_progress' | 'lesson_recaps', string> = {
  skill_progress:
    "(SELECT uid FROM students WHERE id = $.student_id) || ':' || (SELECT uid FROM skills WHERE id = $.skill_id)",
  lesson_recaps: '(SELECT uid FROM lessons WHERE id = $.lesson_id)',
};

/** Settings that belong to one device, not to the diary. */
export const DEVICE_SETTINGS = ['theme', 'assistantNotices'];

const TRACKED: [kind: string, table: string][] = [
  ['instructor', 'instructors'],
  ['skill', 'skills'],
  ['student', 'students'],
  ['lesson', 'lessons'],
  ['recap', 'lesson_recaps'],
  ['progress', 'skill_progress'],
  ['theory', 'theory_attempts'],
  ['mock', 'mock_test_results'],
  ['setting', 'settings'],
];

/**
 * The bookkeeping for two-way sync (docs/two-way-sync.md): a uid on every row, and triggers that
 * note each change in `sync_changes`. Idempotent, so it doubles as a safety net on each launch.
 */
async function ensureChangeTracking(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS sync_changes (
      kind TEXT NOT NULL,
      uid TEXT NOT NULL,
      changed_at INTEGER NOT NULL,
      rev INTEGER NOT NULL DEFAULT 1,
      force INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (kind, uid)
    );
    CREATE TABLE IF NOT EXISTS sync_records (
      kind TEXT NOT NULL,
      uid TEXT NOT NULL,
      data TEXT,
      deleted INTEGER NOT NULL DEFAULT 0,
      cause TEXT,
      changed_at INTEGER NOT NULL,
      PRIMARY KEY (kind, uid)
    );
    CREATE TABLE IF NOT EXISTS sync_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      device TEXT NOT NULL,
      generation INTEGER NOT NULL DEFAULT 0,
      owner TEXT,
      epoch TEXT,
      cursor INTEGER NOT NULL DEFAULT 0,
      pushes TEXT NOT NULL DEFAULT '[]'
    );
    INSERT OR IGNORE INTO sync_state (id, device) VALUES (1, lower(hex(randomblob(8))));
  `);

  // Attempts from before they had ids get the same one on every device that restored them.
  await ensureColumns(db, 'theory_attempts', [['uid', 'TEXT']]);
  await db.execAsync(`
    UPDATE theory_attempts SET uid = 't' || id || '-' || taken_at WHERE uid IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_theory_attempts_uid ON theory_attempts(uid);
    CREATE TRIGGER IF NOT EXISTS theory_attempts_uid AFTER INSERT ON theory_attempts
      WHEN NEW.uid IS NULL
      BEGIN
        UPDATE theory_attempts SET uid = lower(hex(randomblob(16))) WHERE rowid = NEW.rowid;
      END;
  `);
  for (const [table, uid] of Object.entries(DERIVED_UIDS)) {
    await ensureColumns(db, table, [['uid', 'TEXT']]);
    await db.execAsync(`
      UPDATE ${table} SET uid = ${uid.replaceAll('$', table)} WHERE uid IS NULL;
      CREATE INDEX IF NOT EXISTS idx_${table}_uid ON ${table}(uid);
      CREATE TRIGGER IF NOT EXISTS ${table}_uid AFTER INSERT ON ${table}
        WHEN NEW.uid IS NULL
        BEGIN
          UPDATE ${table} SET uid = ${uid.replaceAll('$', 'NEW')} WHERE rowid = NEW.rowid;
        END;
    `);
  }

  for (const [kind, table] of TRACKED) {
    const uid = kind === 'setting' ? 'key' : 'uid';
    for (const [event, row] of [
      ['INSERT', 'NEW'],
      ['UPDATE', 'NEW'],
      ['DELETE', 'OLD'],
    ]) {
      const skipped = DEVICE_SETTINGS.map((key) => `'${key}'`).join(', ');
      const when = `${row}.${uid} IS NOT NULL${kind === 'setting' ? ` AND ${row}.key NOT IN (${skipped})` : ''}`;
      await db.execAsync(`
        CREATE TRIGGER IF NOT EXISTS sync_${table}_${event.toLowerCase()} AFTER ${event} ON ${table}
          WHEN ${when}
          BEGIN
            INSERT INTO sync_changes (kind, uid, changed_at) VALUES ('${kind}', ${row}.${uid}, ${SQL_NOW_MS})
              ON CONFLICT (kind, uid) DO UPDATE SET changed_at = excluded.changed_at, rev = rev + 1;
          END;
      `);
    }
  }

  // A recap lists its skills by row id. A deleted skill may return under a new id, so leave its uid.
  await db.execAsync(`
    CREATE TRIGGER IF NOT EXISTS sync_skills_keep_in_recaps BEFORE DELETE ON skills
      BEGIN
        UPDATE lesson_recaps SET skill_ids = (
          SELECT json_group_array(CASE WHEN value = OLD.id THEN OLD.uid ELSE value END)
          FROM json_each(lesson_recaps.skill_ids)
        ) WHERE json_valid(skill_ids)
          AND EXISTS (SELECT 1 FROM json_each(lesson_recaps.skill_ids) WHERE value = OLD.id);
      END;
  `);
}

/** Two-way sync. */
async function migrateToV10(db: SQLiteDatabase): Promise<void> {
  await ensureChangeTracking(db);
}

/** When the test itself starts, for a driving test booked with a lesson before it. */
async function migrateToV11(db: SQLiteDatabase): Promise<void> {
  await ensureColumns(db, 'lessons', [['test_minutes', 'INTEGER']]);
  // Already sent by a device that updated first. Filling it in is no change of this device's, and must not
  // make one that is waiting look newer, so the trigger is away meanwhile.
  const sent = `(SELECT data ->> 'test_minutes' FROM sync_records r WHERE r.kind = 'lesson' AND r.uid = lessons.uid)`;
  await db.execAsync(`
    DROP TRIGGER IF EXISTS sync_lessons_update;
    UPDATE lessons SET test_minutes = ${sent} WHERE ${sent} IS NOT NULL;
  `);
  await ensureChangeTracking(db);
}

/**
 * Wipes this device's diary (keeps the skills syllabus), reseeds the starter instructor and
 * forgets the cloud copy, so nothing is deleted from it. Run inside exclusive().
 */
export async function eraseAllData(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    DELETE FROM lesson_recaps;
    DELETE FROM mock_test_results;
    DELETE FROM lessons;
    DELETE FROM skill_progress;
    DELETE FROM theory_attempts;
    DELETE FROM students;
    DELETE FROM instructors;
    DELETE FROM settings;
  `);
  await db.runAsync('INSERT INTO instructors (name, color) VALUES (?, ?)', 'Me', '#3c87f7');
  await forgetCloudCopy(db);
  await db.execAsync('DELETE FROM sync_changes');
}

/** Unlinks the device from its cloud diary, keeping what is on it. Run inside exclusive(). */
export async function forgetCloudCopy(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    DELETE FROM sync_records;
    UPDATE sync_state SET generation = generation + 1, owner = NULL, epoch = NULL, cursor = 0, pushes = '[]';
  `);
}

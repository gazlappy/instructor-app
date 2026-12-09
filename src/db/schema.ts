import { type SQLiteDatabase } from 'expo-sqlite';

export const DATABASE_NAME = 'instructor-app.db';

/**
 * Skills syllabus seeded on first launch, loosely based on the DVSA
 * "learning to drive" syllabus. Grouped by category.
 */
const SKILL_SYLLABUS: [category: string, skills: string[]][] = [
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
  await ensureColumns(db, 'lessons', [['cancellation_reason', 'TEXT']]);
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

/** Wipes every user record (keeps the skills syllabus) and reseeds the starter instructor. */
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
}

// Read-only API for a helper that can only send an API key (see docs/read-only-access.md).
//
//   GET /functions/v1/reader-api/<table>?<PostgREST query>     x-api-key: <key>
//
// It allows only the columns listed below, then signs in as the dedicated reader user, so
// row-level security decides which rows come back: without a data_readers grant, or without include_backups for
// instructor_backups, the answer is an empty list. It never uses the service-role key.
//
// Function secrets: READER_API_KEY, READER_EMAIL, READER_PASSWORD.
// Deploy with "Verify JWT" off: the x-api-key check below replaces it.

const PROJECT_URL = 'https://rqcpirygsctjngeozgtl.supabase.co';
// Publishable key: public by design.
const PUBLISHABLE_KEY = 'sb_publishable_xNlIOQBjaYpSyo7MM3j6DQ_59DuRp9Y';

// The only columns that can be read, filtered on or sorted by. Left out on purpose: students'
// date of birth, licence number, pickup address, phone and emails, and lessons' pickup point.
// A new column stays hidden until it is added here.
const COLUMNS: Record<string, string[]> = {
  schools: ['name'],
  instructors: ['uid', 'name', 'color'],
  students: [
    'uid', 'instructor_uid', 'first_name', 'last_name', 'transmission', 'theory_passed',
    'theory_test_date', 'test_date', 'test_centre', 'status',
  ],
  lessons: [
    'uid', 'student_uid', 'instructor_uid', 'date', 'start_minutes', 'duration_minutes', 'type',
    'status', 'cancellation_reason',
  ],
  skills: ['uid', 'category', 'name', 'sort'],
  skill_progress: ['student_uid', 'skill_uid', 'level', 'updated_at'],
  lesson_recaps: ['lesson_uid', 'student_uid', 'note', 'skill_uids', 'created_at'],
  mock_test_results: [
    'uid', 'student_uid', 'taken_at', 'result', 'driving_faults', 'serious_faults',
    'dangerous_faults', 'faults_json', 'notes',
  ],
  pupil_theory_attempts: [
    'id', 'student_uid', 'score', 'total', 'mode', 'topic', 'wrong_json', 'taken_at',
  ],
  // `data` is the whole diary, blocked details included; rows appear only with include_backups.
  instructor_backups: ['slot', 'saved_at', 'schema_version', 'student_count', 'lesson_count', 'data'],
};

const MIN_KEY_LENGTH = 32;
const REQUESTS_PER_MINUTE = 60;

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/** Compares digests in constant time, so neither the key nor its length leaks through timing. */
async function keyMatches(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// Per running instance, so approximate: a guard against runaway loops, not a quota.
let windowStart = 0;
let windowCount = 0;
function overLimit(): boolean {
  const now = Date.now();
  if (now - windowStart >= 60_000) {
    windowStart = now;
    windowCount = 0;
  }
  windowCount += 1;
  return windowCount > REQUESTS_PER_MINUTE;
}

let token: { value: string; expiresAt: number } | null = null;
let signingIn: Promise<string> | null = null;

async function signIn(): Promise<string> {
  const response = await fetch(`${PROJECT_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: Deno.env.get('READER_EMAIL'),
      password: Deno.env.get('READER_PASSWORD'),
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`reader sign-in failed (${response.status})`);
  }
  const session = await response.json();
  token = {
    value: session.access_token,
    expiresAt: Date.now() + (session.expires_in - 60) * 1000,
  };
  return token.value;
}

function accessToken(): Promise<string> {
  if (token && Date.now() < token.expiresAt) return Promise.resolve(token.value);
  signingIn ??= signIn().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

class BadQuery extends Error {}

/**
 * Rebuilds the query from the parts it recognises: plain column names in `select`, `order` and
 * filters, plus `limit` and `offset`. Everything else is refused (aliases, casts, embedded
 * tables, `and`/`or` groups), since any of them could name a blocked column.
 */
function safeQuery(table: string, params: URLSearchParams): string {
  const allowed = COLUMNS[table];
  const check = (column: string) => {
    if (!allowed.includes(column)) throw new BadQuery(`Not available on ${table}: ${column}`);
    return column;
  };
  for (const name of ['select', 'order', 'limit', 'offset']) {
    if (params.getAll(name).length > 1) throw new BadQuery(`Use ${name} only once.`);
  }

  const select = params.get('select')?.trim() || '*';
  const parts: [string, string][] = [
    ['select', (select === '*' ? allowed : select.split(',').map((c) => check(c.trim()))).join(',')],
  ];
  for (const [name, value] of params) {
    if (name === 'select') continue;
    if (name === 'order') {
      for (const term of value.split(',')) {
        const [column, ...modifiers] = term.split('.');
        check(column);
        if (!modifiers.every((m) => ['asc', 'desc', 'nullsfirst', 'nullslast'].includes(m))) {
          throw new BadQuery(`Can’t sort by ${term}`);
        }
      }
    } else if (name === 'limit' || name === 'offset') {
      if (!/^\d+$/.test(value)) throw new BadQuery(`${name} must be a whole number.`);
    } else {
      check(name);
    }
    parts.push([name, value]);
  }
  return `?${parts.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')}`;
}

async function read(table: string, search: string): Promise<Response> {
  return fetch(`${PROJECT_URL}/rest/v1/${table}${search}`, {
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${await accessToken()}` },
  });
}

Deno.serve(async (request: Request) => {
  const expected = Deno.env.get('READER_API_KEY') ?? '';
  if (
    expected.length < MIN_KEY_LENGTH ||
    !Deno.env.get('READER_EMAIL') ||
    !Deno.env.get('READER_PASSWORD')
  ) {
    return reply(500, { error: 'The function secrets are not set up.' });
  }
  if (!(await keyMatches(request.headers.get('x-api-key') ?? '', expected))) {
    return reply(401, { error: 'Missing or wrong x-api-key.' });
  }
  if (request.method !== 'GET') {
    return reply(405, { error: 'Read-only: use GET.' }, { Allow: 'GET' });
  }
  if (overLimit()) {
    return reply(429, { error: 'Too many requests. Wait a minute.' }, { 'Retry-After': '60' });
  }

  const url = new URL(request.url);
  const table = url.pathname.replace(/^(\/functions\/v1)?\/reader-api\/?/, '');
  if (!Object.hasOwn(COLUMNS, table)) {
    return reply(404, { error: 'Unknown table.', tables: Object.keys(COLUMNS) });
  }

  let query: string;
  try {
    query = safeQuery(table, url.searchParams);
  } catch (error) {
    if (!(error instanceof BadQuery)) throw error;
    return reply(400, { error: error.message, columns: COLUMNS[table] });
  }

  try {
    let response = await read(table, query);
    if (response.status === 401) {
      // The cached sign-in was revoked early (e.g. a password change): try a fresh one, once.
      await response.body?.cancel();
      token = null;
      response = await read(table, query);
    }
    // Table and status only: queries can carry pupils' details.
    console.log(`${table} ${response.status}`);
    return new Response(response.body, {
      status: response.status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error(`${table} ${error instanceof Error ? error.message : 'failed'}`);
    return reply(502, { error: 'Couldn’t reach the database as the reader user.' });
  }
});

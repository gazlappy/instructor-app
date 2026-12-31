// API for a helper that can only send an API key (see docs/read-only-access.md).
//
//   GET  /functions/v1/reader-api/<table>?<PostgREST query>     x-api-key: <key>
//   POST /functions/v1/reader-api/lesson_requests               x-api-key: <key>
//
// The POST asks for a lesson to be booked, moved, cancelled, marked or edited, or for a past one to
// be added. It changes nothing by itself: the database
// checks and queues it (request_lesson), and the instructor app applies it to the diary.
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
    'status', 'cancellation_reason', 'test_minutes',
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
  lesson_requests: [
    'id', 'action', 'student_uid', 'lesson_uid', 'date', 'start_minutes', 'duration_minutes',
    'type', 'test_minutes', 'reason', 'from_date', 'from_start_minutes', 'status', 'message', 'created_at', 'resolved_at',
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

/** Calls the database as the reader user; `body` makes it a POST. */
async function callDatabase(path: string, body?: unknown): Promise<Response> {
  const send = async () =>
    fetch(`${PROJECT_URL}/rest/v1/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        apikey: PUBLISHABLE_KEY,
        Authorization: `Bearer ${await accessToken()}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const response = await send();
  if (response.status !== 401) return response;
  // The cached sign-in was revoked early (e.g. a password change): try a fresh one, once.
  await response.body?.cancel();
  token = null;
  return send();
}

const REQUEST_FIELDS: Record<string, string[]> = {
  book: ['action', 'student_uid', 'date', 'start_time', 'duration_minutes', 'type', 'test_time'],
  record: ['action', 'student_uid', 'date', 'start_time', 'duration_minutes', 'type', 'test_time'],
  move: ['action', 'lesson_uid', 'date', 'start_time'],
  cancel: ['action', 'lesson_uid', 'reason'],
  complete: ['action', 'lesson_uid'],
  no_show: ['action', 'lesson_uid', 'reason'],
  edit: ['action', 'lesson_uid', 'duration_minutes', 'type', 'test_time'],
};

/** 24-hour HH:MM as minutes past midnight. */
function clockTime(name: string, value: unknown): number {
  const time = typeof value === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null;
  if (!time) throw new BadQuery(`${name} must be 24-hour HH:MM, such as 14:30.`);
  return Number(time[1]) * 60 + Number(time[2]);
}

/** Turns a request into request_lesson arguments; the database checks the values. */
function lessonRequest(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadQuery('Send a JSON object.');
  }
  const given = body as Record<string, unknown>;
  const action = given.action;
  if (typeof action !== 'string' || !Object.hasOwn(REQUEST_FIELDS, action)) {
    throw new BadQuery(`action must be one of: ${Object.keys(REQUEST_FIELDS).join(', ')}.`);
  }
  for (const name of Object.keys(given)) {
    if (!REQUEST_FIELDS[action].includes(name)) {
      throw new BadQuery(`${name} is not used with ${action}. Use: ${REQUEST_FIELDS[action].join(', ')}.`);
    }
  }
  const needed = REQUEST_FIELDS[action].filter((name) =>
    ['student_uid', 'lesson_uid', 'date'].includes(name)
  );
  for (const name of needed) {
    if (typeof given[name] !== 'string') throw new BadQuery(`${name} is needed, as text.`);
  }
  const test = given.test_time === undefined ? null : clockTime('test_time', given.test_time);
  let start: number | null = null;
  if (REQUEST_FIELDS[action].includes('start_time')) {
    // A driving test starts with an hour's lesson, unless told otherwise.
    start = given.start_time === undefined && test !== null ? test - 60 : clockTime('start_time', given.start_time);
  }
  const { duration_minutes: duration, type, reason } = given;
  if (duration !== undefined && !Number.isInteger(duration)) {
    throw new BadQuery('duration_minutes must be a whole number.');
  }
  if (type !== undefined && typeof type !== 'string') throw new BadQuery('type must be text.');
  if (reason !== undefined && typeof reason !== 'string') throw new BadQuery('reason must be text.');
  return {
    p_action: action,
    p_date: given.date ?? null,
    p_start_minutes: start,
    p_student_uid: given.student_uid ?? null,
    p_lesson_uid: given.lesson_uid ?? null,
    p_duration_minutes: duration ?? null,
    p_type: type ?? null,
    p_reason: reason ?? null,
    p_test_minutes: test,
  };
}

async function requestLesson(request: Request): Promise<Response> {
  let args: Record<string, unknown>;
  try {
    args = lessonRequest(await request.json());
  } catch (error) {
    return reply(400, { error: error instanceof BadQuery ? error.message : 'The body is not valid JSON.' });
  }
  const response = await callDatabase('rpc/request_lesson', args);
  console.log(`request_lesson ${response.status}`);
  const result = await response.json();
  if (!response.ok) return reply(response.status, { error: result.message ?? 'The request was refused.' });
  return reply(202, Object.fromEntries(COLUMNS.lesson_requests.map((column) => [column, result[column]])));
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
  if (overLimit()) {
    return reply(429, { error: 'Too many requests. Wait a minute.' }, { 'Retry-After': '60' });
  }

  const url = new URL(request.url);
  const table = url.pathname.replace(/^(\/functions\/v1)?\/reader-api\/?/, '');
  if (!Object.hasOwn(COLUMNS, table)) {
    return reply(404, { error: 'Unknown table.', tables: Object.keys(COLUMNS) });
  }
  if (request.method === 'POST' && table === 'lesson_requests') {
    try {
      return await requestLesson(request);
    } catch (error) {
      console.error(`request_lesson ${error instanceof Error ? error.message : 'failed'}`);
      return reply(502, { error: 'Couldn’t reach the database as the reader user.' });
    }
  }
  if (request.method !== 'GET') {
    return reply(
      405,
      { error: 'Use GET to read, or POST to lesson_requests to book or change a lesson.' },
      { Allow: table === 'lesson_requests' ? 'GET, POST' : 'GET' }
    );
  }

  let query: string;
  try {
    query = safeQuery(table, url.searchParams);
  } catch (error) {
    if (!(error instanceof BadQuery)) throw error;
    return reply(400, { error: error.message, columns: COLUMNS[table] });
  }

  try {
    const response = await callDatabase(`${table}${query}`);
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

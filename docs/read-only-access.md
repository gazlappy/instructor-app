# Read-only access to Instructor Pro data

How a helper (an assistant, an accountant, a second device's reporting tool) reads the
school's cloud data without being able to change anything. Nothing here is a secret:
the URL and publishable key are public by design, and the reader's password never goes
in this repo, in chat or in a note.

## How it works

The helper gets its **own Supabase user** (email and password). A row in the
`data_readers` table (`supabase/schema.sql`) links that user to the instructor's account.
Row-level security then lets it:

- **read** every row the instructor owns in the synced tables;
- **write nothing** — restrictive policies block insert, update and delete on every
  table, including rows under the reader's own id;
- **not read** `instructor_backups` (the full diary), unless the grant sets
  `include_backups` (see [Freshness](#freshness-what-is-and-isnt-there) for why you might).

It cannot see other instructors' data, the `data_readers` table itself, or any secret.
There is no service-role key involved anywhere.

## Setting it up (Bob, once)

1. **Apply the schema.** Supabase → SQL editor → paste all of `supabase/schema.sql` → Run.
   It is idempotent, so running it again is safe.
2. **Create the reader user.** Supabase → Authentication → Users → *Add user* →
   *Create new user*. Use an address that is not yours and not a pupil's (an alias you
   control is fine), generate a strong password, and tick *Auto Confirm User*.
   Put the email and password straight into the helper's credential vault — not in chat.
3. **Grant it.** SQL editor, with the two addresses filled in:

   ```sql
   insert into public.data_readers (reader_id, owner_id, include_backups, note)
   select r.id, o.id, false, 'Read-only assistant'
   from auth.users r, auth.users o
   where r.email = '<reader email>' and o.email = '<your instructor sign-in email>'
   on conflict (reader_id) do update
     set owner_id = excluded.owner_id, include_backups = excluded.include_backups;
   ```

   Check it with `select * from public.data_readers;` — one row, `include_backups = false`.
   To allow the full diary later, run the same statement with `true`.

## Revoking it

- **Stop access now:** `delete from public.data_readers where note = 'Read-only assistant';`
  The policies look the grant up on every query, so reads stop at once (the reader can
  still sign in, but sees nothing).
- **Remove it entirely:** Authentication → Users → the reader → *Delete user*. This also
  deletes its grant. Do this if the password may have leaked.
- **Pause backups only:** set `include_backups = false` on the row.

## For the helper: calling the API

Base URL: `https://rqcpirygsctjngeozgtl.supabase.co`
Publishable key (public; sent as the `apikey` header on every request):
`sb_publishable_xNlIOQBjaYpSyo7MM3j6DQ_59DuRp9Y`

### 1. Sign in → access token

```http
POST /auth/v1/token?grant_type=password
apikey: <publishable key>
Content-Type: application/json

{ "email": "<reader email>", "password": "<reader password>" }
```

The response has `access_token` (a JWT, valid about an hour — see `expires_in`) and a
`refresh_token`. Renew with `POST /auth/v1/token?grant_type=refresh_token` and body
`{ "refresh_token": "..." }` rather than signing in again each time.

### 2. Read with PostgREST

Every request carries both headers:

```http
apikey: <publishable key>
Authorization: Bearer <access_token>
```

Queries use PostgREST syntax under `/rest/v1/<table>`. Dates are text `YYYY-MM-DD`;
times are minutes past midnight (`start_minutes`, `duration_minutes`).

```http
# Lessons for January 2027, in diary order
GET /rest/v1/lessons?date=gte.2027-01-01&date=lte.2027-01-31&order=date,start_minutes

# Active pupils with their test dates
GET /rest/v1/students?status=eq.active&select=uid,first_name,last_name,test_date,test_centre,theory_passed

# One pupil's syllabus progress (level 0–5), and the skill names to go with it
GET /rest/v1/skill_progress?student_uid=eq.<uid>&select=skill_uid,level,updated_at
GET /rest/v1/skills?select=uid,category,name&order=sort

# A pupil's mock tests and lesson recaps, newest first
GET /rest/v1/mock_test_results?student_uid=eq.<uid>&order=taken_at.desc
GET /rest/v1/lesson_recaps?student_uid=eq.<uid>&order=created_at.desc

# Theory practice the pupil did on the pupil site
GET /rest/v1/pupil_theory_attempts?student_uid=eq.<uid>&order=taken_at.desc
```

There are no foreign keys between the cloud tables, so join in your own code by `uid`
(`lessons.student_uid` → `students.uid`, `skill_progress.skill_uid` → `skills.uid`).

Readable tables: `schools`, `instructors`, `students`, `lessons`, `skills`,
`skill_progress`, `lesson_recaps`, `mock_test_results`, `pupil_theory_attempts`, and
`instructor_backups` only when granted. Any write returns an error.

### The full diary (only with `include_backups`)

```http
# Newest backup, without its (large) contents
GET /rest/v1/instructor_backups?select=slot,saved_at,student_count,lesson_count&order=saved_at.desc&limit=1

# Its contents
GET /rest/v1/instructor_backups?slot=eq.<slot>&select=data
```

`data` is the app's own export: `data.tables.<table>` holds the device's SQLite rows for
`instructors`, `skills`, `students`, `lessons`, `lesson_recaps`, `skill_progress`,
`theory_attempts`, `mock_test_results` and `settings` (key/value) — keyed by local integer `id`s
(`lessons.student_id` → `students.id`), **including** the instructor's private
`notes` and every pupil, invited or not. Slots are `hour:YYYY-MM-DDTHH` and
`day:YYYY-MM-DD`.

### Rate limits

PostgREST reads have no app-level limit; keep it reasonable (a few requests a minute is
plenty). Supabase Auth limits sign-ins and token refreshes per IP — see Authentication →
Rate Limits in the dashboard — so cache the access token for its lifetime and refresh it,
don't sign in per request. Ask for only the columns you need; backup rows can be large.

## Freshness: what is and isn't there

The instructor app on Bob's device is the master copy. The cloud only changes while that
app is **open and signed in** with a connection:

- **Synced tables** are refreshed every 20 seconds when something changed, and rows
  deleted on the device are deleted from the cloud too.
- They hold only **invited pupils** — students given a pupil-app email on their page —
  plus those pupils' lessons, progress, recaps and mock tests. `instructors`, `skills` and
  `schools` are always there. Pupils who aren't invited, and the instructor's private notes
  (`students.notes`, `lessons.notes`), are **never** in these tables.
- **Backups** hold the whole diary, notes and uninvited pupils included, and are written
  within a minute of a change: one row for the current hour (kept 48 hours) and one for
  the day (kept 90 days). They are the only place the full diary exists off the device.
- While the app is closed, signed out or offline, nothing updates; changes made then
  arrive the next time it's open and online. A device with no students and no lessons
  never uploads anything, so a wiped browser can't empty the cloud.
- Empty results before Bob starts using the app are normal.

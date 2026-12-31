# Helper access to Instructor Pro data

How a helper (Bob's assistant Dev, for example) reads the school's cloud data and, if allowed,
books, moves, cancels, marks and edits lessons, and adds past ones. It can change nothing else. The URLs and publishable key here are public by design. The API key
and the reader's password are secrets: they never go in this repo, in chat or in a note.

## How it works

```
helper --x-api-key--> reader-api (Edge Function) --signs in as the reader user--> database
```

- **`reader-api`** (`supabase/functions/reader-api/index.ts`) checks the API key, and allows only
  the tables and columns in its `COLUMNS` list. The one thing it accepts besides `GET` is a
  `POST` to `lesson_requests`. The helper needs just
  one header.
- **The reader user** is a Supabase user of its own, whose password only the function holds.
- **`data_readers`** (`supabase/schema.sql`) links that user to the instructor's account.
  Row-level security then lets it read the rows that instructor owns, blocks every direct write,
  and hides `instructor_backups` (the full diary) unless the grant sets `include_backups`.
- **Changing lessons** (booking and moving only if the grant sets `can_book`; cancelling, marking
  completed or no-show, changing length or type, and adding past lessons only if it sets `can_edit`): the `POST` calls the database
  function `request_lesson`, which checks the request and queues it in `lesson_requests`. The
  instructor app does the work: whichever of Bob's devices syncs next checks for
  clashes, working hours and stale moves, changes the diary
  or refuses, records the outcome, and tells Bob in a banner on the Schedule. The helper can't
  delete lessons, change one that is no longer scheduled, or touch pupils' records.
  A device is only given kinds of request its version of the app knows, so after an update they
  wait until an updated device syncs.

The database decides which **rows** can be read and blocks writes, whatever the function does.
The function decides which **columns**: the reader user itself could read them all, so its
password must stay in the function's secrets and never go to the helper. The service-role key
is not used anywhere.

**Never available to the helper:** `students.date_of_birth`, `licence_number`,
`pickup_address`, `phone`, `email` and `pupil_email`, and `lessons.pickup_location`. To change
what it can see, edit `COLUMNS`, redeploy, and update the privacy notice to match.

## Setting it up (Bob, once)

1. **Apply the schema.** Supabase → SQL editor → paste all of `supabase/schema.sql` → Run.
   It is idempotent, so running it again is safe.
2. **Create the reader user.** Supabase → Authentication → Users → *Add user* →
   *Create new user*. Use an address that is not your sign-in and not a pupil's, generate a
   strong password, and tick *Auto Confirm User*. Keep the password for step 5.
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
4. **Make the API key.** In PowerShell; it goes to the clipboard without being shown:

   ```powershell
   $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') }) | Set-Clipboard
   ```

   Paste it into the helper's vault (for Dev, Muse's Secure Vault: an API key sent in the
   header `x-api-key`) and into step 5.
5. **Set the function's secrets.** Supabase → Edge Functions → Secrets: `READER_API_KEY`
   (from step 4, at least 32 characters), `READER_EMAIL` and `READER_PASSWORD` (from step 2).
6. **Deploy the function.** Supabase → Edge Functions → *Deploy a new function* → *Via Editor*.
   Name it exactly `reader-api`, replace the sample code with
   `supabase/functions/reader-api/index.ts`, and deploy. Then, in the function's *Settings*
   tab, turn **off** *Verify JWT with legacy secret* and save: the function checks `x-api-key` itself, and Supabase would
   otherwise refuse the helper first. (The CLI picks this up from `supabase/config.toml`.)

To check it, open `https://rqcpirygsctjngeozgtl.supabase.co/functions/v1/reader-api/skills`
in a browser. `Missing or wrong x-api-key.` is right. A message about a missing authorization
header or JWT means verification is still on; one about function secrets means step 5 isn't done.

## Revoking it

- **Stop access now:** `delete from public.data_readers where note = 'Read-only assistant';`
  The grant is looked up on every query, so reads come back empty at once.
- **Change the key** (if it may have leaked): repeat step 4 and replace `READER_API_KEY`.
  The old key stops working.
- **Remove it entirely:** delete the reader user (which deletes its grant), the `reader-api`
  function and its three secrets.

## Changing lessons: on and off

In the SQL editor. `can_book` is booking and moving; `can_edit` is cancelling, marking,
editing and adding past lessons. On:

```sql
update public.data_readers set can_book = true, can_edit = true where note = 'Read-only assistant';
```

Off, dropping anything still waiting:

```sql
update public.data_readers set can_book = false, can_edit = false where note = 'Read-only assistant';
delete from public.lesson_requests where status = 'pending';
```

Revoking the grant altogether deletes its requests too.

## Turning on the full diary

Run the grant in step 3 with `true` instead of `false`; `false` turns it off again. Backups
hold **every** pupil, the instructor's **private notes** and all the blocked details above. The
privacy notice (`src/pupil-app/privacy.tsx`) tells pupils the assistant isn't given any of
that, so change it first.

## For the helper: calling the API

Base URL: `https://rqcpirygsctjngeozgtl.supabase.co/functions/v1/reader-api`
Auth: the header `x-api-key: <key>` on every request. Nothing else is needed.

`GET /<table>?<query>` returns a JSON array. Queries use a subset of PostgREST syntax:

- `select=` plain column names, comma-separated; leave it out (or use `*`) for every allowed column
- `<column>=<operator>.<value>` filters, e.g. `date=gte.2027-01-01`; repeat for a range
- `order=<column>.desc`, `limit=` and `offset=`

Anything else — a blocked column, alias, cast, embedded table or `and`/`or` group — gets a 400
that lists the allowed columns. Dates are text
`YYYY-MM-DD`; times are minutes past midnight (`start_minutes`, and `test_minutes`, when a driving test
itself starts); `duration_minutes` is a length.

```http
# Lessons for January 2027, in diary order
GET /lessons?date=gte.2027-01-01&date=lte.2027-01-31&order=date,start_minutes

# Active pupils with their test dates
GET /students?status=eq.active&select=uid,first_name,last_name,test_date,test_centre,theory_passed

# One pupil's syllabus progress (level 0–5), and the skill names to go with it
GET /skill_progress?student_uid=eq.<uid>&select=skill_uid,level,updated_at
GET /skills?select=uid,category,name&order=sort

# A pupil's mock tests and lesson recaps, newest first
GET /mock_test_results?student_uid=eq.<uid>&order=taken_at.desc
GET /lesson_recaps?student_uid=eq.<uid>&order=created_at.desc

# Theory practice the pupil did on the pupil site
GET /pupil_theory_attempts?student_uid=eq.<uid>&order=taken_at.desc
```

### Booking and changing lessons

`POST /lesson_requests` with a JSON body. Dates are `YYYY-MM-DD`; `start_time` is 24-hour UK time.

```http
# Book. duration_minutes (15–240) and type (lesson, mock_test, driving_test) are optional and
# default to the app's settings.
POST /lesson_requests
{"action": "book", "student_uid": "<uid>", "date": "2027-01-12", "start_time": "14:30", "duration_minutes": 60}

# Book a driving test. test_time is when the test itself starts, often an odd time such as 09:07: never
# round it. Leave out start_time and duration_minutes and the booking starts an hour before the test and
# lasts two hours (here 08:07 to 10:07), which is how Bob does it. Working hours don't apply.
POST /lesson_requests
{"action": "book", "student_uid": "<uid>", "date": "2027-02-16", "type": "driving_test", "test_time": "09:07"}

# Add a lesson that has already happened, up to five years back. It goes in as completed. The rest is
# as for book, except that working hours don't matter and the pupil may have passed. It is rejected if
# the diary already has a lesson then, so check /lessons first. book is only for the future.
POST /lesson_requests
{"action": "record", "student_uid": "<uid>", "date": "2026-11-03", "start_time": "14:30", "duration_minutes": 60}

# Move an upcoming scheduled lesson. Its length and type stay the same.
POST /lesson_requests
{"action": "move", "lesson_uid": "<uid>", "date": "2027-01-13", "start_time": "10:00"}

# Cancel a scheduled lesson. reason is optional, up to 200 characters. THE PUPIL SEES IT in the pupil app.
POST /lesson_requests
{"action": "cancel", "lesson_uid": "<uid>", "reason": "Car in for repair"}

# Mark a scheduled lesson completed, or a no-show (reason optional), once it has started
POST /lesson_requests
{"action": "complete", "lesson_uid": "<uid>"}
{"action": "no_show", "lesson_uid": "<uid>", "reason": "Not at the pickup point"}

# Change a scheduled lesson's length, type or test time (one or more). Use move for its date or start.
# A test time must fall within the lesson, and moves along with it: if a test was booked to start at the
# test time itself, move the lesson an hour earlier, wait for that to be applied, then set test_time.
POST /lesson_requests
{"action": "edit", "lesson_uid": "<uid>", "duration_minutes": 90, "type": "mock_test"}
{"action": "edit", "lesson_uid": "<uid>", "type": "driving_test", "test_time": "09:07"}

# What became of it
GET /lesson_requests?id=eq.<id>&select=status,message
```

Cancelling, completing and no-show can't be undone through the API; Bob can put them right in the app. If a
lesson was moved or changed in the meantime, the request is rejected: read the lesson again first.
Wait for one request about a lesson to be `applied` before sending another about it.

**202 means queued, not done.** The answer holds the request's `id` and `status: "pending"`.
Check it again after about 30 seconds: `applied` means it is in the diary, `rejected` means it
isn't and `message` says why. It stays `pending` while Bob's app is closed, so say "waiting for
your app", never "booked" or "cancelled", until it is `applied`. Sending an identical request while one is
pending returns the same one. At most 20 can wait at once: send a long list of past lessons in batches. Outcomes are kept for 30 days.

There are no foreign keys between the cloud tables, so join in your own code by `uid`
(`lessons.student_uid` → `students.uid`, `skill_progress.skill_uid` → `skills.uid`).

Readable tables: `schools`, `instructors`, `students`, `lessons`, `skills`,
`skill_progress`, `lesson_recaps`, `mock_test_results`, `pupil_theory_attempts`, and
`instructor_backups` (an empty list unless granted), plus `lesson_requests`.

| Status | Meaning |
| --- | --- |
| 200 with `[]` | No matching rows, or the grant has been revoked |
| 202 | Request queued; not in the diary yet |
| 400 | A column or option that isn't allowed, or a bad value; the body says which |
| 401 | Missing or wrong `x-api-key` |
| 403 | Booking, or changing lessons, isn't switched on for this helper |
| 404 | Not one of the readable tables |
| 405 | Anything but `GET`, or `POST` to `lesson_requests` |
| 429 | Over the rate limit; wait a minute |
| 500 / 502 | Function secrets not set / the reader user couldn't sign in |

### The full diary (only with `include_backups`)

```http
# Newest backup, without its (large) contents
GET /instructor_backups?select=slot,saved_at,student_count,lesson_count&order=saved_at.desc&limit=1

# Its contents
GET /instructor_backups?slot=eq.<slot>&select=data
```

`data` is the app's own export: `data.tables.<table>` holds the device's SQLite rows for
`instructors`, `skills`, `students`, `lessons`, `lesson_recaps`, `skill_progress`,
`theory_attempts`, `mock_test_results` and `settings` (key/value) — keyed by local integer `id`s
(`lessons.student_id` → `students.id`), **including** the instructor's private
`notes` and every pupil's blocked details. Slots are `hour:YYYY-MM-DDTHH:<device>` and
`day:YYYY-MM-DD:<device>`; ones starting `test-` come from test copies of the app and are not the real diary.

### Rate limits

About 60 requests a minute; past that the function answers 429. (It counts per running
instance, so this is approximate.) Supabase returns at most 1,000 rows a request by default:
page with `limit` and `offset`. Ask only for the columns you need. The function logs the table and status of each request, never the query or results.

## Freshness: what is and isn't there

Bob's devices share one diary (`docs/two-way-sync.md`), kept in tables the helper can never read.
The tables below are a published copy, which changes only while one of Bob's devices has the app
**open and signed in** with a connection:

- **Synced tables** are refreshed within about 20 seconds of a change on that device, and rows
  deleted from the diary are deleted here too.
- They hold **every pupil** in the diary, invited to the pupil app or not, plus their lessons,
  progress, recaps and mock tests. `instructors`, `skills` and
  `schools` are always there. The instructor's private notes (`students.notes`,
  `lessons.notes`) are **never** in these tables.
- **Backups** hold the whole diary, notes included, and are written
  within a minute of a change: for each device, one row for the current hour (kept 48 hours) and one for
  the day (kept 90 days).
- While the app is closed, signed out or offline, nothing updates; changes made then
  arrive the next time it's open and online. A device with no students and no lessons
  never uploads anything, so a wiped browser can't empty the cloud.
- Empty results before Bob starts using the app are normal.

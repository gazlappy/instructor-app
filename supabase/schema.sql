-- Instructor Pro cloud schema (Supabase / Postgres).
--
-- The whole diary lives in diary_records, shared by the instructor's devices (docs/two-way-sync.md).
-- publish_diary() copies the part pupils may see into the tables below, which the pupil web app
-- reads. Row-level security enforces who sees what:
--   * an instructor (owner) reads and writes only rows they own;
--   * a pupil reads only rows linked to the student whose `pupil_email` matches
--     their signed-in email, and may add their own theory-practice attempts;
--   * a data reader (see data_readers below) reads one owner's rows and can change none of
--     them; with `can_book` it may ask for a lesson to be booked or moved, and with `can_edit`
--     cancelled, marked or edited, or a past one added (lesson_requests), which the instructor
--     app then checks and carries out.
--
-- Private instructor notes (students.notes, lessons.notes) never reach the pupil-readable
-- tables; they exist in the cloud only in diary_records and instructor_backups, which pupils
-- and data readers cannot read.
-- Idempotent: safe to run again after edits.

create table if not exists public.schools (
  owner_id uuid primary key default auth.uid() references auth.users on delete cascade,
  name text not null default ''
);

create table if not exists public.instructors (
  uid text primary key,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  color text not null
);

create table if not exists public.students (
  uid text primary key,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  instructor_uid text,
  first_name text not null,
  last_name text not null default '',
  phone text,
  email text,
  pickup_address text,
  date_of_birth text,
  licence_number text,
  transmission text not null default 'manual',
  theory_passed boolean not null default false,
  theory_test_date text,
  test_date text,
  test_centre text,
  status text not null default 'active',
  pupil_email text
);
create index if not exists students_owner_idx on public.students (owner_id);
create index if not exists students_pupil_email_idx on public.students (lower(pupil_email));

create table if not exists public.lessons (
  uid text primary key,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  student_uid text not null,
  instructor_uid text,
  date text not null,
  start_minutes integer not null,
  duration_minutes integer not null,
  type text not null,
  pickup_location text,
  status text not null,
  cancellation_reason text
);
-- When a driving test itself starts, in minutes past midnight.
alter table public.lessons add column if not exists test_minutes integer;
create index if not exists lessons_student_idx on public.lessons (student_uid);

create table if not exists public.skills (
  uid text primary key,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  category text not null,
  name text not null,
  sort integer not null
);

create table if not exists public.skill_progress (
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  student_uid text not null,
  skill_uid text not null,
  level integer not null,
  updated_at text not null,
  primary key (student_uid, skill_uid)
);

create table if not exists public.lesson_recaps (
  lesson_uid text primary key,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  student_uid text not null,
  note text,
  skill_uids jsonb not null default '[]',
  created_at text not null
);
create index if not exists lesson_recaps_student_idx on public.lesson_recaps (student_uid);

create table if not exists public.mock_test_results (
  uid text primary key,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  student_uid text not null,
  taken_at text not null,
  result text not null,
  driving_faults integer not null default 0,
  serious_faults integer not null default 0,
  dangerous_faults integer not null default 0,
  faults_json jsonb not null default '[]',
  notes text
);
create index if not exists mock_tests_student_idx on public.mock_test_results (student_uid);

-- Theory practice done by pupils in the pupil app (pupils write these).
create table if not exists public.pupil_theory_attempts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users on delete cascade,
  student_uid text not null,
  score integer not null,
  total integer not null,
  mode text not null,
  topic text,
  wrong_json jsonb,
  taken_at timestamptz not null default now()
);
create index if not exists pupil_attempts_student_idx on public.pupil_theory_attempts (student_uid);

-- Whole-device backups of the instructor app (every table, private notes included).
-- One row per hourly and daily slot ('hour:2026-12-11T10', 'day:2026-12-11'); the app
-- prunes old slots. Only the owner can read them: there is no pupil policy.
create table if not exists public.instructor_backups (
  owner_id uuid not null references auth.users on delete cascade,
  slot text not null,
  saved_at timestamptz not null default now(),
  schema_version integer not null,
  student_count integer not null,
  lesson_count integer not null,
  data jsonb not null,
  primary key (owner_id, slot)
);

-- The student records belonging to the signed-in pupil. Security definer so the
-- lookup itself is not blocked by the policies it is used in.
create or replace function public.my_student_uids()
returns setof text
language sql
stable
security definer
set search_path = public
as $$
  select uid from public.students
  where pupil_email is not null
    and lower(pupil_email) = lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

create or replace function public.my_school_owner_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select distinct owner_id from public.students
  where uid in (select public.my_student_uids());
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'schools', 'instructors', 'students', 'lessons', 'skills',
    'skill_progress', 'lesson_recaps', 'mock_test_results', 'pupil_theory_attempts',
    'instructor_backups'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format(
      'create policy owner_all on public.%I for all to authenticated
         using (owner_id = auth.uid()) with check (owner_id = auth.uid())', t);
  end loop;
end $$;

-- Pupil read access.
drop policy if exists pupil_read on public.students;
create policy pupil_read on public.students for select to authenticated
  using (uid in (select public.my_student_uids()));

drop policy if exists pupil_read on public.lessons;
create policy pupil_read on public.lessons for select to authenticated
  using (student_uid in (select public.my_student_uids()));

drop policy if exists pupil_read on public.skill_progress;
create policy pupil_read on public.skill_progress for select to authenticated
  using (student_uid in (select public.my_student_uids()));

drop policy if exists pupil_read on public.lesson_recaps;
create policy pupil_read on public.lesson_recaps for select to authenticated
  using (student_uid in (select public.my_student_uids()));

drop policy if exists pupil_read on public.mock_test_results;
create policy pupil_read on public.mock_test_results for select to authenticated
  using (student_uid in (select public.my_student_uids()));

drop policy if exists pupil_read on public.skills;
create policy pupil_read on public.skills for select to authenticated
  using (owner_id in (select public.my_school_owner_ids()));

drop policy if exists pupil_read on public.instructors;
create policy pupil_read on public.instructors for select to authenticated
  using (owner_id in (select public.my_school_owner_ids()));

drop policy if exists pupil_read on public.schools;
create policy pupil_read on public.schools for select to authenticated
  using (owner_id in (select public.my_school_owner_ids()));

-- Pupils read and add their own theory attempts, always under their school's owner.
drop policy if exists pupil_read on public.pupil_theory_attempts;
create policy pupil_read on public.pupil_theory_attempts for select to authenticated
  using (student_uid in (select public.my_student_uids()));

drop policy if exists pupil_insert on public.pupil_theory_attempts;
create policy pupil_insert on public.pupil_theory_attempts for insert to authenticated
  with check (
    student_uid in (select public.my_student_uids())
    and owner_id = (select s.owner_id from public.students s where s.uid = student_uid)
  );

-- Helpers (e.g. an assistant). Each row lets one Supabase user read one owner's data and,
-- with can_book, ask for lessons to be booked or moved; with can_edit, for them to be cancelled,
-- marked completed or no-show, or given another length or type, and for past ones to be added. Managed only from the SQL editor: signed-in users cannot see or change this table.
-- Granting and revoking are described in docs/read-only-access.md.
create table if not exists public.data_readers (
  reader_id uuid primary key references auth.users on delete cascade,
  owner_id uuid not null references auth.users on delete cascade,
  include_backups boolean not null default false,
  note text not null default '',
  created_at timestamptz not null default now()
);
alter table public.data_readers add column if not exists can_book boolean not null default false;
alter table public.data_readers add column if not exists can_edit boolean not null default false;
alter table public.data_readers enable row level security;

-- Changes to lessons asked for by a helper. Rows are only ever added by request_lesson();
-- the instructor app applies them to the diary and records the outcome here.
create table if not exists public.lesson_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users on delete cascade,
  reader_id uuid not null references public.data_readers on delete cascade,
  action text not null,
  student_uid text not null,
  -- The lesson to change, or the uid the new lesson will have.
  lesson_uid text not null,
  -- When it is to be; for a request that doesn't move the lesson, when it was.
  date text not null,
  start_minutes integer not null check (start_minutes between 0 and 1439),
  duration_minutes integer check (duration_minutes between 15 and 240),
  type text check (type in ('lesson', 'mock_test', 'driving_test')),
  -- When an existing lesson was as the change was asked for, so a stale request is refused.
  from_date text,
  from_start_minutes integer,
  status text not null default 'pending' check (status in ('pending', 'applied', 'rejected')),
  message text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists lesson_requests_owner_idx on public.lesson_requests (owner_id, status);
alter table public.lesson_requests add column if not exists reason text;
alter table public.lesson_requests add column if not exists test_minutes integer;
alter table public.lesson_requests drop constraint if exists lesson_requests_action_check;
alter table public.lesson_requests add constraint lesson_requests_action_check
  check (action in ('book', 'record', 'move', 'cancel', 'complete', 'no_show', 'edit'));
alter table public.lesson_requests enable row level security;

-- Before p_reason and p_test_minutes were added.
drop function if exists public.request_lesson(text, text, integer, text, text, integer, text);
drop function if exists public.request_lesson(text, text, integer, text, text, integer, text, text);

-- Security definer: the only way a reader can add a request, so every check lives here.
create or replace function public.request_lesson(
  p_action text,
  p_date text default null,
  p_start_minutes integer default null,
  p_student_uid text default null,
  p_lesson_uid text default null,
  p_duration_minutes integer default null,
  p_type text default null,
  p_reason text default null,
  p_test_minutes integer default null
)
returns public.lesson_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reader data_readers;
  v_owner uuid;
  v_lesson public.lessons;
  v_now timestamp := now() at time zone 'Europe/London';
  v_id uuid := gen_random_uuid();
  v_reason text := nullif(btrim(p_reason), '');
  v_row public.lesson_requests;
begin
  select * into v_reader from data_readers where reader_id = auth.uid();
  v_owner := v_reader.owner_id;
  if p_action is null or p_action not in ('book', 'record', 'move', 'cancel', 'complete', 'no_show', 'edit') then
    raise exception 'action must be book, record, move, cancel, complete, no_show or edit.';
  end if;
  if p_action in ('book', 'move') then
    if v_reader.can_book is not true then
      raise exception 'Booking is not switched on for this helper.' using errcode = '42501';
    end if;
  elsif v_reader.can_edit is not true then
    raise exception 'Changing lessons is not switched on for this helper.' using errcode = '42501';
  end if;

  if p_action in ('book', 'record', 'move') then
    if p_date is null or p_date !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'date must be YYYY-MM-DD.';
    end if;
    if p_start_minutes is null or p_start_minutes not between 0 and 1439 then
      raise exception 'The start time is not valid.';
    end if;
    if p_action = 'record' then
      if p_date::date + make_interval(mins => p_start_minutes) > v_now then
        raise exception 'That time has not passed yet. Use book for a new lesson.';
      end if;
      if p_date::date < v_now::date - 1826 then
        raise exception 'That date is more than five years ago.';
      end if;
    elsif p_date::date + make_interval(mins => p_start_minutes) <= v_now then
      raise exception 'That time has already passed.%',
        case when p_action = 'book' then ' Use record to add a past lesson.' else '' end;
    end if;
    if p_date::date > v_now::date + 366 then
      raise exception 'That date is more than a year away.';
    end if;
  elsif p_date is not null or p_start_minutes is not null then
    raise exception 'Use move to change the date or start time.';
  end if;
  if p_action not in ('book', 'record', 'edit') and (p_duration_minutes is not null or p_type is not null) then
    raise exception 'Use edit to change the length or type.';
  end if;
  if p_duration_minutes is not null and p_duration_minutes not between 15 and 240 then
    raise exception 'duration_minutes must be 15 to 240.';
  end if;
  if p_type is not null and p_type not in ('lesson', 'mock_test', 'driving_test') then
    raise exception 'type must be lesson, mock_test or driving_test.';
  end if;
  if p_test_minutes is not null then
    if p_action not in ('book', 'record', 'edit') then
      raise exception 'Use edit to change the test time.';
    end if;
    if p_action <> 'edit' then
      if p_type is distinct from 'driving_test' then
        raise exception 'A test time needs the type driving_test.';
      end if;
      -- An hour before the test and an hour for it.
      p_duration_minutes := coalesce(p_duration_minutes, 120);
      if p_test_minutes < p_start_minutes or p_test_minutes >= p_start_minutes + p_duration_minutes then
        raise exception 'The test time must be during the lesson.';
      end if;
    end if;
  end if;
  if v_reason is not null and p_action not in ('cancel', 'no_show') then
    raise exception 'reason is only for cancel and no_show.';
  end if;
  if length(v_reason) > 200 then
    raise exception 'reason must be 200 characters or fewer.';
  end if;

  if p_action in ('book', 'record') then
    if p_lesson_uid is not null then
      raise exception 'lesson_uid is only for changing a lesson.';
    end if;
    if not exists (
      select 1 from students where uid = p_student_uid and owner_id = v_owner
        and (status <> 'passed' or p_action = 'record')
    ) then
      raise exception 'No pupil who can have that lesson has that student_uid.';
    end if;
  else
    if p_student_uid is not null then
      raise exception 'student_uid is only for adding a lesson.';
    end if;
    select * into v_lesson from lessons where uid = p_lesson_uid and owner_id = v_owner;
    if v_lesson.uid is null then
      raise exception 'No lesson has that lesson_uid.';
    end if;
    if v_lesson.status <> 'scheduled' then
      raise exception 'Only a scheduled lesson can be changed.';
    end if;
    if p_action = 'move'
      and v_lesson.date::date + make_interval(mins => v_lesson.start_minutes) <= v_now then
      raise exception 'Only an upcoming scheduled lesson can be moved.';
    end if;
    if p_action in ('complete', 'no_show')
      and v_lesson.date::date + make_interval(mins => v_lesson.start_minutes) > v_now then
      raise exception 'That lesson has not started yet.';
    end if;
    if p_action = 'edit' then
      if p_duration_minutes is null and p_type is null and p_test_minutes is null then
        raise exception 'Give a new duration_minutes, type or test time.';
      end if;
      if p_test_minutes is not null then
        if coalesce(p_type, v_lesson.type) <> 'driving_test' then
          raise exception 'A test time needs the type driving_test.';
        end if;
        if p_test_minutes < v_lesson.start_minutes
          or p_test_minutes >= v_lesson.start_minutes + coalesce(p_duration_minutes, v_lesson.duration_minutes) then
          raise exception 'The test time must be during the lesson. Move the lesson first.';
        end if;
      end if;
    end if;
  end if;

  -- One request at a time per reader, so a repeat can't slip past the checks below.
  perform pg_advisory_xact_lock(hashtext(auth.uid()::text));
  select * into v_row from lesson_requests r
  where r.reader_id = auth.uid() and r.status = 'pending' and r.action = p_action
    and r.date = coalesce(p_date, v_lesson.date)
    and r.start_minutes = coalesce(p_start_minutes, v_lesson.start_minutes)
    and r.duration_minutes is not distinct from p_duration_minutes
    and r.type is not distinct from p_type
    and r.test_minutes is not distinct from p_test_minutes
    and r.reason is not distinct from v_reason
    and (case when p_action in ('book', 'record')
      then r.student_uid = p_student_uid
      else r.lesson_uid = p_lesson_uid end)
  limit 1;
  if v_row.id is not null then
    return v_row;
  end if;
  if (select count(*) from lesson_requests where reader_id = auth.uid() and status = 'pending') >= 20 then
    raise exception 'Too many requests are waiting for the instructor app. Try again later.';
  end if;

  insert into lesson_requests (
    id, owner_id, reader_id, action, student_uid, lesson_uid, date, start_minutes,
    duration_minutes, type, test_minutes, reason, from_date, from_start_minutes
  ) values (
    v_id, v_owner, auth.uid(), p_action,
    coalesce(v_lesson.student_uid, p_student_uid),
    coalesce(v_lesson.uid, replace(v_id::text, '-', '')),
    coalesce(p_date, v_lesson.date), coalesce(p_start_minutes, v_lesson.start_minutes),
    p_duration_minutes, p_type, p_test_minutes, v_reason, v_lesson.date, v_lesson.start_minutes
  )
  returning * into v_row;
  return v_row;
end $$;

create or replace function public.my_readable_owner_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select owner_id from public.data_readers where reader_id = auth.uid();
$$;

create or replace function public.my_readable_backup_owner_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select owner_id from public.data_readers where reader_id = auth.uid() and include_backups;
$$;

create or replace function public.is_data_reader()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.data_readers where reader_id = auth.uid());
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'schools', 'instructors', 'students', 'lessons', 'skills',
    'skill_progress', 'lesson_recaps', 'mock_test_results', 'pupil_theory_attempts',
    'instructor_backups', 'lesson_requests'
  ] loop
    execute format('drop policy if exists reader_read on public.%I', t);
    execute format(
      'create policy reader_read on public.%I for select to authenticated
         using (owner_id in (select %s()))',
      t,
      case when t = 'instructor_backups'
        then 'public.my_readable_backup_owner_ids'
        else 'public.my_readable_owner_ids' end);
    -- Restrictive, so a reader can't write anywhere, not even rows under its own id.
    execute format('drop policy if exists reader_no_insert on public.%I', t);
    execute format(
      'create policy reader_no_insert on public.%I as restrictive for insert to authenticated
         with check (not (select public.is_data_reader()))', t);
    execute format('drop policy if exists reader_no_update on public.%I', t);
    execute format(
      'create policy reader_no_update on public.%I as restrictive for update to authenticated
         using (not (select public.is_data_reader()))', t);
    execute format('drop policy if exists reader_no_delete on public.%I', t);
    execute format(
      'create policy reader_no_delete on public.%I as restrictive for delete to authenticated
         using (not (select public.is_data_reader()))', t);
  end loop;
end $$;

-- Signed-in users may reach the tables; the policies above decide which rows.
-- Anonymous visitors get nothing.
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.schools, public.instructors, public.students, public.lessons, public.skills,
  public.skill_progress, public.lesson_recaps, public.mock_test_results, public.pupil_theory_attempts,
  public.instructor_backups
  to authenticated;
grant execute on function public.my_student_uids(), public.my_school_owner_ids(),
  public.my_readable_owner_ids(), public.my_readable_backup_owner_ids(), public.is_data_reader()
  to authenticated;
revoke all on public.data_readers from anon, authenticated;
revoke all on public.lesson_requests from anon, authenticated;
grant select, update, delete on public.lesson_requests to authenticated;
revoke execute on function public.request_lesson(text, text, integer, text, text, integer, text, text, integer)
  from public, anon;
grant execute on function public.request_lesson(text, text, integer, text, text, integer, text, text, integer)
  to authenticated;
revoke all on
  public.schools, public.instructors, public.students, public.lessons, public.skills,
  public.skill_progress, public.lesson_recaps, public.mock_test_results, public.pupil_theory_attempts,
  public.instructor_backups
  from anon;

-- ---------------------------------------------------------------------------
-- The diary, shared by the instructor's devices. See docs/two-way-sync.md.
-- ---------------------------------------------------------------------------

-- One row per diary. `seq` is its version: every push adds one.
create table if not exists public.diary_heads (
  owner_id uuid not null references auth.users on delete cascade,
  space text not null check (space in ('live', 'test')),
  epoch uuid not null default gen_random_uuid(),
  seq bigint not null default 0,
  published_seq bigint,
  -- Pupils left out of the last publish, because another account has published them.
  held_back integer not null default 0,
  primary key (owner_id, space)
);

create table if not exists public.diary_records (
  owner_id uuid not null,
  space text not null,
  kind text not null,
  uid text not null,
  data jsonb,
  deleted boolean not null default false,
  -- 'student:<uid>' and so on, when the record went because that one was deleted.
  cause text,
  device text not null,
  changed_at bigint not null,
  seq bigint not null,
  saved_at timestamptz not null default now(),
  primary key (owner_id, space, kind, uid),
  foreign key (owner_id, space) references public.diary_heads on delete cascade
);
create index if not exists diary_records_seq_idx on public.diary_records (owner_id, space, seq);

-- Every push that arrived, so that a device whose reply was lost learns that its push did.
create table if not exists public.diary_pushes (
  owner_id uuid not null,
  space text not null,
  seq bigint not null,
  push text not null,
  saved_at timestamptz not null default now(),
  primary key (owner_id, space, seq),
  foreign key (owner_id, space) references public.diary_heads on delete cascade
);

-- No policies and no grants: reachable only through the functions below.
alter table public.diary_heads enable row level security;
alter table public.diary_records enable row level security;
alter table public.diary_pushes enable row level security;
revoke all on public.diary_heads, public.diary_records, public.diary_pushes from anon, authenticated;

alter table public.lesson_requests add column if not exists claimed_by text;
alter table public.lesson_requests add column if not exists claimed_at timestamptz;

-- The caller, who must be the account the device thinks it is syncing (it may have changed
-- mid-sync) and not a helper.
create or replace function public.diary_owner(p_owner uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or auth.uid() is distinct from p_owner or public.is_data_reader() then
    raise exception 'This account can''t open that diary.' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

create or replace function public.pull_diary(p_owner uuid, p_space text, p_epoch uuid, p_cursor bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid := diary_owner(p_owner);
  v_head diary_heads;
begin
  -- The lock keeps a push from landing between reading the version and reading the records.
  select * into v_head from diary_heads where owner_id = v_owner and space = p_space for share;
  if v_head.owner_id is null then
    if p_epoch is not null then return jsonb_build_object('status', 'reset'); end if;
    return jsonb_build_object('status', 'ok', 'epoch', null, 'seq', 0, 'records', '[]'::jsonb);
  end if;
  if (p_epoch is not null and p_epoch <> v_head.epoch) or p_cursor > v_head.seq then
    if p_epoch = v_head.epoch then
      -- The database was put back to an earlier copy. Every device must compare afresh, even one
      -- whose cursor the diary has passed again by the time it next asks.
      update diary_heads set epoch = gen_random_uuid() where owner_id = v_owner and space = p_space;
    end if;
    return jsonb_build_object('status', 'reset');
  end if;
  return jsonb_build_object(
    'status', 'ok', 'epoch', v_head.epoch, 'seq', v_head.seq, 'publishedSeq', v_head.published_seq,
    'heldBack', v_head.held_back,
    'pushes', coalesce((
      select jsonb_agg(p.push) from diary_pushes p
      where p.owner_id = v_owner and p.space = p_space and p.seq > p_cursor
    ), '[]'::jsonb),
    'records', coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind', r.kind, 'uid', r.uid, 'data', r.data, 'deleted', r.deleted, 'cause', r.cause,
        'changedAt', r.changed_at) order by r.seq, r.kind, r.uid)
      from diary_records r
      where r.owner_id = v_owner and r.space = p_space and r.seq > p_cursor
    ), '[]'::jsonb));
end $$;

-- p_outcomes: what became of helpers' requests this push carries out: [{id, status, message}].
create or replace function public.push_diary(
  p_owner uuid, p_space text, p_epoch uuid, p_cursor bigint, p_device text, p_changes jsonb,
  p_outcomes jsonb default '[]'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid := diary_owner(p_owner);
  v_head diary_heads;
  v_now bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  v_lost jsonb;
  v_count integer;
begin
  if p_epoch is null then
    -- Starting the diary: only one device can.
    insert into diary_heads (owner_id, space) values (v_owner, p_space) on conflict do nothing;
    get diagnostics v_count = row_count;
    if v_count = 0 then return jsonb_build_object('status', 'stale'); end if;
  end if;
  select * into v_head from diary_heads where owner_id = v_owner and space = p_space for update;
  if v_head.owner_id is null or (p_epoch is not null and p_epoch <> v_head.epoch) then
    return jsonb_build_object('status', 'reset');
  end if;
  if v_head.seq <> p_cursor then
    return jsonb_build_object('status', 'stale');
  end if;

  if jsonb_array_length(p_outcomes) > 0 then
    -- Another device dealt with a request after this one's claim ran out.
    select jsonb_agg(jsonb_build_object('id', o.id, 'status', r.status)) into v_lost
    from jsonb_to_recordset(p_outcomes) as o(id uuid)
    left join lesson_requests r on r.id = o.id and r.owner_id = v_owner
    where r.id is null or r.status <> 'pending' or r.claimed_by is distinct from p_device;
    if v_lost is not null then
      return jsonb_build_object('status', 'requests', 'lost', v_lost);
    end if;
    update lesson_requests r
    set status = o.status, message = o.message, resolved_at = now()
    from jsonb_to_recordset(p_outcomes) as o(id uuid, status text, message text)
    where r.id = o.id and r.owner_id = v_owner;
  end if;

  insert into diary_records as d
    (owner_id, space, kind, uid, data, deleted, cause, device, changed_at, seq, saved_at)
  select v_owner, p_space, c.kind, c.uid, c.data, coalesce(c.deleted, false), c.cause, p_device,
    least(c."changedAt", v_now), v_head.seq + 1, now()
  from jsonb_to_recordset(p_changes)
    as c(kind text, uid text, data jsonb, deleted boolean, cause text, "changedAt" bigint)
  on conflict (owner_id, space, kind, uid) do update set
    data = excluded.data, deleted = excluded.deleted, cause = excluded.cause, device = excluded.device,
    changed_at = excluded.changed_at, seq = excluded.seq, saved_at = excluded.saved_at;

  insert into diary_pushes (owner_id, space, seq, push) values (v_owner, p_space, v_head.seq + 1, p_device);
  delete from diary_pushes
  where owner_id = v_owner and space = p_space and saved_at < now() - interval '1 year';
  update diary_heads set seq = v_head.seq + 1 where owner_id = v_owner and space = p_space;
  return jsonb_build_object('status', 'ok', 'epoch', v_head.epoch, 'seq', v_head.seq + 1);
end $$;

create or replace function public.jsonb_or(p_text text, p_default jsonb)
returns jsonb
language plpgsql
immutable
as $$
begin
  return coalesce(p_text::jsonb, p_default);
exception when others then
  return p_default;
end $$;

-- Rebuilds what pupils and data readers see from the live diary: every pupil and their records,
-- without private notes. A pupil can sign in to see theirs only once invited (pupil_email); until
-- then their contact details, date of birth, licence number and pickup points are left out too.
create or replace function public.publish_diary(p_owner uuid)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid := diary_owner(p_owner);
  v_head diary_heads;
  v_held_back integer;
begin
  select * into v_head from diary_heads where owner_id = v_owner and space = 'live' for update;
  if v_head.owner_id is null then return null; end if;

  -- A diary moved to another account keeps its ids, so two accounts may publish the same skill. Done
  -- here, not above, because the app from before two-way sync needs the old key while it is in use.
  if exists (select 1 from pg_constraint
    where conrelid = 'public.skills'::regclass and contype = 'p' and cardinality(conkey) = 1) then
    alter table public.skills drop constraint skills_pkey, add primary key (owner_id, uid);
  end if;
  if exists (select 1 from pg_constraint
    where conrelid = 'public.instructors'::regclass and contype = 'p' and cardinality(conkey) = 1) then
    alter table public.instructors drop constraint instructors_pkey, add primary key (owner_id, uid);
  end if;

  -- The diary may have been started by a device whose copy is from before a pupil was invited. That
  -- isn't taking their access away, which would also delete their theory practice.
  if v_head.published_seq is null then
    update diary_records r
    set data = r.data || jsonb_build_object('pupil_email', t.pupil_email), device = 'cloud',
      seq = v_head.seq + 1
    from students t
    where r.owner_id = v_owner and r.space = 'live' and r.kind = 'student' and not r.deleted
      and coalesce(r.data ->> 'pupil_email', '') = ''
      and t.uid = r.uid and t.owner_id = v_owner and coalesce(t.pupil_email, '') <> '';
    if found then
      update diary_heads set seq = seq + 1 where owner_id = v_owner and space = 'live' returning * into v_head;
    end if;
  end if;

  drop table if exists pg_temp.live;
  create temp table live on commit drop as
    select kind, uid, data from public.diary_records
    where owner_id = v_owner and space = 'live' and not deleted;
  drop table if exists pg_temp.shown_students;
  create temp table shown_students on commit drop as
    select uid, coalesce(data ->> 'pupil_email', '') <> '' as invited,
      case when coalesce(data ->> 'pupil_email', '') <> '' then data
        else data - array['pupil_email', 'phone', 'email', 'pickup_address', 'date_of_birth', 'licence_number']
      end as data
    from pg_temp.live where kind = 'student';
  -- A diary moved to another account: the old one's copy of a pupil nobody can sign in as gives way.
  drop table if exists pg_temp.taken_over;
  create temp table taken_over on commit drop as
    select t.uid, t.owner_id from public.students t join pg_temp.shown_students i on i.uid = t.uid
    where t.owner_id <> v_owner and coalesce(t.pupil_email, '') = '';
  delete from public.lesson_recaps t using pg_temp.taken_over o where t.student_uid = o.uid and t.owner_id = o.owner_id;
  delete from public.skill_progress t using pg_temp.taken_over o where t.student_uid = o.uid and t.owner_id = o.owner_id;
  delete from public.mock_test_results t using pg_temp.taken_over o where t.student_uid = o.uid and t.owner_id = o.owner_id;
  delete from public.lessons t using pg_temp.taken_over o where t.student_uid = o.uid and t.owner_id = o.owner_id;
  delete from public.students t using pg_temp.taken_over o where t.uid = o.uid and t.owner_id = o.owner_id;
  -- Sharing their lessons without their record would show them to whoever that account lets in.
  delete from pg_temp.shown_students i using public.students t where t.uid = i.uid and t.owner_id <> v_owner;
  get diagnostics v_held_back = row_count;

  insert into public.schools as t (owner_id, name)
  values (v_owner, coalesce((
    select data ->> 'value' from pg_temp.live where kind = 'setting' and uid = 'schoolName'), ''))
  on conflict (owner_id) do update set name = excluded.name;

  delete from public.instructors t where owner_id = v_owner
    and not exists (select 1 from pg_temp.live l where l.kind = 'instructor' and l.uid = t.uid);
  insert into public.instructors as t (uid, owner_id, name, color)
  select uid, v_owner, data ->> 'name', data ->> 'color' from pg_temp.live where kind = 'instructor'
  on conflict (owner_id, uid) do update set name = excluded.name, color = excluded.color;

  delete from public.skills t where owner_id = v_owner
    and not exists (select 1 from pg_temp.live l where l.kind = 'skill' and l.uid = t.uid);
  insert into public.skills as t (uid, owner_id, category, name, sort)
  select uid, v_owner, data ->> 'category', data ->> 'name', (data ->> 'sort')::integer
  from pg_temp.live where kind = 'skill'
  on conflict (owner_id, uid) do update set
    category = excluded.category, name = excluded.name, sort = excluded.sort;

  delete from public.students t where owner_id = v_owner
    and not exists (select 1 from pg_temp.shown_students i where i.uid = t.uid);
  insert into public.students as t (
    uid, owner_id, instructor_uid, first_name, last_name, phone, email, pickup_address, date_of_birth,
    licence_number, transmission, theory_passed, theory_test_date, test_date, test_centre, status,
    pupil_email)
  select uid, v_owner, data ->> 'instructor', data ->> 'first_name', coalesce(data ->> 'last_name', ''),
    data ->> 'phone', data ->> 'email', data ->> 'pickup_address', data ->> 'date_of_birth',
    data ->> 'licence_number', coalesce(data ->> 'transmission', 'manual'),
    coalesce(data ->> 'theory_passed', '0') not in ('0', 'false'), data ->> 'theory_test_date',
    data ->> 'test_date', data ->> 'test_centre', coalesce(data ->> 'status', 'active'),
    data ->> 'pupil_email'
  from pg_temp.shown_students
  on conflict (uid) do update set
    instructor_uid = excluded.instructor_uid, first_name = excluded.first_name,
    last_name = excluded.last_name, phone = excluded.phone, email = excluded.email,
    pickup_address = excluded.pickup_address, date_of_birth = excluded.date_of_birth,
    licence_number = excluded.licence_number, transmission = excluded.transmission,
    theory_passed = excluded.theory_passed, theory_test_date = excluded.theory_test_date,
    test_date = excluded.test_date, test_centre = excluded.test_centre, status = excluded.status,
    pupil_email = excluded.pupil_email
  where t.owner_id = excluded.owner_id;

  drop table if exists pg_temp.shown_lessons;
  create temp table shown_lessons on commit drop as
    select l.uid, case when i.invited then l.data else l.data - 'pickup_location' end as data
    from pg_temp.live l join pg_temp.shown_students i on i.uid = l.data ->> 'student' where l.kind = 'lesson';
  delete from public.lessons t where owner_id = v_owner
    and not exists (select 1 from pg_temp.shown_lessons l where l.uid = t.uid);
  insert into public.lessons as t (
    uid, owner_id, student_uid, instructor_uid, date, start_minutes, duration_minutes, type,
    pickup_location, status, cancellation_reason, test_minutes)
  select uid, v_owner, data ->> 'student', data ->> 'instructor', data ->> 'date',
    (data ->> 'start_minutes')::integer, (data ->> 'duration_minutes')::integer, data ->> 'type',
    data ->> 'pickup_location', data ->> 'status', data ->> 'cancellation_reason',
    (data ->> 'test_minutes')::integer
  from pg_temp.shown_lessons
  on conflict (uid) do update set
    student_uid = excluded.student_uid, instructor_uid = excluded.instructor_uid, date = excluded.date,
    start_minutes = excluded.start_minutes, duration_minutes = excluded.duration_minutes,
    type = excluded.type, pickup_location = excluded.pickup_location, status = excluded.status,
    cancellation_reason = excluded.cancellation_reason, test_minutes = excluded.test_minutes
  where t.owner_id = excluded.owner_id;

  delete from public.lesson_recaps where owner_id = v_owner;
  insert into public.lesson_recaps (lesson_uid, owner_id, student_uid, note, skill_uids, created_at)
  select r.uid, v_owner, l.data ->> 'student', r.data ->> 'note', coalesce(r.data -> 'skills', '[]'),
    r.data ->> 'created_at'
  from pg_temp.live r join pg_temp.shown_lessons l on l.uid = r.uid where r.kind = 'recap'
  on conflict do nothing;

  delete from public.skill_progress where owner_id = v_owner;
  insert into public.skill_progress (owner_id, student_uid, skill_uid, level, updated_at)
  select v_owner, p.data ->> 'student', p.data ->> 'skill', (p.data ->> 'level')::integer,
    p.data ->> 'updated_at'
  from pg_temp.live p join pg_temp.shown_students i on i.uid = p.data ->> 'student' where p.kind = 'progress'
  on conflict do nothing;

  delete from public.mock_test_results where owner_id = v_owner;
  insert into public.mock_test_results (
    uid, owner_id, student_uid, taken_at, result, driving_faults, serious_faults, dangerous_faults,
    faults_json, notes)
  select m.uid, v_owner, m.data ->> 'student', m.data ->> 'taken_at', m.data ->> 'result',
    (m.data ->> 'driving_faults')::integer, (m.data ->> 'serious_faults')::integer,
    (m.data ->> 'dangerous_faults')::integer, jsonb_or(m.data ->> 'faults_json', '[]'), m.data ->> 'notes'
  from pg_temp.live m join pg_temp.shown_students i on i.uid = m.data ->> 'student' where m.kind = 'mock'
  on conflict do nothing;

  -- A pupil's own theory practice goes when their access does, and requests about them when they do.
  -- Only when the diary says so, never because a pupil is merely missing from it.
  -- A deleted pupil can still be brought back, so their practice is kept as long as their details.
  delete from public.pupil_theory_attempts a using public.diary_records r
  where a.owner_id = v_owner and r.owner_id = v_owner and r.space = 'live' and r.kind = 'student'
    and r.uid = a.student_uid
    and case when r.deleted then r.saved_at < now() - interval '90 days'
      else coalesce(r.data ->> 'pupil_email', '') = '' end;
  delete from public.lesson_requests q using public.diary_records r
  where q.owner_id = v_owner and r.owner_id = v_owner and r.space = 'live' and r.kind = 'student'
    and r.uid = q.student_uid and r.deleted;
  delete from public.lesson_requests
  where owner_id = v_owner and resolved_at < now() - interval '30 days';

  -- Deleted records keep their details only as long as the backups do.
  update public.diary_records set data = null
  where owner_id = v_owner and deleted and data is not null and saved_at < now() - interval '90 days';

  update public.diary_heads set published_seq = v_head.seq, held_back = v_held_back
  where owner_id = v_owner and space = 'live';
  return v_head.seq;
end $$;

-- Makes the next sync publish again, so a change to publish_diary() above takes effect.
update public.diary_heads set published_seq = 0 where space = 'live' and published_seq is not null;

-- Before p_actions was added.
drop function if exists public.claim_lesson_requests(uuid, text, bigint);

-- p_actions: what the device knows how to do. Versions of the app from before it was added don't send
-- it, and would take anything that isn't a booking for a move. 'test_time' means it keeps test times.
create or replace function public.claim_lesson_requests(
  p_owner uuid, p_device text, p_cursor bigint, p_actions text[] default array['book', 'move']
)
returns setof public.lesson_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid := diary_owner(p_owner);
begin
  -- A device that is behind could refuse or double-book, so it gets nothing yet.
  perform 1 from diary_heads where owner_id = v_owner and space = 'live' and seq = p_cursor for share;
  if not found then return; end if;
  return query
    update lesson_requests set claimed_by = p_device, claimed_at = now()
    where owner_id = v_owner and status = 'pending' and action = any(p_actions)
      and (test_minutes is null or 'test_time' = any(p_actions))
      and (claimed_by is null or claimed_by = p_device or claimed_at < now() - interval '10 minutes')
    returning *;
end $$;

-- Once a diary is published, the tables above are written only by publish_diary(). An old version
-- of the app left open in a tab still tries to: quietly ignore it.
create or replace function public.diary_is_published(p_owner uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from diary_heads where owner_id = p_owner and space = 'live' and published_seq is not null);
$$;

-- Requests go through claim_lesson_requests() once a diary is published. An old version of the app
-- would otherwise still find them here, and book them on its own device only.
drop policy if exists owner_all on public.lesson_requests;
create policy owner_all on public.lesson_requests for all to authenticated
  using (owner_id = auth.uid() and not public.diary_is_published(owner_id))
  with check (owner_id = auth.uid());

create or replace function public.ignore_direct_write()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_owner uuid := case when tg_op = 'DELETE' then old.owner_id else new.owner_id end;
begin
  if current_user = 'authenticated' and diary_is_published(v_owner) then return null; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'schools', 'instructors', 'students', 'lessons', 'skills', 'skill_progress', 'lesson_recaps',
    'mock_test_results'
  ] loop
    execute format('drop trigger if exists ignore_direct_write on public.%I', t);
    execute format(
      'create trigger ignore_direct_write before insert or update or delete on public.%I
         for each row execute function public.ignore_direct_write()', t);
  end loop;
end $$;
drop trigger if exists ignore_direct_write on public.pupil_theory_attempts;
create trigger ignore_direct_write before delete on public.pupil_theory_attempts
  for each row execute function public.ignore_direct_write();
drop trigger if exists ignore_direct_write on public.lesson_requests;
create trigger ignore_direct_write before update or delete on public.lesson_requests
  for each row execute function public.ignore_direct_write();

revoke execute on function public.diary_owner(uuid), public.pull_diary(uuid, text, uuid, bigint),
  public.push_diary(uuid, text, uuid, bigint, text, jsonb, jsonb), public.publish_diary(uuid),
  public.claim_lesson_requests(uuid, text, bigint, text[]), public.jsonb_or(text, jsonb),
  public.diary_is_published(uuid), public.ignore_direct_write()
  from public, anon, authenticated;
grant execute on function public.pull_diary(uuid, text, uuid, bigint),
  public.push_diary(uuid, text, uuid, bigint, text, jsonb, jsonb), public.publish_diary(uuid),
  public.claim_lesson_requests(uuid, text, bigint, text[]), public.diary_is_published(uuid)
  to authenticated;

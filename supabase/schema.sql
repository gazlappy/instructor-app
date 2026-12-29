-- Instructor Pro cloud schema (Supabase / Postgres).
--
-- The instructor app is the master copy and pushes its records here; the pupil
-- web app reads them. Row-level security enforces who sees what:
--   * an instructor (owner) reads and writes only rows they own;
--   * a pupil reads only rows linked to the student whose `pupil_email` matches
--     their signed-in email, and may add their own theory-practice attempts;
--   * a data reader (see data_readers below) reads one owner's rows and can write nothing.
--
-- Private instructor notes (students.notes, lessons.notes) never reach the pupil-readable
-- tables; they exist in the cloud only inside instructor_backups, which pupils cannot read.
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

-- Read-only helpers (e.g. an assistant). Each row lets one Supabase user read one owner's
-- data. Managed only from the SQL editor: signed-in users cannot see or change this table.
-- Granting and revoking are described in docs/read-only-access.md.
create table if not exists public.data_readers (
  reader_id uuid primary key references auth.users on delete cascade,
  owner_id uuid not null references auth.users on delete cascade,
  include_backups boolean not null default false,
  note text not null default '',
  created_at timestamptz not null default now()
);
alter table public.data_readers enable row level security;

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
    'instructor_backups'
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
revoke all on
  public.schools, public.instructors, public.students, public.lessons, public.skills,
  public.skill_progress, public.lesson_recaps, public.mock_test_results, public.pupil_theory_attempts,
  public.instructor_backups
  from anon;

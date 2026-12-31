@AGENTS.md

# Instructor Pro

A local-first diary and teaching app for UK driving instructors: lesson scheduling,
pupil management with syllabus progress, theory-test practice, and illustrated
teaching guides. Built for a multi-instructor school, but every device holds its own
data, kept in step through the cloud (`docs/two-way-sync.md`).

## Stack

Expo SDK 57 (React Native + TypeScript + expo-router), sources under `src/`.
Data is on-device SQLite via `expo-sqlite`. Vector art uses `react-native-svg`;
animation uses `react-native-reanimated` and the classic `Animated` API.

Checks before committing:

```bash
npx tsc --noEmit && npx expo lint
```

## Layout

- `src/app/` — routes. `(tabs)/` holds the five tabs (Schedule `index`, Students,
  Theory, Help, Settings); `student/` and `lesson/` hold stack and modal screens,
  including `lesson/recap` and `student/[id]/mock-test`.
- `src/db/` — `schema.ts` (migrations + syllabus seed), `queries.ts` (**all** SQL),
  `use-query.ts`, `settings.ts`, `backup.ts`, `sample-data.ts`, `types.ts`.
- `src/components/` — shared UI; `ui/` holds the primitives (chip, select, date-input,
  address-input, stepper, level-dots, road-progress, fab, passed-stamp).
- `src/data/` — question banks and guide content.
- `src/hooks/`, `src/lib/`, `src/constants/theme.ts` — settings/theme providers,
  helpers (dates, alerts, links, backup IO), design tokens.

## Data layer

Schema is versioned with `PRAGMA user_version`. The runner in `schema.ts` stamps the
version after **each** step and re-runs the idempotent `CREATE TABLE IF NOT EXISTS`
steps every launch, so a database whose version was stamped ahead of its actual schema
heals itself. Current version: **11**.

Tables: `instructors`, `students`, `lessons`, `skills`, `skill_progress`, `settings`
(key/value), `theory_attempts`, `lesson_recaps`, `mock_test_results`.

Every synced row carries a `uid`, filled by an insert trigger, so records stay unique across
devices; row `id`s differ between devices. Triggers note each change in `sync_changes`.

**Transactions go through `exclusive()`** (`db/exclusive.ts`), which holds back the rest of the app
meanwhile. Use only the handle it passes in: the shared one would wait forever.
**Forms save only what was changed on them** (`updateChanged` in `queries.ts`, `saveSettings`), or a
form left open would undo another device's change. A new column on a synced table must be added to
`TABLES` in `db/sync/records.ts`, and to `publish_diary()` if pupils should see it.

To add a column or table, append a `migrateToV{n}` function and add it to the
`migrations` array — never edit an existing migration, since shipped databases have
already run it.

All SQL lives in `queries.ts`. Screens read through `useQuery`, which refetches on
focus so edits made elsewhere appear on return, and returns a `refresh` for local
mutations. App-wide preferences come from `AppSettingsProvider` (`src/hooks/app-settings.tsx`),
which loads once and shares them; Settings edits are staged as a draft and applied on Save.

## Design system — Devils Driving brand

Both apps match devilsdriving.com, whose source is `D:\Projects\Devils Driving\site`
(`styles.css` holds the tokens). Tokens live in `src/constants/theme.ts` and everything
themes through them, in both light and dark:

- `tint` is devil red `#D7191F`; grounds are warm off-white `#F6F4F2` (dark: ink `#141414`)
  with white cards. `nav` / `navText` are the website's ink header: the bottom nav pill
  (`NavPill` / `NavButtonFace` in `components/nav-bar.tsx`, shared by all three bars),
  stack headers, and the pupil site's `BrandHeader`.
- `danger` is the darker `#A50F14` so errors read apart from the brand red. `success`
  stays green `#00703C` for passes and correct answers.
- Fonts are the website's, bundled (`constants/fonts.ts`, loaded by both root layouts):
  Archivo Black for `title` / `subtitle` and `DISPLAY_FONT`, Inter for everything else.
  Each Inter weight is its own family, so `ThemedText` maps `fontWeight` to the family
  (`withBrandFont`) — use `ThemedText`, not raw `Text`, or text falls back to the system font.
- Section labels use the `eyebrow` type: red spaced capitals, as on the website.
- `components/brand.tsx` has `BrandMark` (badge + "Devils **Driving**"), `BrandHeader`
  and `Mascot` (the 3D devil render from `Devils Driving/mascot-3d/renders`, red ring).
- Kept from before: `roadLine` / `roadDash` draw the dashed carriageway on the schedule
  timeline and the progress bar, a car driving towards a chequered flag.

## Content policy — important

The DVSA question bank is licensed, and its questions must not be reproduced here.
Everything in `src/data/` is **original wording written for this app** over public
facts from the Highway Code:

- `theory-questions.ts` — 140 questions across the 14 official test categories.
- `safety-questions.ts` — 21 "show me, tell me" vehicle-safety questions.
- `driving-guides.ts` — teaching guides with original explanations.

Road-sign artwork in `components/road-sign.tsx` is drawn from scratch as SVG (sign
designs are published under the Open Government Licence, so accurate renditions are
fine). Never paste text from DVSA or gov.uk, and never lightly reword it. If the
official bank is ever licensed, it drops in as a replacement data file.

In every bank, the correct option is index `0`; options are shuffled at quiz time.

## Conventions

- **Dates** are stored ISO (`YYYY-MM-DD`, sortable) and displayed UK-style via
  `formatDateUK`. Times are minutes past midnight, formatted by `formatMinutes`
  honouring the 12/24-hour setting.
- **Driving tests** are booked from an hour before the test, for two hours. `lessons.test_minutes` is when the
  test itself starts; show it through `shownTestTime` (`lib/test-time.ts`).
- **Deleted elsewhere**: a record can vanish while its screen is open. Forms use `useLastPresent` and
  say so when saving.
- **Alerts**: use the helpers in `src/lib/alert.ts` — `Alert.alert` is a no-op on
  react-native-web.
- **Navigation**: the bottom pill appears on every screen. Tab screens get it from the
  tab group; other screens render `GlobalNavBar`. Both share styles in
  `components/nav-bar.tsx`. Re-tapping the active tab resets that screen to its landing
  view through `hooks/tab-reset.ts`.
- **Tab icons** are generated alpha-mask PNGs in `assets/images/tabIcons/`, rendered in
  template mode so they take the theme colour.

## Running it locally

Needs Node.js LTS. Then `npm install`, and:

```bash
npx expo start
```

Press `w` for web, or scan the QR code with Expo Go. `.claude/launch.json` starts the
web dev server for tooling — note it currently hardcodes a Windows Node path
(`C:\Program Files\nodejs`) inside a `cmd.exe` wrapper, so it needs adjusting on any
machine where Node lives elsewhere, and rewriting entirely on macOS or Linux.

Sample data: Settings → Data → "Add 10 sample students" (an instructor must exist
first; "Erase all data" reseeds one called "Me"). On web, the database lives in the
browser profile's origin-private filesystem, so a fresh browser context starts empty.
Real data moves between devices through Settings → Data → backup export/import.

## Constraints and gotchas

- **Do not downgrade the `expo` pin.** The App Store build of Expo Go trails the SDK,
  which tempts a downgrade to run on iPhone; pinning `expo` below the other SDK 57
  packages breaks installs. The supported routes are Android Expo Go, the web preview,
  or `eas go` / a development build with a paid Apple Developer account.
- **React Compiler lint** rejects two common patterns: `useRef(new Animated.Value()).current`
  (use `useState(() => new Animated.Value(...))`) and writing to a ref during render.
  It also flags `setState` inside effects — adjust during render instead.
- **expo-sqlite on web** loads SQLite twice if a second message reaches its worker during startup, which opens a
  blank, nameless diary and fills its six file slots, after which every save fails ("Error finalizing statement").
  `lib/database-release.ts` prevents that and clears the leftovers; keep it when upgrading unless Expo has fixed it.
- **Native vs web** split matters for backup IO (`lib/backup-io.ts` vs `.web.ts`) and
  the tab bar (`app-tabs.tsx` vs `.web.tsx`). Check both when touching either.

## Workflow

The repo is `github.com/gazlappy/instructor-app`. Commits are pushed to `origin/main`
as soon as they are made — treat "commit" as "commit and push". Verify changes by
actually driving the app in the preview, not just by type-checking.

## Cloud and pupil app (in progress)

A view-only pupil web app (planned for `pupils.devilsdriving.com`) reads from Supabase:
project `rqcpirygsctjngeozgtl` (London), URL `https://rqcpirygsctjngeozgtl.supabase.co`,
publishable key `sb_publishable_xNlIOQBjaYpSyo7MM3j6DQ_59DuRp9Y` (safe to ship; never use or
commit the secret/service-role key). Run `supabase/schema.sql` in the SQL editor after changing
it — it is idempotent, and grants table access to signed-in users only.
`supabase/schema.sql` defines the cloud tables and row-level security: instructors own their
rows; a pupil reads only rows linked to the student whose `pupil_email` matches their sign-in.
The instructor's devices share one diary by two-way sync: read `docs/two-way-sync.md` before touching it.
`CloudSyncProvider` (`hooks/cloud-sync.tsx`) syncs every 20s, on opening or leaving the app and on getting a
signal; the merge is in `db/sync/`. The whole diary, private notes included, is in `diary_records`, reachable
only by its owner through functions. `publish_diary()` copies out what pupils and helpers may see: every
student and their records, without the private notes (`students.notes`, `lessons.notes`), and without contact
details, date of birth, licence number or pickup points until they have a `pupil_email` (set by "Invite to pupil
app" on their page), which is also what lets a pupil sign in — pupils see everything about themselves, but never the diary or other pupils.
Localhost and preview sites use a separate `test` diary and `test-` backups, and never publish (`IS_LIVE`).
The provider also backs up the **whole** device database to the owner-only `instructor_backups` table
(`db/cloud-backup.ts`) within a minute of a change, in slots per device: hourly ones are pruned after 48 hours,
daily ones after 90 days. **An empty device never uploads or deletes anything**: it fills from the cloud, or
offers the newest backup if the cloud has no diary. Web data is browser storage, so it can vanish; the provider
requests `navigator.storage.persist()`.
The pupil site has My lessons, Theory (the shared `components/theory-practice.tsx`, saving to
`pupil_theory_attempts`) and Help (the instructor app's screen, reused). Removing a pupil's access
deletes their theory attempts and hides the rest from them on the next sync; helpers still see their lessons. The privacy notice
(`src/pupil-app/privacy.tsx`) describes exactly this — update it whenever what is synced changes. Sign-in is email
and password (`components/auth/auth-form.tsx`, shared by both apps): pupils can create an account,
the instructor app cannot; "Forgot password?" emails a reset link (implicit flow, so it works across
browsers), and `OPENED_FOR_PASSWORD_RESET` / `usePasswordRecovery` then show a new-password form.
"Continue with Google" (`components/auth/google-button.tsx`, web only) shows itself only while the Google
provider is on in Supabase.
The instructor app opens only when signed in (`InstructorGate`), but a sign-in merely *stored* on the
device is enough, so the diary still opens offline. Account emails go through custom SMTP (Resend),
since Supabase's built-in mailer only delivers to project team members. The pupil site shares this codebase: `app.config.js` points expo-router at `src/pupil-app/` when
`APP_VARIANT=pupil` (launch entry `pupil-web`, port 8082; starting it rewrites `tsconfig.json`
and deletes `expo-env.d.ts`, because typed routes are off for that variant — restore both with
`git checkout -- tsconfig.json` and a fresh `expo-env.d.ts` before committing). It has no SQLite — it reads Supabase
through `lib/pupil-data.ts`, filtered by the signed-in email. Both sites are Cloudflare Pages projects that build `main` on every push
(`npm run build:web` → `dist`; it moves package assets out of
`dist/assets/node_modules`, which Pages never uploads): `devils-driving-pupils` (env `APP_VARIANT=pupil`) serves the public
`pupils.devilsdriving.com`, and `instructor-pro` serves `app.devilsdriving.com`. `functions/_middleware.js`
asks for a password on any project with the `SITE_PASSWORD` secret (none now: the in-app sign-in replaced it) and sets the
cross-origin isolation headers expo-sqlite needs. DNS is managed in Wix: each subdomain is a CNAME to its
`*.pages.dev` host. Keep the instructor app on `app.devilsdriving.com` — web data lives in the browser per origin.
They moved from Netlify in December 2026, whose free plan forced a badge over the pupil nav bar.
A helper can be given limited access: the `reader-api` Edge Function
(`supabase/functions/`, Deno, deployed by hand, excluded from tsc and lint) checks an `x-api-key`,
signs in as a dedicated Supabase user and forwards GETs; that user's row in `data_readers` allows
SELECT on one owner's rows, restrictive policies block every write, and backups need
`include_backups`. With `can_book` it may also POST bookings and moves, and with `can_edit` cancel, mark or edit lessons and add past ones; these queue in `lesson_requests`
until one of the instructor's devices carries them out on its next sync (`db/lesson-requests.ts`). Setup, API calls and revocation are in `docs/read-only-access.md`.

## Roadmap

Payments and invoicing on top of the block-booking price structures already in
Settings; expanding the question and sign banks; an unsaved-changes prompt when leaving
a dirty form; and eventually several instructors' accounts sharing one school diary — the schema is
instructor-aware throughout for exactly that.

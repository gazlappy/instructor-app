# Two-way diary sync

One instructor, one account, several devices. Every device keeps a full SQLite copy and works
offline; the cloud holds the merged copy. Nothing may be lost silently.

It works like git with fast-forward-only pushes: **pull, merge on the device, push — and the cloud
refuses a push from a device that isn't up to date.** The cloud never merges.

## Cloud (`supabase/schema.sql`)

- `diary_heads (owner_id, space, epoch, seq, published_seq, held_back)`: the diary's version number. `epoch`
  changes if the cloud diary is ever cleared or put back to an earlier copy, which makes devices start again with a first sync.
- `diary_records (owner_id, space, kind, uid, data, deleted, cause, device, changed_at, seq)`: every record,
  private notes included. References are uids. A deleted record keeps its data for 90 days; `cause`
  names the pupil, lesson or skill whose deletion took it along.
- `diary_pushes (owner_id, space, seq, push)`: every push that arrived, for a year.
- All three are reachable only through functions, never by pupils or data readers.
- `space` is `live` for app.devilsdriving.com and native builds, `test` for any other host, so
  previews and localhost can never touch the real diary.

| Function | |
| --- | --- |
| `pull_diary` | everything newer than the device's cursor, in one JSON value |
| `push_diary` | writes a batch, only if the device's cursor equals `seq`; otherwise `stale` |
| `publish_diary` | (first time: keeps invitations the diary's first device didn't know of) rebuilds the tables pupils and readers see, with every pupil in them but no private details of those not invited; live only, its own transaction. Leaves out, and counts in `held_back`, pupils another account has invited; takes over ones it has published but not invited |
| `claim_lesson_requests` | hands an up-to-date device the helper's waiting requests for ten minutes |

Once a diary is published, direct writes to the published tables by an old version of the app are ignored,
and it no longer sees helpers' requests. Its skills and instructors fail with an error instead, and it stops
backing up, until it is reloaded: the first publish changes those tables' key to `(owner_id, uid)`, since a
diary moved to another account keeps its ids.

## Device (`src/db/sync/`)

- `sync_changes (kind, uid, changed_at, rev, force)`: triggers mark every insert, update and delete.
- Rows without a mark are never treated as deleted, only as lost, and are put back.
- `sync_records (kind, uid, data, deleted, cause, changed_at)`: each record as the cloud last had it (the base).
- `sync_state`: owner, epoch, cursor, device id, `pushes` (pushes not yet answered, and what they sent), and a `generation` that goes up when the device is
  erased or unlinked, so a sync under way at the time gives up.
- `exclusive.ts` makes the app's own statements wait while a merge runs, so a merge is one ordinary
  transaction that nothing else can slip into. Network calls happen outside it.

A marked record is really changed only if it differs from its base, so rows written by a merge mark
themselves, are found equal, and are dropped.

Merging one record that arrived, per group of fields (a lesson's date, start and length move together):
- Changed on one side only: that side.
- Changed on both: the later change; the other version goes in a notice.
- Deleted on one side, changed on the other: **the change wins**, and brings back everything the
  deletion took along. Deleted there and untouched here: deleted.
- One of the `pushes` turns out to have arrived (only its reply was lost): what it sent becomes the base, so
  what other devices did since counts as later. The device id alone won't do: a phone restored from an older
  copy of itself would take its own later edits for lost replies.
- Pupil app access removed on either side stays removed, except on a first sync, where an empty email may
  only mean an old copy.

## First sync on a device

- Cloud empty, device blank: nothing is sent; an old backup is offered.
- Cloud empty, device has a diary: sent whole. If the account has no backups yet, the app asks first.
- Cloud has a diary, device blank (no pupils, and nothing set up on it either): the seeded rows are dropped and the device fills up.
- Both: a backup, then skills and instructors are paired by name, records on one
  side only are kept, and differences go to the cloud unless edited here later, with a notice.

## Safety

- A wiped device has no bases, so it can never send a delete.
- "Erase all data" signs out and clears this device only, in one transaction.
- A restored backup is sent as new changes (`force`), so it wins everywhere, until
  the push carrying it has arrived.
- A device linked to one account won't sync with another until it is unlinked, which keeps the diary.
- Screens, Settings included, save only the fields that were changed on them, so a stale form can't undo another device's
  edit. If the same field was changed elsewhere meanwhile, the form wins and a notice holds what it replaced.
- Notices are never shortened: a version that lost may exist nowhere else.
- While syncing fails, backups carry on. A warning after a sync (publishing failed) doesn't stop a restore.
- Every request gives up after three minutes (`lib/supabase.ts`), or a dead connection would stop all syncing.
- A deleted pupil's own theory practice stays in the cloud for 90 days, in case the pupil is brought back.
- Each device has its own backup slots.
- A helper's booking and its outcome are sent in the same push, before anything is written on the device;
  the lesson then arrives with the next pull, like any other device's change.

## Adding a synced column

Add it to `TABLES` in `records.ts` in the same release as its migration, and have the migration fill it from
`sync_records.data`, with the table's update trigger dropped meanwhile (`ensureChangeTracking` puts it back): a
device that updates later may already have been sent the values. See `migrateToV11`.

# Backup and restore (NFR 7.3)

YESE keeps all school data in one PostgreSQL database on Neon. This page says
what protects that data, what each protection covers, and how to restore.
Figures are Neon's as of December 2026; check the Neon plans page before
relying on them.

## What protects the data

| Layer | What it covers | How far back | Who runs it |
|---|---|---|---|
| Neon instant restore | The whole production branch, to any second | Free plan: 6 hours (1 GB of changes). Launch: 1 day by default, up to 7 days. Scale: up to 30 days | Neon, continuously |
| Neon snapshots | A copy of the production branch kept until deleted | Free plan: 1 manual snapshot. Launch and Scale: 100, and scheduled snapshots (daily, weekly, monthly) | Super Admin, from the Neon console |
| School data package | One school's data as a JSON file (Platform → Schools → Export data) | As old as the file kept | Super Admin, or the school's management for its own school |
| Code | The application, migrations and seed | Every commit | GitHub |

Instant restore and snapshots work on the **root branch** (production) only.
The developer branches (`dev-gildas`, `marc-dev`, `Demo`) are reset from their
parent instead.

## What is not in a backup unless kept separately

- **`DATA_KEY`** (backend environment). It protects everyone's two-step
  verification secrets, the schools' Mobile Money keys, the students' health
  records and the verification codes printed on receipts and transcripts. A
  restored database used with a different key cannot open them: every
  two-step verification has to be set up again, each school re-enters its
  Mobile Money keys, health records show "cannot be read" and must be typed
  again, and receipt and transcript codes no longer verify.
  Keep `DATA_KEY` in a password manager, never in the repository, and never
  change it.
- **`JWT_SECRET`**. A new one only signs everybody out, unless `DATA_KEY` is
  not set: then the data key is derived from `JWT_SECRET` (allowed in
  development only), and changing it has the effects above. Production must
  set `DATA_KEY`.
- **Document files are in the database** (student documents), so they are
  covered by Neon. They are not inside the school data package (it lists
  them; each file is downloaded from the student's record).

## Routine

1. **Before every migration in production** (`pnpm db:deploy`): take a Neon
   snapshot of the production branch, named `before-<migration name>`.
2. **Every week** (or on the paid plan, a scheduled weekly snapshot): take a
   snapshot named `weekly-<date>`; delete those older than a month.
3. **At the end of each term**: export each school's data package and keep
   the files in OpenTek's storage (not on a personal computer: they contain
   personal data of students and parents).
4. **When a school leaves**: export its package, give it to the school, then
   suspend it.

## Restoring

### A mistake made a few hours ago (whole platform)

1. Neon console → the project → **Restore** (instant restore) on the
   production branch.
2. Choose the time just before the mistake. Neon restores the branch in place
   and keeps the previous state as a backup branch.
3. Restart the backend (it reconnects by itself, but a restart clears the
   cached school list).
4. Everything after the chosen time is lost for **every school**: tell the
   schools which period to re-enter.

### A mistake older than the history window

1. Neon console → **Snapshots** → restore the latest snapshot taken before the
   mistake into a **new branch** first.
2. Check it: point a local backend at that branch (its own connection string
   in your `.env`), sign in, look at the data.
3. Then restore that snapshot onto production, or copy the rows needed from
   the new branch.

### One school's data only

The platform keeps all schools in one database, so Neon restores every
school. For one school:

1. Restore to a **new branch** (instant restore or snapshot) at the right time.
2. Copy that school's rows (`tenant_id` = the school) for the tables concerned
   from the new branch to production, with the Super Admin present. Every
   school table carries `tenant_id`.
3. Delete the temporary branch.

## Checking that restores work

Once a term, restore the latest snapshot to a new branch, run
`pnpm db:deploy` against it (it should say "No pending migrations"), sign in
to a school on it, and delete the branch. Write the date in the table below.

| Date | Snapshot | Result | By |
|---|---|---|---|
| | | | |

## Health records sealed at rest

Health records are stored sealed (AES-256-GCM, a key derived from
`DATA_KEY`). Records saved before this was introduced stay readable and are
sealed when next saved. To seal them all at once after deploying:

    pnpm db:seal-health --check   # count the records still in plain text
    pnpm db:seal-health           # seal them (safe to run again)

Run it with the same `DATA_KEY` as the server. The school data package
(export) carries health records readable, since only the school's own
management may download a package that includes them.

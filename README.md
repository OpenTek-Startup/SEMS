# YESE — OpenTek School Enterprise Management System

Multi-tenant, modular school ERP (SEMS-ERP), built as a NestJS modular monolith
with a Next.js frontend and PostgreSQL (Neon).

| Folder | What it is |
|---|---|
| `backend/` | NestJS + Prisma API, served under `/api` (port 3001) |
| `frontend/` | Next.js + Redux Toolkit + Tailwind app (port 3000) |
| `documentation/` | SRS, data model / ERDs, implementation timeline, mockups |

## Run it locally

Requirements: Node.js 24.9+ (NestJS 12 is ESM-only), pnpm.

```bash
# 1. Backend
cd backend
cp .env.example .env        # then paste your Neon DATABASE_URL and DIRECT_URL, and a JWT_SECRET
pnpm install                # also generates the Prisma client
pnpm db:status              # checks the database connection and migrations
pnpm db:migrate             # applies migrations that are not in your database yet
pnpm db:generate            # regenerates the Prisma client (Prisma 7: migrate does not do it)
pnpm db:seed                # demo schools, staff, students, marks (prints a one-time password)
pnpm start:dev              # http://localhost:3001/api/health

# 2. Frontend (second terminal)
cd frontend
cp .env.example .env.local
pnpm install
pnpm dev                    # http://localhost:3000 shows the system status
```

The home page shows whether the frontend, backend and database are all connected.

## Signing in (development)

- Open http://localhost:3000/login. In development the school comes from
  `NEXT_PUBLIC_TENANT` in `frontend/.env.local` (sent as the `X-Tenant` header);
  in production it comes from the subdomain (`northfield.yese.app`) and the
  backend ignores the header.
- To change school in development, use the **School** list at the top of the
  sign-in form: Northfield, Sunrise, Bright Future (primary), Mount Cameroon
  Institute (university), Platform (Super Admin), or another school code.
  The choice is kept in this browser only.
- Seeded accounts (school code in brackets):
  - Northfield (`northfield`, secondary): `admin@northfield.school`, the
    teacher `b.ngwa@northfield.school` (Mathematics), the Exam Officer
    `exams@northfield.school`, the Bursar `bursar@northfield.school`, and the
    parent `parent@northfield.school` (two children in Form 1 A, parent portal)
  - Sunrise (`sunrise`, secondary): `admin@sunrise.school`
  - Bright Future (`brightfuture`, primary): `admin@brightfuture.school`, the
    Class 6 teacher `m.tanyi@brightfuture.school`
  - Mount Cameroon Institute (`mountcameroon`, university): `admin@mountcameroon.edu`,
    the lecturer `c.ebot@mountcameroon.edu`, the Registrar `registrar@mountcameroon.edu`
  - the platform Super Admin `superadmin@yese.local` (signs in with no school)

  They all use the password printed by `pnpm db:seed` (or `SEED_DEFAULT_PASSWORD`)
  and must change it at first sign-in. `pnpm db:set-password <email> <password> <school>`
  gives an account a new one.
- Sessions end after 15 minutes without activity (`SESSION_IDLE_MINUTES`).
- Every backend route needs a signed-in user unless it is marked `@Public()`.

## What is built

| Module | Pages | Backend (`backend/src/modules/`) |
|---|---|---|
| Platform: schools and modules | Platform | `platform` |
| Users, roles, permissions, audit log | Users, Audit log | `core/auth`, `users`, `audit` |
| Academic structure: years, terms, classes, subjects, teachers | Academic structure | `academic`, `teaching` |
| Staff | Staff | `staff` |
| Students and enrollment | Students, Classes | `students`, `enrollment` |
| Assessment: mark sheets, submit, validate, lock, override | Assessment | `assessment` |
| Results: term results, publication, year results | Results | `results` |
| School dashboard | Home (dashboard) | `dashboard` |
| Attendance: daily registers, chronic absence alerts | Attendance | `attendance` |
| Timetable: bell times, weekly timetable per class and per teacher; a teacher or a room is never in two classes at once | Timetable | `timetable` |
| Staff leave: requests with yearly balances, review then approval, substitute teachers for the missed lessons | Staff leave | `leave` |
| Calendar: term dates, exams, holidays and meetings, each shown to the people it concerns | Calendar | `calendar` |
| Staff attendance: check-in and check-out on the school clock, the office register, lateness and metrics | Staff attendance | `staffattendance` |
| Notifications: a bell for everyone; notices to everyone, staff or parents; absence alerts and fee reminders to guardians, each at most once; urgent ones by WhatsApp, falling back to SMS then email (channels set in `.env`), with the result for every recipient | Notifications (and the bell) | `notifications` |
| Messaging: one-to-one conversations between teachers and parents and between staff; parents write only to their children's teachers and never to administrators (the communication firewall); unread badge | Messages | `messaging` |
| Payroll: salary scales, allowances, deductions (percentages, fixed amounts, progressive bands), unpaid days, monthly payroll approved then locked, printable payslips, register CSV | Payroll | `payroll` |
| Syllabus progress: planned topics per class and subject, coverage by section, progress against the dates, CSV report | Syllabus progress | `syllabus` |
| Budget & expenses: department budgets per category, expenses paid against them, alerts at 80% and overdrafts only with approval | Budget & expenses | `budget` |
| School shop: uniforms, textbooks, meal vouchers and stationery; stock, reorder alerts, sales with receipts, takings | Inventory & shop | `inventory` |
| Financial reports: cashier day, fee aging (1–30, 31–60, 61–90, 90+ days late), revenue against expenditure by day, week or month; CSV | Financial reports | `analytics` |
| Security: two-step verification (authenticator app, recovery codes) required by default for finance, budget, payroll and report users, whose finance permissions wait until it is on; receipt verification codes checked on the public page /verify-receipt | Security; Check a receipt | core, `finance` |
| Finance: fee items per class, balances, payments with numbered receipts, voids (never deleted), cashier collections | Fees & payments | `finance` |
| Guardians and parent portal: parent accounts linked to children; parents see published results, report cards, attendance and fees | My children; student page | `student` |

Grading follows the school's tier, each with a default profile
(`backend/src/modules/results/grading.ts`):

| Tier | Marks | Subject weight | Result |
|---|---|---|---|
| Primary | /20, pass 10 | all equal | average, rank, remark |
| Secondary | /20, pass 10 | coefficients | average, rank, remark |
| University (Cameroon LMD) | /20, pass 10 | credits | letter grade, GPA on 4.00, credits earned, no ranks |

Assessments are weighted (e.g. sequences, or CA 30 / exam 70), absent students
are left out of the average, and ranks are shared (1, 2, 2, 4). A school can
change its profile (scale 10/20/100, pass mark, weighting, ranks, grade bands)
with `PUT /api/results/grading`. The rules live in the `*-rules.ts` and
`grading.ts` files and are unit-tested.
`backend/src/modules/results/REPORT_CARD_DATA.md` describes the report card data.

The demo seed sets up four configurations, one per kind of school:

- **Northfield** (general secondary): every module is active. Form 1 A has a
  complete First Term (ready to publish); the other classes are in the middle
  of Sequence 2.
- **Sunrise** (technical and commercial): only Students, Staff and Academic
  structure are active, with its own classes, subjects, staff and students.
  Enrollment, Assessment and Results stay off, so their pages are hidden.
- **Bright Future** (primary): Class 1 to Class 6 with class teachers, every
  subject weighing the same, Test 1 and Test 2 per term. Class 6 A has a
  complete First Term.
- **Mount Cameroon Institute of Technology** (university, Cameroon LMD):
  Software Engineering L2 and Telecommunications L2, courses with credits,
  two semesters, Continuous Assessment (30%) and Final Exam (70%). Software
  Engineering L2 has a complete First Semester: letter grades, GPA, credits,
  printed as transcripts.

## Hosted demo

The demo runs on free plans: the API and the web app on **Render**
(`render.yaml`: `yese-api` and `yese-web`), the database on a separate
**Neon branch** (`demo`). Vercel's free plan cannot deploy a private
repository of a GitHub organization, so the web app is on Render too.

- Render: New → Blueprint → this repository. Set `DATABASE_URL`, `DIRECT_URL`
  (the Neon `demo` branch) and `FRONTEND_URL` for `yese-api`, and `BACKEND_URL`
  for `yese-web`. Each is the other service's address, `https://….onrender.com`,
  with no slash at the end. Each API deploy runs `pnpm db:deploy` (pending
  migrations), then starts the API.
- `yese-web` forwards `/api` to the API (`BACKEND_URL`), so the sign-in cookie
  stays on one site. `NEXT_PUBLIC_SCHOOL_SWITCH=on` keeps the school box on
  the sign-in page.
- Demo data: from your computer, with `DATABASE_URL` and `DIRECT_URL` of the
  `demo` branch and `SEED_DEFAULT_PASSWORD` set, run `pnpm db:deploy` then
  `pnpm db:seed` in `backend`.
- `TENANT_HEADER=allow` lets the school box of the sign-in page choose the
  school (no sub-domain per school on the demo). The free Render plan sleeps
  after 15 minutes: the first page after a pause takes about a minute.

## Useful commands

| Where | Command | Does |
|---|---|---|
| backend | `pnpm test` / `pnpm test:e2e` | unit / API tests (no database needed) |
| backend | `pnpm db:migrate` | create and apply a migration after editing `prisma/schema.prisma` |
| backend | `pnpm db:generate` | regenerate the Prisma client (needed after every schema change or pull) |
| backend | `pnpm db:studio` | browse the database |
| frontend | `pnpm lint` / `pnpm typecheck` | lint / type-check |

## Working together

- Branch from `main` (`feature/<short-name>`, `fix/<short-name>`) and open a pull request.
- CI (GitHub Actions) must pass, and the other developer reviews before merging.
- Commit messages: `feat(backend): …`, `fix(frontend): …`, `chore: …`.
- Never commit `.env` files or the generated Prisma client (`backend/src/generated/`).

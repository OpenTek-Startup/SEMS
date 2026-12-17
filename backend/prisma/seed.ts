/**
 * YESE development seed — safe to run many times (everything is upserted).
 *
 * Creates:
 *  - the module catalogue and the permission catalogue
 *  - one platform Super Admin
 *  - two demo schools (Northfield, Sunrise) from SRS v1.2 §3.3
 *  - the four base roles per school, plus an "Exam Officer" custom role at Northfield
 *  - one administrator account per school
 *  - a demo academic structure for Northfield (year, terms, classes, sections, subjects)
 *  - demo staff records for Northfield, and the teacher account of Ngwa Brenda
 *  - demo teacher assignments for Northfield (2026-2027)
 *  - demo assessments for Northfield: Sequences 1 and 2 of the First Term, for every assigned class
 *  - demo students for Northfield, enrolled in Form 1 A, Form 1 B and Form 2 A (2026-2027)
 *  - demo marks: Sequence 1 marked and locked (so Results shows a ranking), Sequence 2 being marked
 *  - Form 1 A complete for the First Term (both sequences locked), so its results can be published in a demo
 *  - an Exam Officer account at Northfield (exams@northfield.school)
 *  - finance at Northfield: fee items by level, payments in Form 1 A, and a Bursar (bursar@northfield.school)
 *  - a parent at Northfield (parent@northfield.school) linked to two students of Form 1 A
 *  - a weekly timetable at Northfield, Bright Future and Mount Cameroon (bell times and lessons, no teacher clashes)
 *  - staff leave at the same schools: one request waiting for review, one waiting for the final decision
 *  - a master calendar at the same schools: public holidays, exam weeks, staff and parent-teacher meetings
 *  - staff attendance at the same schools: the last ten working days of every staff member
 *  - syllabus plans at the same schools: four units a term per subject, with coverage up to today
 *  - budgets at the same schools: four departments with expenses already paid; the Bursar records expenses
 *  - a school shop at the same schools: nine items, two to reorder, a few sales; the Bursar sells
 *  - financial reports wherever Finance is active; the Bursar sees them
 *  - student logins at the secondary school and the university (none at the primary school)
 *  - notifications at the same schools, with a welcome notice in everyone's bell
 *  - messaging at the same schools, with one parent-teacher conversation to show
 *  - payroll at the same schools: salary scales, every staff member's pay, example deductions,
 *    last month's payroll approved; the Bursar prepares payrolls
 *  - Sunrise, the second configuration: only students, staff and academic structure are active,
 *    with its own classes, subjects (technical and commercial), staff and students
 *  - Bright Future, a primary school: Class 1 to Class 6, every subject weighs the same,
 *    Test 1 and Test 2 per term; Class 6 A has a complete First Term
 *  - Mount Cameroon Institute, a university (Cameroon LMD): two programmes at Level 2,
 *    courses with credits, semesters, Continuous Assessment (30%) and Final Exam (70%);
 *    Software Engineering L2 has a complete First Semester (letter grades, GPA, credits)
 *
 * Passwords: set SEED_DEFAULT_PASSWORD in .env to choose one. Otherwise a random
 * password is generated and printed ONCE at the end. Every seeded account must
 * change its password at first sign-in.
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../src/generated/prisma/client';
import type {
  InstitutionType,
  ModuleCategory,
  RoleArchetype,
} from '../src/generated/prisma/enums';
import { baseRolesFor, PARENT_PERMISSIONS, STUDENT_PERMISSIONS, TEACHER_PERMISSIONS } from '../src/core/tenancy/school-template';
import { needsLogin, studentLogin } from '../src/modules/students/student-accounts-rules';
import { computePayslip, EXAMPLE_DEDUCTIONS, unpaidDaysOf, workingDaysOf } from '../src/modules/payroll/payroll-rules';
import { DEFAULT_PERIODS, type PeriodInput } from '../src/modules/timetable/timetable-rules';
import { addMonths, dueDate, firstStart, invoiceNumber, invoiceSeq, monthlyPrice } from '../src/modules/platform/billing-rules';
import { planName } from '../src/modules/platform/platform-rules';

// ------------------------------------------------------------ connection
//
// Neon puts an idle database to sleep; the first connections while it wakes,
// or during a short network drop, can be closed by the server (P1017
// "Server has closed the connection"). The seed waits for the database, and
// retries any query whose connection was lost (never other errors). Every
// step of the seed skips what already exists, so running it again is safe.

const CONNECTION_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024']);
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];

function connectionLost(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { code?: unknown; message?: unknown; meta?: { driverAdapterError?: unknown } };
  if (typeof e.code === 'string' && CONNECTION_CODES.has(e.code)) return true;
  const text = `${String(e.message ?? '')} ${String(e.meta?.driverAdapterError ?? '')}`;
  return /ConnectionClosed|Connection terminated|Server has closed the connection|SocketTimeout|Query read timeout|timeout expired|connection timeout|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN/i.test(text);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withRetry<T>(what: string, run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      if (!connectionLost(err) || attempt >= RETRY_DELAYS_MS.length) throw err;
      console.warn(`  The database connection dropped (${what}); trying again in ${RETRY_DELAYS_MS[attempt] / 1000} s (${attempt + 2}/${RETRY_DELAYS_MS.length + 1})…`);
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL!,
    // A dropped connection must fail, not wait forever: then it is retried.
    max: 4,
    keepAlive: true,
    connectionTimeoutMillis: 20_000,
    query_timeout: 60_000,
    idleTimeoutMillis: 10_000,
  }),
}).$extends({
  query: {
    $allModels: {
      $allOperations({ model, operation, args, query }) {
        return withRetry(`${model}.${operation}`, () => query(args));
      },
    },
  },
});

/** Shows each step as it starts, so a slow connection does not look frozen. */
async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
  const started = Date.now();
  process.stdout.write(`    ${label}…`);
  const result = await run();
  process.stdout.write(` done (${((Date.now() - started) / 1000).toFixed(1)} s)\n`);
  return result;
}

/** Wakes the database before the seed starts (an idle Neon database can take a few seconds). */
async function wakeDatabase() {
  console.log('Connecting to the database…');
  await withRetry('connect', () => prisma.$queryRaw`SELECT 1`);
}

// ------------------------------------------------------------ catalogues

const MODULES: {
  code: string;
  name: string;
  category: ModuleCategory;
  description: string;
  dependsOn: string[];
}[] = [
  { code: 'core', name: 'Core platform', category: 'core', description: 'Tenancy, users, roles, settings, audit', dependsOn: [] },
  { code: 'student', name: 'Students', category: 'business', description: 'Student and guardian registry', dependsOn: [] },
  { code: 'staff', name: 'Staff', category: 'business', description: 'Teaching and non-teaching staff', dependsOn: [] },
  { code: 'academic', name: 'Academic structure', category: 'business', description: 'Years, terms, classes, subjects', dependsOn: [] },
  { code: 'enrollment', name: 'Enrollment', category: 'business', description: 'Students into sections per year', dependsOn: ['student', 'academic'] },
  { code: 'attendance', name: 'Attendance', category: 'business', description: 'Registers and attendance reports', dependsOn: ['enrollment'] },
  { code: 'assessment', name: 'Assessment', category: 'business', description: 'Assessments, marks, validation, locking', dependsOn: ['academic', 'enrollment'] },
  { code: 'results', name: 'Results & report cards', category: 'business', description: 'Averages, ranks, report cards', dependsOn: ['assessment'] },
  { code: 'timetable', name: 'Timetable', category: 'business', description: 'Bell times and the weekly timetable of classes and teachers', dependsOn: ['academic'] },
  { code: 'leave', name: 'Staff leave', category: 'business', description: 'Leave requests, balances, two-step approval and substitute teachers', dependsOn: ['staff'] },
  { code: 'calendar', name: 'Calendar', category: 'business', description: 'Master calendar: term dates, exams, holidays and meetings', dependsOn: ['academic'] },
  { code: 'staffattendance', name: 'Staff attendance', category: 'business', description: 'Staff check-in and check-out, lateness and attendance metrics', dependsOn: ['staff'] },
  { code: 'syllabus', name: 'Syllabus progress', category: 'business', description: 'Planned topics per class and subject, coverage by section, progress reports', dependsOn: ['academic'] },
  { code: 'budget', name: 'Budget & expenses', category: 'business', description: 'Department budgets, expenses paid against them, overdraft alerts', dependsOn: ['academic'] },
  { code: 'inventory', name: 'Inventory & shop', category: 'business', description: 'Uniforms, textbooks, meal vouchers and stationery: stock, reorder alerts, sales', dependsOn: [] },
  { code: 'payroll', name: 'Payroll', category: 'business', description: 'Salary scales, allowances, deductions, monthly payroll and payslips', dependsOn: ['staff'] },
  { code: 'messaging', name: 'Messaging', category: 'business', description: 'Conversations between teachers, parents and staff, behind the communication firewall', dependsOn: ['staff'] },
  { code: 'discipline', name: 'Discipline', category: 'business', description: 'Commendations, infractions, sanctions and suspensions on the student record; parents see them in the portal', dependsOn: ['student'] },
  { code: 'clubs', name: 'Clubs & teams', category: 'business', description: 'Clubs, teams and societies with a staff patron; members, roles and history', dependsOn: ['student'] },
  { code: 'homework', name: 'Homework & assignments', category: 'business', description: 'Teachers set work with deadlines and textbook pages; students hand in online; parents follow', dependsOn: ['academic', 'enrollment'] },
  { code: 'notifications', name: 'Notifications', category: 'business', description: 'The bell, notices, absence alerts and fee reminders by WhatsApp, SMS or email', dependsOn: [] },
  { code: 'analytics', name: 'Financial reports', category: 'business', description: 'Cashier day, fee aging, revenue against expenditure', dependsOn: ['finance'] },
  { code: 'finance', name: 'Finance', category: 'business', description: 'Fees, invoices, payments, receipts', dependsOn: ['student'] },
  { code: 'comms', name: 'Communication', category: 'extension', description: 'Notifications, announcements, parent portal', dependsOn: ['student'] },
];

/**
 * Demo activations (Module Registry). Core is always on and not listed.
 * Northfield runs the full academic chain; Sunrise has only just started.
 */
const ACTIVE_MODULES: Record<string, string[]> = {
  northfield: ['student', 'staff', 'academic', 'enrollment', 'attendance', 'assessment', 'results', 'finance'],
  sunrise: ['student', 'staff', 'academic'],
  brightfuture: ['student', 'staff', 'academic', 'enrollment', 'attendance', 'assessment', 'results'],
  mountcameroon: ['student', 'staff', 'academic', 'enrollment', 'attendance', 'assessment', 'results'],
};

// code -> description. The module is the first segment of the code.
const PERMISSIONS: Record<string, string> = {
  'core.user.view': 'View user accounts',
  'core.user.manage': 'Create, edit and disable user accounts',
  'core.role.manage': 'Create and edit custom roles and assign roles',
  'core.settings.manage': 'Change school settings',
  'core.audit.view': 'View the audit log',
  'student.record.view': 'View student records',
  'student.record.edit': 'Create and edit students',
  'student.guardian.manage': 'Manage guardians',
  'staff.record.view': 'View staff records',
  'staff.record.edit': 'Create and edit staff',
  'academic.structure.view': 'View years, terms, classes and subjects',
  'academic.structure.manage': 'Manage years, classes and subjects',
  'academic.teacher.assign': 'Assign teachers to subjects and sections',
  'timetable.schedule.manage': 'Set the bell times and build the weekly timetable',
  'leave.request.review': 'Review staff leave requests (first step)',
  'leave.request.approve': 'Approve or refuse staff leave (final step)',
  'leave.cover.manage': 'Arrange substitute teachers during staff leave',
  'leave.policy.manage': 'Set the leave entitlements of the school',
  'calendar.event.manage': 'Add, change and remove events of the school calendar',
  'staffattendance.record.manage': 'Keep the daily staff attendance register',
  'staffattendance.report.view': 'View staff attendance metrics',
  'staffattendance.policy.manage': 'Set the working day used for staff lateness',
  'syllabus.plan.manage': 'Write the syllabus plan of each class and subject',
  'syllabus.coverage.manage': 'Record syllabus coverage for any class',
  'budget.plan.manage': 'Set department budgets and void expenses',
  'budget.expense.record': 'Record expenses against a budget',
  'budget.overdraft.approve': 'Approve an expense that takes a budget line over its limit',
  'budget.report.view': 'View budgets, spending and alerts',
  'inventory.item.manage': 'Manage shop items, prices, deliveries and stock counts',
  'inventory.sale.record': 'Sell at the school shop',
  'inventory.sale.void': 'Void a shop sale (the items go back in stock)',
  'inventory.report.view': 'View stock, reorder alerts and shop takings',
  'payroll.setup.manage': 'Set salary scales, staff pay and deductions',
  'payroll.run.manage': 'Compute and recompute a monthly payroll',
  'payroll.run.approve': 'Approve (lock) or cancel a payroll',
  'payroll.report.view': 'View payrolls, every payslip and the payroll register',
  'notifications.broadcast.send': 'Send notices to everyone, the staff or the parents (emergency notices also by WhatsApp, SMS or email)',
  'notifications.alerts.send': 'Send absence alerts and fee reminders to guardians',
  'notifications.log.view': 'See what was sent, to whom and through which channel',
  'discipline.incident.log': 'Record commendations and infractions (and see those one recorded)',
  'discipline.record.view': "See every student's conduct record and the school's discipline log",
  'discipline.sanction.manage': 'Give sanctions, suspensions and expulsions, and void conduct records',
  'clubs.view': 'See clubs and teams and their members; patrons run their own club',
  'clubs.manage': 'Create, change and close clubs; run every club',
  'student.health.view': "Read students' health records (every reading is audited)",
  'student.health.edit': "Change students' health records",
  'homework.assignment.manage': 'Set, publish and grade homework for the classes one teaches',
  'homework.oversee': 'See and manage the homework of every class',
  'messaging.family.contact': 'Write to any parent (the school office), not only the parents of students one teaches',
  'analytics.finance.view': 'View the financial reports (cashier day, fee aging, revenue and expenditure)',
  'enrollment.enroll': 'Enroll students',
  'enrollment.withdraw': 'Withdraw students',
  'attendance.register.take': 'Take attendance registers',
  'attendance.register.edit_late': 'Edit past registers',
  'attendance.report.view': 'View attendance reports',
  'assessment.create': 'Create assessments',
  'assessment.marks.enter': 'Enter marks',
  'assessment.marks.validate': 'Validate marks',
  'assessment.marks.lock': 'Lock marks',
  'assessment.marks.override': 'Change a locked mark',
  'results.compute': 'Compute results',
  'results.reportcard.generate': 'Generate report cards',
  'results.publish': 'Publish results',
  'results.transcript.issue': 'Issue and void official transcripts',
  'finance.fees.manage': 'Manage fee structures',
  'finance.payment.record': 'Record payments',
  'finance.mobile_money.manage': "Set up the school's Mobile Money account (provider and keys)",
  'finance.payment.void': 'Void or reverse payments',
  'finance.report.view': 'View finance reports',
  'finance.reduction.manage': 'Grant and revoke scholarships and bursaries; set the sibling discount',
  'finance.invoice.issue': 'Issue and void invoices',
  'student.portal.view': 'See own linked children: published results, attendance, fees (parent portal)',
  'student.self.view': 'A student: see own class, timetable, published results, attendance and fees (student portal)',
};

const EXAM_OFFICER_PERMISSIONS = [
  'student.record.view',
  'academic.structure.view',
  'attendance.report.view',
  'assessment.marks.validate',
  'assessment.marks.lock',
  'assessment.marks.override',
  'results.compute',
  'results.reportcard.generate',
  'results.publish',
  'results.transcript.issue',
];

/** A Discipline Master (the SRS "Discipline Officer"): conduct records school-wide. */
const DISCIPLINE_MASTER_PERMISSIONS = ['student.record.view', 'discipline.record.view', 'discipline.incident.log', 'discipline.sanction.manage'];

const BURSAR_PERMISSIONS = [
  'student.record.view',
  'academic.structure.view',
  'finance.fees.manage',
  'finance.payment.record',
  'finance.payment.void',
  'finance.report.view',
  'finance.reduction.manage',
  'finance.invoice.issue',
  'finance.mobile_money.manage',
  'budget.expense.record',
  'budget.report.view',
  'inventory.sale.record',
  'inventory.report.view',
  'analytics.finance.view',
  'payroll.run.manage',
  'payroll.report.view',
];

const SCHOOLS: { slug: string; name: string; type: InstitutionType; adminEmail: string; adminFirst: string; adminLast: string }[] = [
  { slug: 'northfield', name: 'Northfield Bilingual College', type: 'secondary', adminEmail: 'admin@northfield.school', adminFirst: 'M.', adminLast: 'Ndzana' },
  { slug: 'sunrise', name: 'Sunrise Comprehensive College', type: 'secondary', adminEmail: 'admin@sunrise.school', adminFirst: 'School', adminLast: 'Administrator' },
  { slug: 'brightfuture', name: 'Bright Future Nursery and Primary School', type: 'primary', adminEmail: 'admin@brightfuture.school', adminFirst: 'Head', adminLast: 'Teacher' },
  { slug: 'mountcameroon', name: 'Mount Cameroon Institute of Technology', type: 'university', adminEmail: 'admin@mountcameroon.edu', adminFirst: 'Academic', adminLast: 'Affairs' },
];

/** Northfield's demo academic structure (only missing rows are created). */
const DEMO_YEAR = { name: '2026-2027', start: '2026-09-07', end: '2027-06-30' };
const DEMO_TERMS = [
  { name: 'First Term', start: '2026-09-07', end: '2026-12-11' },
  { name: 'Second Term', start: '2027-01-04', end: '2027-03-26' },
  { name: 'Third Term', start: '2027-04-12', end: '2027-06-30' },
];
const DEMO_SUBJECTS: [code: string, name: string][] = [
  ['MATH', 'Mathematics'],
  ['ENG', 'English Language'],
  ['FRE', 'French'],
  ['PHY', 'Physics'],
  ['CHEM', 'Chemistry'],
  ['BIO', 'Biology'],
  ['HIST', 'History'],
  ['GEO', 'Geography'],
  ['CS', 'Computer Science'],
  ['CIV', 'Citizenship Education'],
];
const LOWER_COEFFICIENTS: Record<string, number> = {
  MATH: 4, ENG: 4, FRE: 3, PHY: 2, CHEM: 2, BIO: 2, HIST: 2, GEO: 2, CS: 2, CIV: 1,
};
const SIXTH_COEFFICIENTS: Record<string, number> = { MATH: 5, PHY: 5, CHEM: 4, BIO: 4, CS: 3, ENG: 2, FRE: 2 };
const DEMO_CLASSES: { name: string; level: number; sections: string[]; coefficients: Record<string, number> }[] = [
  { name: 'Form 1', level: 1, sections: ['A', 'B'], coefficients: LOWER_COEFFICIENTS },
  { name: 'Form 2', level: 2, sections: ['A', 'B'], coefficients: LOWER_COEFFICIENTS },
  { name: 'Form 3', level: 3, sections: ['A'], coefficients: LOWER_COEFFICIENTS },
  { name: 'Form 4', level: 4, sections: ['A'], coefficients: LOWER_COEFFICIENTS },
  { name: 'Form 5', level: 5, sections: ['A'], coefficients: LOWER_COEFFICIENTS },
  { name: 'Lower Sixth', level: 6, sections: ['Science'], coefficients: SIXTH_COEFFICIENTS },
  { name: 'Upper Sixth', level: 7, sections: ['Science'], coefficients: SIXTH_COEFFICIENTS },
];

/** Northfield's demo staff (only missing staff numbers are created). */
const DEMO_STAFF: {
  staffNumber: string;
  firstName: string;
  lastName: string;
  position: string;
  category: 'teaching' | 'non_teaching';
  hireDate: string;
}[] = [
  { staffNumber: 'STF-0001', firstName: 'Brenda', lastName: 'Ngwa', position: 'Mathematics teacher', category: 'teaching', hireDate: '2019-09-02' },
  { staffNumber: 'STF-0002', firstName: 'Emmanuel', lastName: 'Tabi', position: 'Physics teacher', category: 'teaching', hireDate: '2021-09-06' },
  { staffNumber: 'STF-0003', firstName: 'Grace', lastName: 'Mbah', position: 'English Language teacher', category: 'teaching', hireDate: '2018-09-03' },
  { staffNumber: 'STF-0004', firstName: 'Julien', lastName: 'Essomba', position: 'French teacher', category: 'teaching', hireDate: '2022-09-05' },
  { staffNumber: 'STF-0005', firstName: 'Rita', lastName: 'Fon', position: 'Chemistry teacher', category: 'teaching', hireDate: '2020-09-07' },
  { staffNumber: 'STF-0006', firstName: 'Peter', lastName: 'Achu', position: 'Bursar', category: 'non_teaching', hireDate: '2017-01-09' },
  { staffNumber: 'STF-0007', firstName: 'Mercy', lastName: 'Ndi', position: 'Secretary', category: 'non_teaching', hireDate: '2023-02-01' },
];

/** Who teaches each subject at Northfield in the demo year (by staff number). */
const DEMO_TEACHERS: Record<string, string> = {
  MATH: 'STF-0001',
  PHY: 'STF-0002',
  ENG: 'STF-0003',
  FRE: 'STF-0004',
  CHEM: 'STF-0005',
};

/** A demo teacher account, linked to STF-0001, to try "my classes", registers and marks. */
const DEMO_TEACHER_ACCOUNT = { email: 'b.ngwa@northfield.school', firstName: 'Brenda', lastName: 'Ngwa', staffNumber: 'STF-0001' };

/** An Exam Officer account at Northfield: validates and locks marks, publishes results. */
const DEMO_EXAM_OFFICER_ACCOUNT = { email: 'exams@northfield.school', firstName: 'Comfort', lastName: 'Ayuk' };

/**
 * Sunrise, the second demo configuration: a comprehensive (technical and
 * commercial) college that uses only students, staff and the academic
 * structure. No enrollment, marks or results: those modules are off.
 */
const SUNRISE_ACADEMIC: AcademicSetup = {
  subjects: [
    ['MATH', 'Mathematics'],
    ['ENG', 'English Language'],
    ['FRE', 'French'],
    ['ACC', 'Accounting'],
    ['COM', 'Commerce'],
    ['TD', 'Technical Drawing'],
    ['ELEC', 'Electricity'],
    ['CIV', 'Citizenship Education'],
  ],
  classes: [
    { name: 'Form 1', level: 1, sections: ['Commercial', 'Industrial'], coefficients: { MATH: 3, ENG: 3, FRE: 3, ACC: 2, COM: 2, TD: 2, ELEC: 2, CIV: 1 } },
    { name: 'Form 2', level: 2, sections: ['Commercial', 'Industrial'], coefficients: { MATH: 3, ENG: 3, FRE: 3, ACC: 2, COM: 2, TD: 2, ELEC: 2, CIV: 1 } },
    { name: 'Form 3', level: 3, sections: ['Accounting', 'Electricity'], coefficients: { MATH: 3, ENG: 2, FRE: 2, ACC: 4, COM: 3, TD: 3, ELEC: 4, CIV: 1 } },
  ],
};
const SUNRISE_STAFF: typeof DEMO_STAFF = [
  { staffNumber: 'STF-0001', firstName: 'Joseph', lastName: 'Nfor', position: 'Accounting teacher', category: 'teaching', hireDate: '2016-09-05' },
  { staffNumber: 'STF-0002', firstName: 'Agnes', lastName: 'Ekane', position: 'Commerce teacher', category: 'teaching', hireDate: '2020-09-07' },
  { staffNumber: 'STF-0003', firstName: 'Paul', lastName: 'Ngando', position: 'Technical Drawing teacher', category: 'teaching', hireDate: '2019-09-02' },
  { staffNumber: 'STF-0004', firstName: 'Hope', lastName: 'Asong', position: 'Electricity teacher', category: 'teaching', hireDate: '2021-09-06' },
  { staffNumber: 'STF-0005', firstName: 'Martin', lastName: 'Ewane', position: 'Workshop technician', category: 'non_teaching', hireDate: '2018-01-08' },
];
const SUNRISE_STUDENTS = {
  groups: [
    { cls: 'Form 1', section: 'Commercial', count: 12, born: 2014 },
    { cls: 'Form 1', section: 'Industrial', count: 10, born: 2014 },
  ],
  enroll: false, // the enrollment module is off at Sunrise
  nameOffset: 11,
};

/**
 * The other two tiers, so every kind of school can be shown and tested.
 * Each runs the full academic chain; grading follows the school's tier
 * (results/grading.ts): equal subjects for primary, LMD credits and GPA for
 * the university.
 */
interface DemoSchool {
  academic: AcademicSetup;
  staff: typeof DEMO_STAFF;
  /** staff number of whoever teaches this subject in this class */
  teacherOf: (className: string, subjectCode: string) => string | undefined;
  assessments: DemoAssessment[];
  /** the period the assessments belong to */
  period: string;
  students: { groups: typeof DEMO_ENROLLMENT; enroll: boolean; nameOffset: number; prefix?: string };
  /** this class gets a complete first period, ready to publish */
  ready: { cls: string; section: string };
  /** a teacher account linked to a staff record */
  teacher: { email: string; firstName: string; lastName: string; staffNumber: string };
  /** a role the school made itself, with an account */
  customRole?: { name: string; description: string; permissions: string[]; account: { email: string; firstName: string; lastName: string } };
}

const PRIMARY_SUBJECTS: Record<string, number> = { ENG: 1, MATH: 1, FRE: 1, SCI: 1, SST: 1, ICT: 1, ART: 1, PE: 1 };
/** Class teachers: in primary one teacher takes every subject of the class. */
const BRIGHTFUTURE_CLASS_TEACHERS: Record<string, string> = {
  'Class 1': 'STF-0001',
  'Class 2': 'STF-0002',
  'Class 3': 'STF-0003',
  'Class 4': 'STF-0004',
  'Class 5': 'STF-0005',
  'Class 6': 'STF-0006',
};
const BRIGHTFUTURE: DemoSchool = {
  academic: {
    subjects: [
      ['ENG', 'English Language'],
      ['MATH', 'Mathematics'],
      ['FRE', 'French'],
      ['SCI', 'Science and Technology'],
      ['SST', 'Social Studies'],
      ['ICT', 'Computer Studies'],
      ['ART', 'Arts and Crafts'],
      ['PE', 'Physical Education'],
    ],
    classes: [1, 2, 3, 4, 5, 6].map((n) => ({ name: `Class ${n}`, level: n, sections: ['A'], coefficients: PRIMARY_SUBJECTS })),
  },
  staff: [
    { staffNumber: 'STF-0001', firstName: 'Comfort', lastName: 'Etta', position: 'Class 1 teacher', category: 'teaching', hireDate: '2018-09-03' },
    { staffNumber: 'STF-0002', firstName: 'Beatrice', lastName: 'Ngum', position: 'Class 2 teacher', category: 'teaching', hireDate: '2020-09-07' },
    { staffNumber: 'STF-0003', firstName: 'Henry', lastName: 'Fomba', position: 'Class 3 teacher', category: 'teaching', hireDate: '2017-09-04' },
    { staffNumber: 'STF-0004', firstName: 'Judith', lastName: 'Akoh', position: 'Class 4 teacher', category: 'teaching', hireDate: '2021-09-06' },
    { staffNumber: 'STF-0005', firstName: 'Lucas', lastName: 'Ndze', position: 'Class 5 teacher', category: 'teaching', hireDate: '2019-09-02' },
    { staffNumber: 'STF-0006', firstName: 'Martha', lastName: 'Tanyi', position: 'Class 6 teacher', category: 'teaching', hireDate: '2016-09-05' },
    { staffNumber: 'STF-0007', firstName: 'Samuel', lastName: 'Ojong', position: 'Caretaker', category: 'non_teaching', hireDate: '2015-01-12' },
  ],
  teacherOf: (cls) => BRIGHTFUTURE_CLASS_TEACHERS[cls],
  assessments: [
    { name: 'Test 1', heldOn: '2026-10-09' },
    { name: 'Test 2', heldOn: '2026-11-20' },
  ],
  period: DEMO_TERMS[0].name,
  students: {
    groups: [
      { cls: 'Class 5', section: 'A', count: 16, born: 2016 },
      { cls: 'Class 6', section: 'A', count: 18, born: 2015 },
    ],
    enroll: true,
    nameOffset: 37,
    prefix: 'BF-',
  },
  ready: { cls: 'Class 6', section: 'A' },
  teacher: { email: 'm.tanyi@brightfuture.school', firstName: 'Martha', lastName: 'Tanyi', staffNumber: 'STF-0006' },
};

/** Semesters instead of terms (Cameroon LMD). */
const SEMESTERS: typeof DEMO_TERMS = [
  { name: 'First Semester', start: '2026-09-07', end: '2027-01-29' },
  { name: 'Second Semester', start: '2027-02-08', end: '2027-06-30' },
];
/** Courses of Level 2, by credits (30 per semester per programme). */
const SWE_L2: Record<string, number> = { SEN201: 6, SEN203: 6, SEN205: 5, MAT201: 5, NET201: 4, ENG201: 2, FRE201: 2 };
const TEL_L2: Record<string, number> = { TEL201: 6, TEL203: 6, NET201: 5, MAT201: 5, PRG201: 4, ENG201: 2, FRE201: 2 };
/** Lecturers by course. */
const MCIT_LECTURERS: Record<string, string> = {
  SEN201: 'STF-0001',
  SEN203: 'STF-0001',
  SEN205: 'STF-0002',
  PRG201: 'STF-0002',
  MAT201: 'STF-0003',
  NET201: 'STF-0004',
  TEL201: 'STF-0004',
  TEL203: 'STF-0005',
  ENG201: 'STF-0006',
  FRE201: 'STF-0006',
};
const MOUNTCAMEROON: DemoSchool = {
  academic: {
    subjects: [
      ['SEN201', 'Data Structures and Algorithms'],
      ['SEN203', 'Database Systems'],
      ['SEN205', 'Web Application Development'],
      ['PRG201', 'Object-Oriented Programming'],
      ['MAT201', 'Linear Algebra'],
      ['NET201', 'Computer Networks'],
      ['TEL201', 'Signals and Systems'],
      ['TEL203', 'Digital Electronics'],
      ['ENG201', 'Technical English'],
      ['FRE201', 'Functional French'],
    ],
    classes: [
      { name: 'Software Engineering L2', level: 2, sections: ['Group 1'], coefficients: SWE_L2 },
      { name: 'Telecommunications L2', level: 2, sections: ['Group 1'], coefficients: TEL_L2 },
    ],
    terms: SEMESTERS,
  },
  staff: [
    { staffNumber: 'STF-0001', firstName: 'Clement', lastName: 'Ebot', position: 'Senior Lecturer, Software Engineering', category: 'teaching', hireDate: '2014-10-01' },
    { staffNumber: 'STF-0002', firstName: 'Nadia', lastName: 'Foncha', position: 'Lecturer, Software Engineering', category: 'teaching', hireDate: '2019-10-01' },
    { staffNumber: 'STF-0003', firstName: 'Raymond', lastName: 'Ashu', position: 'Lecturer, Mathematics', category: 'teaching', hireDate: '2016-10-03' },
    { staffNumber: 'STF-0004', firstName: 'Irene', lastName: 'Mokube', position: 'Senior Lecturer, Telecommunications', category: 'teaching', hireDate: '2012-10-01' },
    { staffNumber: 'STF-0005', firstName: 'Victor', lastName: 'Nkemka', position: 'Lecturer, Electronics', category: 'teaching', hireDate: '2020-10-05' },
    { staffNumber: 'STF-0006', firstName: 'Sylvie', lastName: 'Mbappe', position: 'Language Instructor', category: 'teaching', hireDate: '2021-10-04' },
    { staffNumber: 'STF-0007', firstName: 'George', lastName: 'Enow', position: 'Registrar', category: 'non_teaching', hireDate: '2013-03-04' },
  ],
  teacherOf: (_cls, code) => MCIT_LECTURERS[code],
  // CA out of 30 and the exam out of 70, weighted 3 and 7: the course mark is CA 30% + exam 70%, on /20.
  assessments: [
    { name: 'Continuous Assessment', heldOn: '2026-11-06', maxScore: 30, weight: 3 },
    { name: 'Final Exam', heldOn: '2027-01-18', maxScore: 70, weight: 7 },
  ],
  period: SEMESTERS[0].name,
  students: {
    groups: [
      { cls: 'Software Engineering L2', section: 'Group 1', count: 16, born: 2005 },
      { cls: 'Telecommunications L2', section: 'Group 1', count: 14, born: 2005 },
    ],
    enroll: true,
    nameOffset: 71,
    prefix: 'MCIT26-',
  },
  ready: { cls: 'Software Engineering L2', section: 'Group 1' },
  teacher: { email: 'c.ebot@mountcameroon.edu', firstName: 'Clement', lastName: 'Ebot', staffNumber: 'STF-0001' },
  customRole: {
    name: 'Registrar',
    description: 'Validates and locks marks, publishes semester results and transcripts.',
    permissions: EXAM_OFFICER_PERMISSIONS,
    account: { email: 'registrar@mountcameroon.edu', firstName: 'George', lastName: 'Enow' },
  },
};

const DEMO_SCHOOLS: Record<string, DemoSchool> = { brightfuture: BRIGHTFUTURE, mountcameroon: MOUNTCAMEROON };

const SUPER_ADMIN_EMAIL = process.env.SEED_SUPERADMIN_EMAIL ?? 'superadmin@yese.local';

// --------------------------------------------------------------- helpers

async function upsertUser(params: {
  tenantId: string | null;
  email: string;
  firstName: string;
  lastName: string;
  passwordHash: string;
  isSuperAdmin?: boolean;
}) {
  // findFirst instead of upsert: the (tenant_id, email) key cannot match NULL tenant_id.
  const existing = await prisma.user.findFirst({
    where: { tenantId: params.tenantId, email: params.email },
  });
  if (existing) return { user: existing, created: false };
  const user = await prisma.user.create({
    data: {
      tenantId: params.tenantId,
      email: params.email,
      firstName: params.firstName,
      lastName: params.lastName,
      passwordHash: params.passwordHash,
      isSuperAdmin: params.isSuperAdmin ?? false,
      mustChangePassword: true,
    },
  });
  return { user, created: true };
}

async function grant(tenantId: string, roleId: string, codes: readonly string[], permissionIds: Map<string, string>) {
  await prisma.rolePermission.createMany({
    data: codes.map((code) => {
      const permissionId = permissionIds.get(code);
      if (!permissionId) throw new Error(`Unknown permission code: ${code}`);
      return { roleId, permissionId, tenantId };
    }),
    skipDuplicates: true,
  });
}

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

interface AcademicSetup {
  subjects: [code: string, name: string][];
  /** coefficients: the subject's weight (secondary), its credits (university); ignored by primary grading */
  classes: { name: string; level: number; sections: string[]; coefficients: Record<string, number> }[];
  /** the periods of the year: terms (default) or semesters */
  terms?: typeof DEMO_TERMS;
}
const NORTHFIELD_ACADEMIC: AcademicSetup = { subjects: DEMO_SUBJECTS, classes: DEMO_CLASSES };

/** Demo academic structure; never overwrites what the school changed. */
async function seedAcademic(tenantId: string, setup: AcademicSetup = NORTHFIELD_ACADEMIC) {
  const hasCurrent = await prisma.academicYear.findFirst({ where: { tenantId, isCurrent: true } });
  const year = await prisma.academicYear.upsert({
    where: { tenantId_name: { tenantId, name: DEMO_YEAR.name } },
    update: {},
    create: { tenantId, name: DEMO_YEAR.name, startDate: day(DEMO_YEAR.start), endDate: day(DEMO_YEAR.end), isCurrent: !hasCurrent },
  });
  for (const t of setup.terms ?? DEMO_TERMS) {
    await prisma.term.upsert({
      where: { academicYearId_name: { academicYearId: year.id, name: t.name } },
      update: {},
      create: { tenantId, academicYearId: year.id, name: t.name, startDate: day(t.start), endDate: day(t.end) },
    });
  }

  const subjectIds = new Map<string, string>();
  for (const [code, name] of setup.subjects) {
    const subject = await prisma.subject.upsert({
      where: { tenantId_code: { tenantId, code } },
      update: {},
      create: { tenantId, code, name },
    });
    subjectIds.set(code, subject.id);
  }

  for (const c of setup.classes) {
    const schoolClass = await prisma.schoolClass.upsert({
      where: { tenantId_name: { tenantId, name: c.name } },
      update: {},
      create: { tenantId, name: c.name, level: c.level },
    });
    for (const name of c.sections) {
      await prisma.section.upsert({
        where: { classId_name: { classId: schoolClass.id, name } },
        update: {},
        create: { tenantId, classId: schoolClass.id, name, capacity: 50 },
      });
    }
    await prisma.classSubject.createMany({
      data: Object.entries(c.coefficients).map(([code, coefficient]) => ({
        tenantId,
        classId: schoolClass.id,
        subjectId: subjectIds.get(code)!,
        coefficient,
      })),
      skipDuplicates: true,
    });
  }
}

/** Demo staff records; never overwrites what the school changed. */
async function seedStaff(tenantId: string, staff: typeof DEMO_STAFF = DEMO_STAFF) {
  for (const s of staff) {
    await prisma.staffMember.upsert({
      where: { tenantId_staffNumber: { tenantId, staffNumber: s.staffNumber } },
      update: {},
      create: { tenantId, ...s, hireDate: day(s.hireDate) },
    });
  }
}

/**
 * Demo teacher assignments for the demo year: each subject of DEMO_TEACHERS
 * goes to its teacher in every section whose class studies it. Only empty
 * cells are filled, so the school's own choices are kept.
 */
async function seedTeaching(
  tenantId: string,
  teacherOf: (className: string, subjectCode: string) => string | undefined = (_c, code) => DEMO_TEACHERS[code],
) {
  const year = await prisma.academicYear.findFirst({ where: { tenantId, name: DEMO_YEAR.name }, select: { id: true } });
  if (!year) return;
  const [staff, subjects, sections, classSubjects, classes] = await Promise.all([
    prisma.staffMember.findMany({ where: { tenantId, status: 'active', category: 'teaching' }, select: { id: true, staffNumber: true } }),
    prisma.subject.findMany({ where: { tenantId }, select: { id: true, code: true } }),
    prisma.section.findMany({ where: { tenantId }, select: { id: true, classId: true } }),
    prisma.classSubject.findMany({ where: { tenantId }, select: { classId: true, subjectId: true } }),
    prisma.schoolClass.findMany({ where: { tenantId }, select: { id: true, name: true } }),
  ]);
  const className = new Map(classes.map((c) => [c.id, c.name]));
  const staffId = new Map(staff.map((s) => [s.staffNumber, s.id]));
  const subjectCode = new Map(subjects.map((s) => [s.id, s.code]));

  const data: { tenantId: string; academicYearId: string; sectionId: string; subjectId: string; staffMemberId: string }[] = [];
  for (const section of sections) {
    for (const cs of classSubjects.filter((c) => c.classId === section.classId)) {
      const number = teacherOf(className.get(section.classId) ?? '', subjectCode.get(cs.subjectId) ?? '');
      const teacher = number ? staffId.get(number) : undefined;
      if (teacher) {
        data.push({ tenantId, academicYearId: year.id, sectionId: section.id, subjectId: cs.subjectId, staffMemberId: teacher });
      }
    }
  }
  // (year, section, subject) is unique: cells that already have a teacher are skipped.
  await prisma.teacherAssignment.createMany({ data, skipDuplicates: true });
}

/** Demo students: built from these names, so the class lists look real and stay the same on every run. */
const GIRLS = ['Ada', 'Clarisse', 'Mirabel', 'Brenda', 'Precious', 'Linda', 'Sandrine', 'Gladys', 'Vanessa', 'Blessing', 'Nadege', 'Ruth', 'Esther', 'Joy', 'Larissa'];
const BOYS = ['Daniel', 'Samuel', 'Emmanuel', 'Junior', 'Kevin', 'Brice', 'Rodrigue', 'Collins', 'Franck', 'Divine', 'Ivan', 'Arnold', 'Boris', 'Hilary', 'Clovis'];
const FAMILY = ['Abena', 'Bih', 'Che', 'Eto', 'Fai', 'Ngu', 'Tabe', 'Mbah', 'Nkeng', 'Fonkwo', 'Atanga', 'Ewane', 'Ndip', 'Akum', 'Tanyi', 'Nkwenti', 'Muma', 'Ayuk', 'Ebai', 'Ngole'];
const TOWNS = ['Buea', 'Limbe', 'Bamenda', 'Kumba', 'Douala', 'Yaounde', 'Tiko', 'Mamfe'];
/** section label -> how many students, born in which year */
const DEMO_ENROLLMENT: { cls: string; section: string; count: number; born: number }[] = [
  { cls: 'Form 1', section: 'A', count: 20, born: 2014 },
  { cls: 'Form 1', section: 'B', count: 18, born: 2014 },
  { cls: 'Form 2', section: 'A', count: 20, born: 2013 },
];

/** Demo students and their enrollment; existing matricules and enrollments are kept. */
async function seedStudents(
  tenantId: string,
  options: { groups: typeof DEMO_ENROLLMENT; enroll: boolean; nameOffset: number; prefix?: string } = {
    groups: DEMO_ENROLLMENT,
    enroll: true,
    nameOffset: 0,
  },
) {
  const year = await prisma.academicYear.findFirst({ where: { tenantId, name: DEMO_YEAR.name }, select: { id: true } });
  if (!year) return;
  let n = 0;
  for (const group of options.groups) {
    const schoolClass = await prisma.schoolClass.findFirst({ where: { tenantId, name: group.cls }, select: { id: true } });
    const section = schoolClass
      ? await prisma.section.findFirst({ where: { classId: schoolClass.id, name: group.section }, select: { id: true } })
      : null;
    for (let i = 0; i < group.count; i++, n++) {
      const k = n + options.nameOffset; // another school gets other names
      const girl = k % 2 === 0;
      const firstName = (girl ? GIRLS : BOYS)[Math.floor(k / 2) % 15];
      const lastName = FAMILY[(k * 7) % FAMILY.length];
      const matricule = `${options.prefix ?? 'STU-'}${String(n + 1).padStart(4, '0')}`;
      const student = await prisma.student.upsert({
        where: { tenantId_matricule: { tenantId, matricule } },
        update: {},
        create: {
          tenantId,
          matricule,
          firstName,
          lastName,
          gender: girl ? 'female' : 'male',
          dateOfBirth: day(`${group.born}-${String((k % 12) + 1).padStart(2, '0')}-${String((k % 27) + 1).padStart(2, '0')}`),
          placeOfBirth: TOWNS[k % TOWNS.length],
          guardianName: `${lastName} ${girl ? BOYS[(k + 3) % 15] : GIRLS[(k + 5) % 15]}`,
          guardianPhone: `+237 6${70 + (k % 30)} ${String(10 + (k % 90)).padStart(2, '0')} ${String(20 + ((k * 3) % 80)).padStart(2, '0')} ${String(30 + ((k * 7) % 70)).padStart(2, '0')}`,
          guardianRelationship: girl ? 'Father' : 'Mother',
          admittedOn: day(DEMO_YEAR.start),
        },
      });
      if (!options.enroll || !section) continue;
      const enrolled = await prisma.enrollment.findFirst({ where: { academicYearId: year.id, studentId: student.id }, select: { id: true } });
      if (!enrolled) {
        await prisma.enrollment.create({
          data: { tenantId, academicYearId: year.id, studentId: student.id, sectionId: section.id, enrolledOn: day(DEMO_YEAR.start) },
        });
      }
    }
  }
}

/** One assessment of the first period, for every assigned class. */
interface DemoAssessment {
  name: string;
  heldOn: string;
  /** out of (default 20) */
  maxScore?: number;
  /** counted this many times in the subject average (default 1) */
  weight?: number;
}

/** The two sequences of the First Term (Cameroon: two sequences per term, marked out of 20). */
const DEMO_SEQUENCES: DemoAssessment[] = [
  { name: 'Sequence 1', heldOn: '2026-10-12' },
  { name: 'Sequence 2', heldOn: '2026-11-16' },
];

/** Demo assessments: one per sequence for each assigned class; existing ones are kept. */
async function seedAssessments(tenantId: string, list: DemoAssessment[] = DEMO_SEQUENCES, termName: string = DEMO_TERMS[0].name) {
  const year = await prisma.academicYear.findFirst({ where: { tenantId, name: DEMO_YEAR.name }, select: { id: true } });
  if (!year) return;
  const term = await prisma.term.findFirst({ where: { academicYearId: year.id, name: termName }, select: { id: true } });
  if (!term) return;
  const cells = await prisma.teacherAssignment.findMany({
    where: { tenantId, academicYearId: year.id },
    select: { sectionId: true, subjectId: true },
  });
  await prisma.assessment.createMany({
    data: cells.flatMap((c) =>
      list.map((q) => ({
        tenantId,
        academicYearId: year.id,
        termId: term.id,
        sectionId: c.sectionId,
        subjectId: c.subjectId,
        name: q.name,
        heldOn: day(q.heldOn),
        maxScore: q.maxScore ?? 20,
        weight: q.weight ?? 1,
      })),
    ),
    // (term, section, subject, name) is unique: sequences that exist are skipped.
    skipDuplicates: true,
  });
}

/** A stable pseudo-random number in [0, 1) from a text (same marks on every run). */
function noise(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

/** One demo mark: the same student does well or badly across subjects, a few are absent. */
function demoMark(tenantId: string, a: { id: string; maxScore: number }, studentId: string) {
  const ability = noise(studentId);
  const luck = noise(`${studentId}|${a.id}`);
  const absent = luck > 0.97;
  const raw = 4 + ability * 11 + luck * 5; // 4 to 20, then brought to the assessment's scale
  return {
    tenantId,
    assessmentId: a.id,
    studentId,
    absent,
    score: absent ? null : Math.min(a.maxScore, Math.round(((raw * a.maxScore) / 20) * 2) / 2),
  };
}

/**
 * Demo marks for Northfield's First Term. Sequence 1: every student marked
 * (a few absent), then locked. Sequence 2: marked except the last students
 * of each list, still open, so a teacher can finish and submit it.
 * Assessments that already have marks, or were moved on by the school, are left alone.
 */
async function seedMarks(tenantId: string, list: DemoAssessment[] = DEMO_SEQUENCES) {
  const year = await prisma.academicYear.findFirst({ where: { tenantId, name: DEMO_YEAR.name }, select: { id: true } });
  if (!year) return;
  const assessments = await prisma.assessment.findMany({
    where: { tenantId, academicYearId: year.id, status: 'open', name: { in: list.map((q) => q.name) } },
    select: { id: true, name: true, sectionId: true, subjectId: true, maxScore: true },
  });
  const now = new Date();
  for (const a of assessments) {
    if ((await prisma.mark.count({ where: { assessmentId: a.id } })) > 0) continue;
    const enrolled = await prisma.enrollment.findMany({
      where: { academicYearId: year.id, sectionId: a.sectionId, status: 'active' },
      select: { studentId: true },
      orderBy: { studentId: 'asc' },
    });
    if (enrolled.length === 0) continue;
    const first = a.name === list[0].name;
    const marked = first ? enrolled : enrolled.slice(0, Math.max(0, enrolled.length - 3));
    await prisma.mark.createMany({
      data: marked.map((e) => demoMark(tenantId, a, e.studentId)),
      skipDuplicates: true,
    });
    if (first) {
      await prisma.assessment.update({
        where: { id: a.id },
        data: { status: 'locked', submittedAt: now, validatedAt: now, lockedAt: now },
      });
    }
  }
}

/** The demo class whose First Term is complete, so its results can be published during a demo. */
const READY_SECTION = { cls: 'Form 1', section: 'A' };

/**
 * Completes the First Term of Form 1 A: its open sequences get the missing
 * marks and are locked. The results stay unpublished: publishing is done in the demo.
 * Assessments the school has already submitted, validated or locked are left alone.
 */
async function seedReadyClass(tenantId: string, ready = READY_SECTION, list: DemoAssessment[] = DEMO_SEQUENCES) {
  const year = await prisma.academicYear.findFirst({ where: { tenantId, name: DEMO_YEAR.name }, select: { id: true } });
  const schoolClass = await prisma.schoolClass.findFirst({ where: { tenantId, name: ready.cls }, select: { id: true } });
  if (!year || !schoolClass) return;
  const section = await prisma.section.findFirst({ where: { classId: schoolClass.id, name: ready.section }, select: { id: true } });
  if (!section) return;
  const enrolled = await prisma.enrollment.findMany({
    where: { academicYearId: year.id, sectionId: section.id, status: 'active' },
    select: { studentId: true },
  });
  if (enrolled.length === 0) return;
  const open = await prisma.assessment.findMany({
    where: { tenantId, academicYearId: year.id, sectionId: section.id, status: 'open', name: { in: list.map((q) => q.name) } },
    select: { id: true, maxScore: true },
  });
  const now = new Date();
  for (const a of open) {
    // (assessment, student) is unique: marks already entered are kept.
    await prisma.mark.createMany({
      data: enrolled.map((e) => demoMark(tenantId, a, e.studentId)),
      skipDuplicates: true,
    });
    await prisma.assessment.update({
      where: { id: a.id },
      data: { status: 'locked', submittedAt: now, validatedAt: now, lockedAt: now },
    });
  }
}

/**
 * Demo fees for Northfield (XAF): tuition in two instalments by level, a PTA
 * levy for every class, and payments from about two thirds of the students
 * in Form 1 A (some paid up, some part-paid), so balances and the cashier
 * report have something to show. Only runs on a year without fee items.
 */
const NORTHFIELD_FEES: { classes: string[] | null; name: string; amount: number; due: string | null }[] = [
  { classes: null, name: 'PTA levy', amount: 10000, due: '2026-09-07' },
  { classes: ['Form 1', 'Form 2', 'Form 3'], name: 'Tuition, 1st instalment', amount: 45000, due: '2026-09-07' },
  { classes: ['Form 1', 'Form 2', 'Form 3'], name: 'Tuition, 2nd instalment', amount: 35000, due: '2027-01-11' },
  { classes: ['Form 4', 'Form 5'], name: 'Tuition, 1st instalment', amount: 55000, due: '2026-09-07' },
  { classes: ['Form 4', 'Form 5'], name: 'Tuition, 2nd instalment', amount: 40000, due: '2027-01-11' },
  { classes: ['Lower Sixth', 'Upper Sixth'], name: 'Tuition, 1st instalment', amount: 65000, due: '2026-09-07' },
  { classes: ['Lower Sixth', 'Upper Sixth'], name: 'Tuition, 2nd instalment', amount: 45000, due: '2027-01-11' },
  { classes: ['Form 5', 'Upper Sixth'], name: 'Examination fee', amount: 15000, due: '2027-02-01' },
];

async function seedFinance(tenantId: string, recordedBy: { id: string; name: string }) {
  const year = await prisma.academicYear.findFirst({ where: { tenantId, name: DEMO_YEAR.name }, select: { id: true } });
  if (!year) return;
  if ((await prisma.feeItem.count({ where: { tenantId, academicYearId: year.id } })) > 0) return;
  const classes = await prisma.schoolClass.findMany({ where: { tenantId }, select: { id: true, name: true } });
  const classId = new Map(classes.map((c) => [c.name, c.id]));
  for (const f of NORTHFIELD_FEES) {
    const targets = f.classes === null ? [null] : f.classes.map((n) => classId.get(n)).filter((id): id is string => Boolean(id));
    for (const target of targets) {
      await prisma.feeItem.create({
        data: { tenantId, academicYearId: year.id, classId: target, name: f.name, amount: f.amount, dueDate: f.due ? day(f.due) : null },
      });
    }
  }

  // Payments in Form 1 A: what each student owes is PTA + two instalments = 90 000.
  const schoolClass = await prisma.schoolClass.findFirst({ where: { tenantId, name: 'Form 1' }, select: { id: true } });
  const section = schoolClass ? await prisma.section.findFirst({ where: { classId: schoolClass.id, name: 'A' }, select: { id: true } }) : null;
  if (!section) return;
  const enrolled = await prisma.enrollment.findMany({
    where: { academicYearId: year.id, sectionId: section.id, status: 'active' },
    select: { studentId: true },
    orderBy: { studentId: 'asc' },
  });
  const methods = ['cash', 'mobile_money', 'cash', 'bank_transfer', 'mobile_money'] as const;
  const plans = [[55000, 35000], [55000], [30000, 20000], [90000], [40000]];
  let n = 0;
  for (const [i, e] of enrolled.entries()) {
    if (i % 3 === 2) continue; // a third have paid nothing yet
    const plan = plans[i % plans.length];
    for (const [k, amount] of plan.entries()) {
      n++;
      const method = methods[(i + k) % methods.length];
      await prisma.payment.create({
        data: {
          tenantId,
          academicYearId: year.id,
          studentId: e.studentId,
          amount,
          method,
          reference: method === 'mobile_money' ? `MOMO-${String(482100 + n)}` : method === 'bank_transfer' ? `BT-${String(9100 + n)}` : null,
          receiptNumber: `RC-2026-${String(n).padStart(5, '0')}`,
          paidOn: day(k === 0 ? `2026-09-${String(7 + (i % 20)).padStart(2, '0')}` : `2026-11-${String(2 + (i % 25)).padStart(2, '0')}`),
          recordedByUserId: recordedBy.id,
          recordedByName: recordedBy.name,
        },
      });
    }
  }
}

/**
 * Awards and the sibling discount at Northfield (FR-FN-01): 10 % off for the
 * second child of a family and 15 % for every further child, on every fee;
 * an excellence scholarship (50 %) for one Form 1 A student who has not paid
 * yet, and a PTA waiver for another. Skipped once the year has a sibling rule.
 */
async function seedReductions(tenantId: string, by: { id: string; name: string }) {
  const year = await prisma.academicYear.findFirst({ where: { tenantId, name: DEMO_YEAR.name }, select: { id: true } });
  if (!year) return;
  if (await prisma.siblingDiscount.findFirst({ where: { academicYearId: year.id }, select: { id: true } })) return;
  await prisma.siblingDiscount.create({ data: { tenantId, academicYearId: year.id, secondPercent: 10, thirdPercent: 15, feeItemIds: [], updatedByName: by.name } });
  const schoolClass = await prisma.schoolClass.findFirst({ where: { tenantId, name: 'Form 1' }, select: { id: true } });
  const section = schoolClass ? await prisma.section.findFirst({ where: { classId: schoolClass.id, name: 'A' }, select: { id: true } }) : null;
  if (!section) return;
  const enrolled = await prisma.enrollment.findMany({
    where: { academicYearId: year.id, sectionId: section.id, status: 'active' },
    select: { studentId: true },
    orderBy: { studentId: 'asc' },
  });
  const pta = await prisma.feeItem.findFirst({ where: { tenantId, academicYearId: year.id, classId: null, name: { startsWith: 'PTA' } }, select: { id: true } });
  const awards = [
    { at: 2, kind: 'scholarship', label: 'Excellence scholarship', mode: 'percent', value: 50, feeItemId: null, reason: 'First in Form 1 at the end of the 2025-2026 entrance examination' },
    { at: 4, kind: 'bursary', label: 'PTA levy waiver', mode: 'percent', value: 100, feeItemId: pta?.id ?? null, reason: 'Family hardship, approved by the principal' },
  ];
  for (const a of awards) {
    const e = enrolled[a.at];
    if (!e || (a.kind === 'bursary' && !pta)) continue;
    await prisma.feeReduction.create({
      data: { tenantId, academicYearId: year.id, studentId: e.studentId, kind: a.kind, label: a.label, mode: a.mode, value: a.value, feeItemId: a.feeItemId, reason: a.reason, grantedById: by.id, grantedByName: by.name },
    });
  }
}

// ------------------------------------------------------------------ main

/**
 * The weekly timetable of the demo schools (module "timetable"): the bell
 * times of the current year and a week of lessons for every class, built so
 * that no teacher is in two classes at once. Skipped when the year already
 * has bell times, so a school's own timetable is never overwritten.
 */
const TIMETABLE_DEMO = ['northfield', 'brightfuture', 'mountcameroon'];
const UNIVERSITY_PERIODS: PeriodInput[] = [
  { number: 1, start: '08:00', end: '10:00', kind: 'lesson' },
  { number: 2, start: '10:00', end: '12:00', kind: 'lesson' },
  { number: 3, start: '12:00', end: '13:00', kind: 'break', label: 'Lunch' },
  { number: 4, start: '13:00', end: '15:00', kind: 'lesson' },
  { number: 5, start: '15:00', end: '17:00', kind: 'lesson' },
];

async function seedTimetable(tenantId: string, type: InstitutionType) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'timetable' } },
    update: {},
    create: { tenantId, moduleCode: 'timetable', active: true },
  });
  const year = await prisma.academicYear.findFirst({ where: { tenantId, isCurrent: true }, select: { id: true } });
  if (!year) return;
  if (await prisma.timetablePeriod.findFirst({ where: { academicYearId: year.id }, select: { id: true } })) return;

  const periods = type === 'university' ? UNIVERSITY_PERIODS : DEFAULT_PERIODS;
  await prisma.timetablePeriod.createMany({
    data: periods.map((p) => ({
      tenantId,
      academicYearId: year.id,
      number: p.number,
      startTime: p.start,
      endTime: p.end,
      kind: p.kind,
      label: p.label ?? null,
    })),
  });
  const lessons = periods.filter((p) => p.kind === 'lesson').map((p) => p.number);

  const [sections, classSubjects, assignments] = await Promise.all([
    prisma.section.findMany({ where: { tenantId }, select: { id: true, classId: true } }),
    prisma.classSubject.findMany({ where: { tenantId }, select: { classId: true, subjectId: true, coefficient: true } }),
    prisma.teacherAssignment.findMany({ where: { academicYearId: year.id, tenantId }, select: { sectionId: true, subjectId: true, staffMemberId: true } }),
  ]);
  const teacherOf = new Map(assignments.map((a) => [`${a.sectionId}:${a.subjectId}`, a.staffMemberId]));
  const busy = new Set<string>(); // "staffMemberId:day:period"
  const data: {
    tenantId: string;
    academicYearId: string;
    sectionId: string;
    day: number;
    period: number;
    subjectId: string;
    staffMemberId: string | null;
  }[] = [];

  for (const section of [...sections].sort((a, b) => a.id.localeCompare(b.id))) {
    // Lessons a week: the coefficient (or credits); four when every subject weighs the same.
    const left = new Map(
      classSubjects
        .filter((c) => c.classId === section.classId)
        .sort((a, b) => b.coefficient - a.coefficient || a.subjectId.localeCompare(b.subjectId))
        .map((c) => [c.subjectId, c.coefficient <= 1 ? 4 : c.coefficient]),
    );
    const order = [...left.keys()];
    let next = 0;
    for (let day = 1; day <= 5; day++) {
      const today = new Map<string, number>();
      for (const period of lessons) {
        for (let tries = 0; tries < order.length; tries++) {
          const subjectId = order[(next + tries) % order.length];
          const teacher = teacherOf.get(`${section.id}:${subjectId}`) ?? null;
          if ((left.get(subjectId) ?? 0) <= 0 || (today.get(subjectId) ?? 0) >= 2) continue;
          if (teacher && busy.has(`${teacher}:${day}:${period}`)) continue;
          data.push({ tenantId, academicYearId: year.id, sectionId: section.id, day, period, subjectId, staffMemberId: teacher });
          if (teacher) busy.add(`${teacher}:${day}:${period}`);
          left.set(subjectId, (left.get(subjectId) ?? 0) - 1);
          today.set(subjectId, (today.get(subjectId) ?? 0) + 1);
          next = (next + tries + 1) % order.length;
          break;
        }
      }
    }
  }
  await prisma.timetableSlot.createMany({ data, skipDuplicates: true });
}

/**
 * Staff leave at the demo schools (module "leave"): one request waiting for
 * review (the teacher account's) and one reviewed and waiting for the final
 * decision, both a few weeks ahead, so the two steps and the cover plan can
 * be tried. Skipped when the school already has leave requests.
 */
async function seedLeave(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'leave' } },
    update: {},
    create: { tenantId, moduleCode: 'leave', active: true },
  });
  if (await prisma.leaveRequest.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const teachers = await prisma.staffMember.findMany({
    where: { tenantId, category: 'teaching', status: 'active' },
    select: { id: true, userId: true, staffNumber: true },
    orderBy: { staffNumber: 'asc' },
  });
  const linked = teachers.find((t) => t.userId) ?? teachers[0];
  const other = teachers.find((t) => t.id !== linked?.id);
  if (!linked) return;
  // Mondays three and five weeks from now
  const monday = (weeks: number) => {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7) + 7 * weeks);
    return d;
  };
  const plus = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
  await prisma.leaveRequest.create({
    data: {
      tenantId,
      staffMemberId: linked.id,
      type: 'annual',
      startDate: monday(4),
      endDate: plus(monday(4), 4),
      days: 5,
      reason: 'Family wedding in Bamenda',
      status: 'pending',
      requestedById: linked.userId,
    },
  });
  if (other) {
    await prisma.leaveRequest.create({
      data: {
        tenantId,
        staffMemberId: other.id,
        type: 'study',
        startDate: monday(2),
        endDate: plus(monday(2), 2),
        days: 3,
        reason: 'Continuing education workshop in Yaoundé',
        status: 'recommended',
        reviewedByName: 'Deputy Head (demo)',
        reviewedAt: new Date(),
        reviewNote: 'Lessons can be covered by colleagues.',
      },
    });
  }
}

/**
 * The master calendar of the demo schools (module "calendar"): the public
 * holidays of Cameroon that fall in the current year, the exam week at the
 * end of each term, a staff meeting on the first day of each term and a
 * parent-teacher meeting three weeks in. Skipped when the school has events.
 */
const PUBLIC_HOLIDAYS: [string, string][] = [
  ['01-01', "New Year's Day"],
  ['02-11', 'Youth Day'],
  ['05-01', 'Labour Day'],
  ['05-20', 'National Day'],
  ['08-15', 'Assumption Day'],
  ['12-25', 'Christmas Day'],
];

async function seedCalendar(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'calendar' } },
    update: {},
    create: { tenantId, moduleCode: 'calendar', active: true },
  });
  if (await prisma.calendarEvent.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const year = await prisma.academicYear.findFirst({ where: { tenantId, isCurrent: true }, select: { id: true, startDate: true, endDate: true } });
  if (!year) return;
  const terms = await prisma.term.findMany({ where: { academicYearId: year.id }, select: { name: true, startDate: true, endDate: true }, orderBy: { startDate: 'asc' } });
  const plus = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
  const base = { tenantId, createdByName: 'Demo data' };
  const data: {
    tenantId: string;
    createdByName: string;
    title: string;
    category: string;
    audience: string;
    startDate: Date;
    endDate: Date;
    startTime?: string;
    endTime?: string;
    location?: string;
    description?: string;
  }[] = [];

  for (let y = year.startDate.getUTCFullYear(); y <= year.endDate.getUTCFullYear(); y++) {
    for (const [md, title] of PUBLIC_HOLIDAYS) {
      const d = new Date(`${y}-${md}T00:00:00.000Z`);
      if (d >= year.startDate && d <= year.endDate) data.push({ ...base, title, category: 'holiday', audience: 'everyone', startDate: d, endDate: d });
    }
  }
  for (const t of terms) {
    data.push({ ...base, title: `${t.name}: staff meeting`, category: 'meeting', audience: 'staff', startDate: t.startDate, endDate: t.startDate, startTime: '14:00', endTime: '16:00', location: 'Staff room' });
    // the Saturday of the third week
    const saturday = plus(t.startDate, 14 + ((6 - t.startDate.getUTCDay() + 7) % 7));
    if (saturday < t.endDate) {
      data.push({
        ...base,
        title: 'Parent-teacher meeting',
        category: 'meeting',
        audience: 'parents',
        startDate: saturday,
        endDate: saturday,
        startTime: '09:00',
        endTime: '12:00',
        location: 'Main hall',
        description: 'Meet the teachers of your child and talk about the start of the term.',
      });
    }
    // the last five days of the term
    const examStart = plus(t.endDate, -4);
    if (examStart > t.startDate) {
      data.push({ ...base, title: `${t.name} exams`, category: 'exam', audience: 'everyone', startDate: examStart, endDate: t.endDate });
    }
  }
  if (data.length > 0) await prisma.calendarEvent.createMany({ data });
}

/**
 * Staff attendance at the demo schools (module "staffattendance"): the last
 * ten working days of every active staff member, mostly on time, sometimes
 * late, now and then absent, always the same for the same school (no
 * randomness). Skipped when the school already has records.
 */
async function seedStaffAttendance(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'staffattendance' } },
    update: {},
    create: { tenantId, moduleCode: 'staffattendance', active: true },
  });
  if (await prisma.staffAttendanceRecord.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const staff = await prisma.staffMember.findMany({ where: { tenantId, status: 'active' }, select: { id: true }, orderBy: { staffNumber: 'asc' } });
  const days: Date[] = [];
  for (let d = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() - 1)); days.length < 10; d = new Date(d.getTime() - 86_400_000)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days.push(d);
  }
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const data: {
    tenantId: string;
    staffMemberId: string;
    date: Date;
    status: string;
    checkIn?: string;
    checkOut?: string;
    source: string;
    recordedByName: string;
  }[] = [];
  for (const [i, s] of staff.entries()) {
    for (const [j, date] of days.entries()) {
      const k = (i * 7 + j * 13) % 29; // a fixed spread, no Math.random
      if (k === 0) {
        data.push({ tenantId, staffMemberId: s.id, date, status: 'absent', source: 'office', recordedByName: 'Demo data' });
        continue;
      }
      const checkIn = 7 * 60 + 5 + k * 2; // 07:07 … 08:01
      data.push({
        tenantId,
        staffMemberId: s.id,
        date,
        status: checkIn > 7 * 60 + 40 ? 'late' : 'present',
        checkIn: hhmm(checkIn),
        checkOut: hhmm(15 * 60 + 25 + ((k * 3) % 40)),
        source: 'self',
        recordedByName: 'Demo data',
      });
    }
  }
  if (data.length > 0) await prisma.staffAttendanceRecord.createMany({ data, skipDuplicates: true });
}

/**
 * Syllabus plans at the demo schools (module "syllabus"): four units a term
 * for every subject of every class, spread over each term, and the coverage
 * of each section up to today, mostly on time, sometimes late, now and then
 * not yet. Fixed, not random. Skipped when the school already has topics.
 */
async function seedSyllabus(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'syllabus' } },
    update: {},
    create: { tenantId, moduleCode: 'syllabus', active: true },
  });
  if (await prisma.syllabusTopic.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const year = await prisma.academicYear.findFirst({ where: { tenantId, isCurrent: true }, select: { id: true } });
  if (!year) return;
  const [terms, links, sections, subjects] = await Promise.all([
    prisma.term.findMany({ where: { academicYearId: year.id }, select: { id: true, startDate: true, endDate: true }, orderBy: { startDate: 'asc' } }),
    prisma.classSubject.findMany({ where: { tenantId }, select: { classId: true, subjectId: true } }),
    prisma.section.findMany({ where: { tenantId }, select: { id: true, classId: true } }),
    prisma.subject.findMany({ where: { tenantId }, select: { id: true, name: true } }),
  ]);
  const subjectName = new Map(subjects.map((s) => [s.id, s.name]));
  const today = new Date();
  const DAY = 86_400_000;
  const topics: { id: string; tenantId: string; academicYearId: string; classId: string; subjectId: string; termId: string; position: number; title: string; plannedDate: Date }[] = [];
  const coverages: { tenantId: string; topicId: string; sectionId: string; coveredOn: Date; recordedByName: string }[] = [];
  for (const link of links) {
    let position = 0;
    for (const [t, term] of terms.entries()) {
      const span = (term.endDate.getTime() - term.startDate.getTime()) / DAY;
      for (let u = 0; u < 4; u++) {
        position += 1;
        const planned = new Date(term.startDate.getTime() + Math.floor(((u + 1) * span) / 5) * DAY);
        const id = globalThis.crypto.randomUUID();
        topics.push({
          id,
          tenantId,
          academicYearId: year.id,
          classId: link.classId,
          subjectId: link.subjectId,
          termId: term.id,
          position,
          title: `${subjectName.get(link.subjectId) ?? 'Subject'}: unit ${t * 4 + u + 1}`,
          plannedDate: planned,
        });
        for (const [k, section] of sections.filter((s) => s.classId === link.classId).entries()) {
          const spread = (position * 7 + k * 3) % 11; // 0 … 10
          if (spread === 10) continue; // not covered yet
          const covered = new Date(planned.getTime() + (spread > 7 ? 10 : spread % 4) * DAY);
          if (covered <= today) coverages.push({ tenantId, topicId: id, sectionId: section.id, coveredOn: covered, recordedByName: 'Demo data' });
        }
      }
    }
  }
  if (topics.length > 0) await prisma.syllabusTopic.createMany({ data: topics });
  if (coverages.length > 0) await prisma.syllabusCoverage.createMany({ data: coverages, skipDuplicates: true });
}

/**
 * Budgets at the demo schools (module "budget"): the approved budget of four
 * departments for the current year, and a few expenses already paid, one
 * line close to its limit so the alert shows. Skipped when the school
 * already has budget lines.
 */
const DEMO_BUDGET: { department: string; category: string; amount: number; spent: [number, string, string][] }[] = [
  { department: 'Administration', category: 'utilities', amount: 1_200_000, spent: [[185_000, 'ENEO', 'Electricity, October'], [92_500, 'CAMWATER', 'Water, October']] },
  { department: 'Administration', category: 'maintenance', amount: 800_000, spent: [[145_000, 'Ets Fotso & Fils', 'Roof repairs, Block B']] },
  { department: 'Science', category: 'supplies', amount: 600_000, spent: [[310_000, 'Lab Supplies Ltd', 'Reagents for the first term'], [205_000, 'Lab Supplies Ltd', 'Glassware']] },
  { department: 'Science', category: 'equipment', amount: 900_000, spent: [] },
  { department: 'Sports', category: 'equipment', amount: 400_000, spent: [[120_000, 'Sports Corner Buea', 'Footballs and nets']] },
  { department: 'Library', category: 'supplies', amount: 250_000, spent: [[48_000, 'Presbook', 'Exercise books for the library']] },
];

async function seedBudget(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'budget' } },
    update: {},
    create: { tenantId, moduleCode: 'budget', active: true },
  });
  if (await prisma.budgetLine.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const [year, recorder] = await Promise.all([
    prisma.academicYear.findFirst({ where: { tenantId, isCurrent: true }, select: { id: true, startDate: true } }),
    prisma.user.findFirst({ where: { tenantId }, select: { id: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  if (!year || !recorder) return;
  const startYear = year.startDate.getUTCFullYear();
  const today = new Date();
  let sequence = 0;
  for (const [i, demo] of DEMO_BUDGET.entries()) {
    const line = await prisma.budgetLine.create({
      data: { tenantId, academicYearId: year.id, department: demo.department, category: demo.category, amount: demo.amount },
      select: { id: true },
    });
    for (const [j, [amount, payee, description]] of demo.spent.entries()) {
      // spread over the first weeks of the year, never in the future
      const paidOn = new Date(Math.min(year.startDate.getTime() + (20 + i * 9 + j * 17) * 86_400_000, today.getTime()));
      paidOn.setUTCHours(0, 0, 0, 0);
      sequence += 1;
      await prisma.expense.create({
        data: {
          tenantId,
          academicYearId: year.id,
          budgetLineId: line.id,
          number: `EX-${startYear}-${String(sequence).padStart(5, '0')}`,
          amount,
          paidOn,
          payee,
          description,
          reference: `INV-${1000 + sequence}`,
          recordedByUserId: recorder.id,
          recordedByName: 'Demo data',
        },
      });
    }
  }
}

/**
 * Student logins (FR-ID-02) at the demo secondary school and university: every
 * student enrolled this year gets one, with the seed password, to be changed
 * at first sign-in. None at the primary school. Students who have one keep it.
 */
async function seedStudentLogins(tenantId: string, slug: string, type: string, passwordHash: string, createdAccounts: string[]) {
  if (!needsLogin(type)) return;
  const role = await prisma.role.findFirst({ where: { tenantId, archetype: 'student' }, select: { id: true } });
  const year = await prisma.academicYear.findFirst({ where: { tenantId, isCurrent: true }, select: { id: true } });
  if (!role || !year) return;
  const enrolled = await prisma.enrollment.findMany({
    where: { tenantId, academicYearId: year.id, status: 'active', student: { userId: null, status: 'active' } },
    select: { student: { select: { id: true, firstName: true, lastName: true, matricule: true } } },
  });
  const taken = new Set((await prisma.user.findMany({ where: { tenantId }, select: { email: true } })).map((u) => u.email));
  let first: string | null = null;
  for (const { student } of enrolled) {
    const email = studentLogin(student.matricule, slug, taken);
    taken.add(email);
    const user = await prisma.user.create({
      data: { tenantId, email, firstName: student.firstName, lastName: student.lastName, passwordHash, mustChangePassword: true },
      select: { id: true },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id, tenantId } });
    await prisma.student.update({ where: { id: student.id }, data: { userId: user.id } });
    first ??= `${email}  (Student ${student.lastName} ${student.firstName}, ${slug}; ${enrolled.length} student logins in all)`;
  }
  if (first) createdAccounts.push(first);
}

/**
 * Notifications at the demo schools (module "notifications"): switched on,
 * with one announcement in the bell of every staff member and parent. Nothing
 * is sent outside the app. Skipped when the school already has notifications.
 */
async function seedNotifications(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'notifications' } },
    update: {},
    create: { tenantId, moduleCode: 'notifications', active: true },
  });
  if (await prisma.notificationBroadcast.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const users = await prisma.user.findMany({
    where: { tenantId, status: 'active', roles: { some: { role: { archetype: { in: ['admin', 'staff', 'parent'] } } } } },
    select: { id: true },
  });
  if (users.length === 0) return;
  const title = 'Welcome to notifications';
  const body = 'School notices, absence alerts and fee reminders will appear here. Urgent ones are also sent by WhatsApp, SMS or email.';
  const broadcast = await prisma.notificationBroadcast.create({
    data: { tenantId, category: 'general', audience: 'everyone', title, body, createdById: users[0].id, createdByName: 'Demo data', recipients: users.length, sent: 0, failed: 0 },
    select: { id: true },
  });
  await prisma.notification.createMany({ data: users.map((u) => ({ tenantId, userId: u.id, broadcastId: broadcast.id, category: 'general', title, body })) });
}

/**
 * Homework at the demo schools (module "homework"): switched on, with one
 * published piece of work per section that has a teacher with a login, due
 * in a week, so teachers, students and parents all see it. Skipped when the
 * school already has homework.
 */
async function seedHomework(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'homework' } },
    update: {},
    create: { tenantId, moduleCode: 'homework', active: true },
  });
  if (await prisma.assignment.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const year = await prisma.academicYear.findFirst({ where: { tenantId, isCurrent: true }, select: { id: true } });
  if (!year) return;
  const cells = await prisma.teacherAssignment.findMany({
    where: { tenantId, academicYearId: year.id, staffMember: { userId: { not: null } } },
    select: { sectionId: true, subjectId: true, subject: { select: { name: true } }, staffMember: { select: { userId: true, user: { select: { firstName: true, lastName: true } } } } },
  });
  const done = new Set<string>();
  const due = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  due.setUTCHours(7, 0, 0, 0);
  for (const c of cells) {
    if (done.has(c.sectionId) || !c.staffMember.userId) continue;
    done.add(c.sectionId);
    await prisma.assignment.create({
      data: {
        tenantId,
        academicYearId: year.id,
        sectionId: c.sectionId,
        subjectId: c.subjectId,
        title: `${c.subject.name}: revision exercises`,
        instructions: 'Answer the exercises at the end of the chapter we finished this week. Show your working. Hand in your answers here, or bring them on paper.',
        bookReference: 'Course textbook, end-of-chapter exercises',
        links: [],
        dueAt: due,
        maxScore: 20,
        allowLate: true,
        status: 'published',
        publishedAt: new Date(),
        createdById: c.staffMember.userId,
        createdByName: c.staffMember.user ? `${c.staffMember.user.firstName} ${c.staffMember.user.lastName}` : 'Teacher',
      },
    });
  }
}

/**
 * Departments and contracts at the demo schools (FR-HR-01): teachers in
 * Sciences or Languages & humanities by what they teach, other staff in
 * Administration; teachers on permanent contracts except the newest, on a
 * one-year contract ending within six weeks so "Contracts to renew" shows
 * something. Skipped when the school already has departments.
 */
async function seedHr(tenantId: string) {
  if (await prisma.department.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const staff = await prisma.staffMember.findMany({
    where: { tenantId, status: 'active' },
    select: { id: true, category: true, hireDate: true, assignments: { select: { subject: { select: { code: true } } }, take: 1 } },
    orderBy: { staffNumber: 'asc' },
  });
  if (staff.length === 0) return;
  const SCIENCE = new Set(['MATH', 'PHY', 'CHEM', 'BIO', 'ICT', 'SCI', 'CS', 'COMP']);
  const make = async (name: string) => (await prisma.department.create({ data: { tenantId, name }, select: { id: true } })).id;
  const sciences = await make('Sciences');
  const languages = await make('Languages & humanities');
  const administration = await make('Administration');
  const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  const teachers = staff.filter((s) => s.category === 'teaching');
  const newest = [...teachers].sort((a, b) => (b.hireDate?.getTime() ?? 0) - (a.hireDate?.getTime() ?? 0))[0];
  const heads = new Map<string, string>();
  for (const s of staff) {
    const code = s.assignments[0]?.subject.code ?? '';
    const departmentId = s.category !== 'teaching' ? administration : SCIENCE.has(code) ? sciences : languages;
    if (!heads.has(departmentId)) heads.set(departmentId, s.id);
    const start = s.hireDate ?? new Date(today.getTime() - 365 * 86_400_000);
    const fixed = s.id === newest?.id;
    await prisma.staffMember.update({
      where: { id: s.id },
      data: {
        departmentId,
        contractType: fixed ? 'fixed_term' : 'permanent',
        contractStart: fixed ? new Date(today.getTime() - 320 * 86_400_000) : start,
        contractEnd: fixed ? new Date(today.getTime() + 40 * 86_400_000) : null,
      },
    });
  }
  for (const [departmentId, headStaffId] of heads) await prisma.department.update({ where: { id: departmentId }, data: { headStaffId } });
}

/**
 * Billing (FR-PL-02) at the demo schools: last month's invoice, already paid,
 * so the platform's next billing run (or "Run billing now") issues this
 * month's. Skipped when the school has any invoice.
 */
async function seedBilling(tenantId: string) {
  if (await prisma.platformInvoice.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const t = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { plan: true, billingPrice: true } });
  const monthly = monthlyPrice(t.plan, t.billingPrice);
  if (!monthly) return;
  const thisMonth = firstStart(new Date());
  const start = addMonths(thisMonth, -1);
  const year = new Date().getUTCFullYear();
  const numbers = await prisma.platformInvoice.findMany({ where: { number: { startsWith: `YESE-${year}-` } }, select: { number: true } });
  const seq = numbers.reduce((m, n) => Math.max(m, invoiceSeq(n.number)), 0) + 1;
  await prisma.platformInvoice.create({
    data: {
      tenantId,
      number: invoiceNumber(year, seq),
      plan: t.plan,
      planName: planName(t.plan),
      cycle: 'monthly',
      periodStart: start,
      periodEnd: thisMonth,
      amount: monthly,
      status: 'paid',
      dueOn: dueDate(start),
      paidOn: dueDate(start),
      paymentReference: 'DEMO-TRANSFER-001',
      issuedByName: 'YESE billing',
      settledByName: 'YESE',
    },
  });
  await prisma.tenant.update({ where: { id: tenantId }, data: { billingCycle: 'monthly', billedUntil: thisMonth } });
}

/**
 * Message credits (FR-PL-04): every school starts with 500, written on its
 * ledger as an opening balance. Skipped once the school has any movement.
 */
async function seedCredits(tenantId: string) {
  if (await prisma.creditMovement.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const tenant = await prisma.tenant.update({ where: { id: tenantId }, data: { messageCredits: { increment: 500 } }, select: { messageCredits: true } });
  await prisma.creditMovement.create({ data: { tenantId, kind: 'opening', amount: 500, balanceAfter: tenant.messageCredits, note: 'Opening balance', byName: 'YESE' } });
}

/**
 * Certifications at the demo schools (FR-ID-05): the first teacher's
 * teaching diploma, and a first-aid certificate of another expiring within
 * six weeks, so "Certifications to renew" shows it. Skipped when any exist.
 */
async function seedCertifications(tenantId: string, recordedByName: string) {
  if (await prisma.staffCertification.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const teachers = await prisma.staffMember.findMany({ where: { tenantId, status: 'active', category: 'teaching' }, select: { id: true }, orderBy: { staffNumber: 'asc' }, take: 2 });
  if (teachers.length === 0) return;
  const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  await prisma.staffCertification.create({
    data: { tenantId, staffMemberId: teachers[0].id, title: 'Teaching diploma (DIPES II)', issuer: 'ENS Yaoundé', reference: 'DIP-2015-0412', issuedOn: new Date(Date.UTC(2015, 6, 15)), recordedByName },
  });
  const other = teachers[1] ?? teachers[0];
  await prisma.staffCertification.create({
    data: { tenantId, staffMemberId: other.id, title: 'First aid', issuer: 'Cameroon Red Cross', issuedOn: new Date(today.getTime() - 690 * 86_400_000), expiresOn: new Date(today.getTime() + 40 * 86_400_000), recordedByName },
  });
}

/**
 * Clubs at the demo schools (module "clubs", FR-ST-04): switched on, with a
 * football team (patron: the first teacher with an account) and a debate
 * society, each with a few members and a captain or president. Skipped when
 * the school already has clubs.
 */
async function seedClubs(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'clubs' } },
    update: {},
    create: { tenantId, moduleCode: 'clubs', active: true },
  });
  if (await prisma.club.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const patron = await prisma.staffMember.findFirst({ where: { tenantId, status: 'active', category: 'teaching', userId: { not: null } }, select: { id: true }, orderBy: { staffNumber: 'asc' } });
  const students = await prisma.student.findMany({ where: { tenantId, status: 'active' }, select: { id: true }, orderBy: { matricule: 'asc' }, take: 10 });
  if (students.length < 4) return;
  const joinedOn = new Date(Date.now() - 60 * 86_400_000);
  const club = async (name: string, kind: string, meets: string, capacity: number | null, patronId: string | null, members: string[], lead: string) => {
    const row = await prisma.club.create({ data: { tenantId, name, kind, meets, capacity, patronId }, select: { id: true } });
    await prisma.clubMembership.createMany({
      data: members.map((studentId, i) => ({ tenantId, clubId: row.id, studentId, role: i === 0 ? lead : 'member', joinedOn })),
    });
  };
  await club('Football team', 'team', 'Wednesdays 15:00, school field', 22, patron?.id ?? null, students.slice(0, 5).map((s) => s.id), 'captain');
  await club('Debate society', 'society', 'Fridays 14:30, Hall B', null, null, students.slice(4, 8).map((s) => s.id), 'president');
}

/**
 * Discipline at the demo schools (module "discipline", FR-AC-08): switched
 * on, with a commendation and a late arrival for the first child of the demo
 * parent (or the first student), and a fight answered by a detention for
 * another student, recorded by a teacher and the administrator. Skipped
 * when the school already has records.
 */
async function seedDiscipline(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'discipline' } },
    update: {},
    create: { tenantId, moduleCode: 'discipline', active: true },
  });
  if (await prisma.disciplineRecord.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const year = await prisma.academicYear.findFirst({ where: { tenantId, isCurrent: true }, select: { id: true } });
  const teacher = await prisma.staffMember.findFirst({
    where: { tenantId, status: 'active', category: 'teaching', userId: { not: null } },
    select: { userId: true, firstName: true, lastName: true },
    orderBy: { staffNumber: 'asc' },
  });
  const admin = await prisma.user.findFirst({ where: { tenantId, roles: { some: { role: { archetype: 'admin' } } } }, select: { id: true, firstName: true, lastName: true } });
  if (!teacher?.userId || !admin) return;
  const child = await prisma.guardianLink.findFirst({ where: { tenantId }, select: { studentId: true }, orderBy: { createdAt: 'asc' } });
  const students = await prisma.student.findMany({ where: { tenantId, status: 'active' }, select: { id: true }, orderBy: { matricule: 'asc' }, take: 6 });
  const first = child?.studentId ?? students[0]?.id;
  const second = students.find((s) => s.id !== first)?.id;
  if (!first || !second) return;
  const ago = (days: number) => {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - days));
  };
  const by = { recordedByUserId: teacher.userId, recordedByName: `${teacher.firstName} ${teacher.lastName}` };
  const common = { tenantId, academicYearId: year?.id ?? null };
  await prisma.disciplineRecord.create({
    data: { ...common, ...by, studentId: first, kind: 'commendation', category: 'Academic excellence', points: 2, description: 'Best mark of the class in the mathematics test.', occurredOn: ago(12) },
  });
  await prisma.disciplineRecord.create({
    data: { ...common, ...by, studentId: first, kind: 'infraction', category: 'Lateness', severity: 'minor', points: -1, description: 'Arrived at 7:50, after the gate closed.', occurredOn: ago(5) },
  });
  const fight = await prisma.disciplineRecord.create({
    data: { ...common, ...by, studentId: second, kind: 'infraction', category: 'Fighting', severity: 'major', points: -3, description: 'Fought with a classmate during the long break.', occurredOn: ago(8) },
    select: { id: true },
  });
  await prisma.disciplineRecord.create({
    data: {
      ...common,
      recordedByUserId: admin.id,
      recordedByName: `${admin.firstName} ${admin.lastName}`,
      studentId: second,
      kind: 'sanction',
      category: 'Detention',
      points: 0,
      description: 'Two hours of detention on Saturday morning; parents informed.',
      occurredOn: ago(7),
      infractionId: fight.id,
    },
  });
}

/**
 * Mobile Money at the demo schools (FR-FN-03): the simulator, switched on for
 * the portal, so parents can try paying fees (no money moves; numbers ending
 * in 00 are declined, in 99 never answered). Never overwrites a real setup.
 */
async function seedMobileMoney(tenantId: string, adminName: string) {
  if (await prisma.mobileMoneyAccount.findFirst({ where: { tenantId }, select: { id: true } })) return;
  await prisma.mobileMoneyAccount.create({
    data: { tenantId, provider: 'simulator', environment: 'sandbox', enabled: true, portal: true, updatedByName: adminName },
  });
}

/**
 * Messaging at the demo schools (module "messaging"): switched on, with one
 * conversation between a parent and a teacher of their child this year, so
 * both see how it works. Skipped when the school already has conversations.
 */
async function seedMessaging(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'messaging' } },
    update: {},
    create: { tenantId, moduleCode: 'messaging', active: true },
  });
  if (await prisma.messageThread.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const year = await prisma.academicYear.findFirst({ where: { tenantId, isCurrent: true }, select: { id: true } });
  if (!year) return;
  const links = await prisma.guardianLink.findMany({
    where: { tenantId },
    select: { userId: true, studentId: true, user: { select: { firstName: true, lastName: true } }, student: { select: { firstName: true, lastName: true } } },
  });
  for (const link of links) {
    const enrollment = await prisma.enrollment.findFirst({ where: { tenantId, academicYearId: year.id, studentId: link.studentId, status: 'active' }, select: { sectionId: true } });
    if (!enrollment) continue;
    const assignment = await prisma.teacherAssignment.findFirst({
      where: { tenantId, academicYearId: year.id, sectionId: enrollment.sectionId, staffMember: { userId: { not: null } } },
      select: { subject: { select: { name: true } }, staffMember: { select: { userId: true, user: { select: { firstName: true, lastName: true } } } } },
    });
    const teacherId = assignment?.staffMember.userId;
    const teacher = assignment?.staffMember.user;
    if (!assignment || !teacherId || !teacher) continue;
    const parentName = `${link.user.firstName} ${link.user.lastName}`;
    const teacherName = `${teacher.firstName} ${teacher.lastName}`;
    const child = `${link.student.firstName} ${link.student.lastName}`;
    const first = new Date(Date.now() - 2 * 86_400_000);
    const reply = new Date(Date.now() - 86_400_000);
    const thread = await prisma.messageThread.create({
      data: { tenantId, subject: `${assignment.subject.name} homework`, studentId: link.studentId, studentName: child, startedById: link.userId, lastMessageAt: reply },
      select: { id: true },
    });
    await prisma.threadParticipant.createMany({
      data: [
        { tenantId, threadId: thread.id, userId: link.userId, name: parentName, kind: 'parent', lastReadAt: first },
        { tenantId, threadId: thread.id, userId: teacherId, name: teacherName, kind: 'staff', lastReadAt: reply },
      ],
    });
    await prisma.message.createMany({
      data: [
        { tenantId, threadId: thread.id, senderId: link.userId, senderName: parentName, body: `Good morning. ${link.student.firstName} was ill on Friday and missed the ${assignment.subject.name} lesson. Could you tell us what to revise?`, createdAt: first },
        { tenantId, threadId: thread.id, senderId: teacherId, senderName: teacherName, body: 'Good morning. Thank you for letting me know. The notes are in the exercise book of a classmate; the exercises are on page 42, numbers 1 to 6.', createdAt: reply },
      ],
    });
    return;
  }
}

/**
 * Payroll at the demo schools (module "payroll"): five salary scales, every
 * active staff member on one (teachers on T2, others on A1) with housing and
 * transport allowances, the example deductions, and last month's payroll
 * already approved so staff have a payslip. Skipped when the school already
 * has salary scales.
 */
const asJson = (v: unknown) => v as Prisma.InputJsonValue;

const DEMO_SCALES: [code: string, name: string, basic: number][] = [
  ['T1', 'Teacher, grade 1', 175_000],
  ['T2', 'Teacher, grade 2', 220_000],
  ['T3', 'Senior teacher', 285_000],
  ['A1', 'Administration 1', 150_000],
  ['S1', 'Support staff', 90_000],
];

async function seedPayroll(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'payroll' } },
    update: {},
    create: { tenantId, moduleCode: 'payroll', active: true },
  });
  if (await prisma.salaryScale.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const scales = new Map<string, { id: string; code: string; name: string; basic: number }>();
  for (const [code, name, basic] of DEMO_SCALES) {
    const row = await prisma.salaryScale.create({ data: { tenantId, code, name, basicSalary: basic }, select: { id: true } });
    scales.set(code, { id: row.id, code, name, basic });
  }
  await prisma.payrollSetting.create({ data: { tenantId, deductions: asJson(EXAMPLE_DEDUCTIONS), absencesUnpaid: false } });
  const staff = await prisma.staffMember.findMany({
    where: { tenantId, status: 'active' },
    select: { id: true, staffNumber: true, firstName: true, lastName: true, position: true, category: true },
    orderBy: { staffNumber: 'asc' },
  });
  const pays: { member: (typeof staff)[number]; scale: { id: string; code: string; name: string; basic: number }; allowances: { name: string; amount: number }[] }[] = [];
  for (const [i, member] of staff.entries()) {
    const scale = scales.get(member.category === 'teaching' ? (i % 4 === 0 ? 'T3' : 'T2') : 'A1')!;
    const allowances = [
      { name: 'Housing', amount: member.category === 'teaching' ? 30_000 : 20_000 },
      { name: 'Transport', amount: 15_000 },
    ];
    await prisma.staffPay.create({ data: { tenantId, staffMemberId: member.id, salaryScaleId: scale.id, allowances: asJson(allowances) } });
    pays.push({ member, scale, allowances });
  }
  if (pays.length === 0) return;

  const now = new Date();
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const month = last.toISOString().slice(0, 7);
  const days = workingDaysOf(month);
  const leave = await prisma.leaveRequest.findMany({ where: { tenantId, type: 'unpaid', status: 'approved' }, select: { staffMemberId: true, startDate: true, endDate: true } });
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 9));
  const run = await prisma.payrollRun.create({
    data: {
      tenantId,
      month,
      status: 'approved',
      workingDays: days.length,
      deductions: asJson(EXAMPLE_DEDUCTIONS),
      gross: 0,
      totalDeductions: 0,
      net: 0,
      createdByName: 'Demo data',
      computedAt: at,
      approvedByName: 'Demo data',
      approvedAt: at,
    },
    select: { id: true },
  });
  const totals = { gross: 0, deductions: 0, net: 0 };
  for (const [i, { member, scale, allowances }] of pays.entries()) {
    const unpaid = unpaidDaysOf(
      month,
      leave.filter((l) => l.staffMemberId === member.id).map((l) => ({ start: l.startDate.toISOString().slice(0, 10), end: l.endDate.toISOString().slice(0, 10) })),
      [],
    );
    const slip = computePayslip({ basic: scale.basic, allowances, unpaidDays: unpaid.length, workingDays: days.length }, EXAMPLE_DEDUCTIONS);
    await prisma.payslip.create({
      data: {
        tenantId,
        payrollRunId: run.id,
        staffMemberId: member.id,
        number: `PS-${month.replace('-', '')}-${String(i + 1).padStart(4, '0')}`,
        staffNumber: member.staffNumber,
        staffName: `${member.firstName} ${member.lastName}`,
        position: member.position,
        scaleCode: scale.code,
        scaleName: scale.name,
        basic: slip.basic,
        allowances: asJson(slip.allowances),
        allowancesTotal: slip.allowancesTotal,
        unpaidDays: slip.unpaidDays,
        absenceDeduction: slip.absenceDeduction,
        gross: slip.gross,
        deductions: asJson(slip.deductions),
        totalDeductions: slip.totalDeductions,
        net: slip.net,
      },
    });
    totals.gross += slip.gross;
    totals.deductions += slip.totalDeductions;
    totals.net += slip.net;
  }
  await prisma.payrollRun.update({ where: { id: run.id }, data: { gross: totals.gross, totalDeductions: totals.deductions, net: totals.net } });
}

/**
 * The school shop at the demo schools (module "inventory"): uniforms,
 * textbooks, meal vouchers and stationery with their stock, two of them
 * at or below their reorder level, and a few sales of the last days.
 * Skipped when the school already has items.
 */
const DEMO_ITEMS: [string, string, string, number, number, number][] = [
  // sku, name, category, price, stock, reorder level
  ['UNI-SHIRT-S', 'School shirt (S)', 'uniform', 4_500, 24, 10],
  ['UNI-SHIRT-M', 'School shirt (M)', 'uniform', 4_500, 8, 10],
  ['UNI-SKIRT', 'School skirt', 'uniform', 5_500, 18, 8],
  ['UNI-TROUSERS', 'School trousers', 'uniform', 6_000, 20, 8],
  ['BK-MATHS-F1', 'Mathematics Form 1', 'textbook', 6_000, 35, 10],
  ['BK-ENG-F1', 'English Language Form 1', 'textbook', 5_500, 3, 10],
  ['MEAL-WEEK', 'Meal voucher (one week)', 'meal_voucher', 3_500, 200, 40],
  ['STA-EXBOOK', 'Exercise book, 200 pages', 'stationery', 500, 400, 100],
  ['STA-PEN', 'Blue pen', 'stationery', 150, 600, 150],
];

async function seedInventory(tenantId: string) {
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'inventory' } },
    update: {},
    create: { tenantId, moduleCode: 'inventory', active: true },
  });
  if (await prisma.inventoryItem.findFirst({ where: { tenantId }, select: { id: true } })) return;
  const recorder = await prisma.user.findFirst({ where: { tenantId }, select: { id: true }, orderBy: { createdAt: 'asc' } });
  if (!recorder) return;
  const items = new Map<string, { id: string; name: string; price: number; stock: number }>();
  for (const [sku, name, category, unitPrice, stock, reorderLevel] of DEMO_ITEMS) {
    const row = await prisma.inventoryItem.create({ data: { tenantId, sku, name, category, unitPrice, stock, reorderLevel }, select: { id: true } });
    await prisma.stockMovement.create({ data: { tenantId, itemId: row.id, kind: 'restock', quantity: stock, stockAfter: stock, note: 'Opening stock', recordedByName: 'Demo data' } });
    items.set(sku, { id: row.id, name, price: unitPrice, stock });
  }
  const sales: [number, string, [string, number][]][] = [
    [3, 'cash', [['UNI-SHIRT-S', 2], ['UNI-TROUSERS', 1]]],
    [2, 'mobile_money', [['BK-MATHS-F1', 1], ['STA-EXBOOK', 6]]],
    [1, 'cash', [['MEAL-WEEK', 4]]],
    [1, 'mobile_money', [['UNI-SKIRT', 1], ['STA-PEN', 5]]],
  ];
  const year = new Date().getUTCFullYear();
  for (const [n, [daysAgo, method, lines]] of sales.entries()) {
    const soldOn = new Date(Date.UTC(year, new Date().getUTCMonth(), new Date().getUTCDate() - daysAgo));
    const priced = lines.map(([sku, quantity]) => ({ item: items.get(sku)!, quantity }));
    const total = priced.reduce((s, l) => s + l.item.price * l.quantity, 0);
    const sale = await prisma.sale.create({
      data: {
        tenantId,
        number: `SL-${soldOn.getUTCFullYear()}-${String(n + 1).padStart(5, '0')}`,
        soldOn,
        buyer: 'Walk-in parent',
        method,
        total,
        recordedByUserId: recorder.id,
        recordedByName: 'Demo data',
      },
      select: { id: true },
    });
    for (const { item, quantity } of priced) {
      item.stock -= quantity;
      await prisma.saleLine.create({ data: { tenantId, saleId: sale.id, itemId: item.id, name: item.name, quantity, unitPrice: item.price, amount: item.price * quantity } });
      await prisma.inventoryItem.update({ where: { id: item.id }, data: { stock: item.stock } });
      await prisma.stockMovement.create({ data: { tenantId, itemId: item.id, kind: 'sale', quantity: -quantity, stockAfter: item.stock, saleId: sale.id, recordedByName: 'Demo data' } });
    }
  }
}

/** Financial reports (module "analytics") wherever Finance is active: they read fees, the shop and expenses. */
async function seedAnalytics(tenantId: string) {
  const finance = await prisma.tenantModule.findFirst({ where: { tenantId, moduleCode: 'finance', active: true }, select: { tenantId: true } });
  if (!finance) return;
  await prisma.tenantModule.upsert({
    where: { tenantId_moduleCode: { tenantId, moduleCode: 'analytics' } },
    update: {},
    create: { tenantId, moduleCode: 'analytics', active: true },
  });
}

async function main() {
  await wakeDatabase();
  const password = process.env.SEED_DEFAULT_PASSWORD ?? randomBytes(9).toString('base64url');
  const passwordHash = await hash(password);
  const createdAccounts: string[] = [];

  // 1. Modules
  console.log('Modules and permissions…');
  const moduleIds = new Map<string, string>();
  for (const m of MODULES) {
    const row = await prisma.module.upsert({
      where: { code: m.code },
      update: { name: m.name, category: m.category, description: m.description, dependsOn: m.dependsOn },
      create: m,
    });
    moduleIds.set(m.code, row.id);
  }

  // 2. Permissions
  const permissionIds = new Map<string, string>();
  for (const [code, description] of Object.entries(PERMISSIONS)) {
    const moduleCode = code.split('.')[0];
    const moduleId = moduleIds.get(moduleCode);
    if (!moduleId) throw new Error(`Permission ${code} refers to unknown module ${moduleCode}`);
    const row = await prisma.permission.upsert({
      where: { code },
      update: { description, moduleId },
      create: { code, description, moduleId },
    });
    permissionIds.set(code, row.id);
  }

  // 3. Platform Super Admin
  console.log('Platform Super Admin…');
  const superAdmin = await upsertUser({
    tenantId: null,
    email: SUPER_ADMIN_EMAIL,
    firstName: 'Platform',
    lastName: 'Super Admin',
    passwordHash,
    isSuperAdmin: true,
  });
  if (superAdmin.created) createdAccounts.push(`${SUPER_ADMIN_EMAIL}  (Super Admin)`);

  // 4. Schools, base roles, admins
  for (const [index, s] of SCHOOLS.entries()) {
    console.log(`School ${index + 1} of ${SCHOOLS.length}: ${s.name}`);
    const tenant = await prisma.tenant.upsert({
      where: { slug: s.slug },
      update: { name: s.name, type: s.type },
      create: { slug: s.slug, name: s.name, type: s.type },
    });

    const roleIds = new Map<RoleArchetype, string>();
    for (const r of baseRolesFor(s.type)) {
      // The school's system role of this kind, under its old name if it was renamed since (a university's "Staff / Teacher" became "Staff / Lecturer").
      const existing = await prisma.role.findFirst({ where: { tenantId: tenant.id, archetype: r.archetype, isSystem: true }, select: { id: true } });
      const role = existing
        ? await prisma.role.update({ where: { id: existing.id }, data: { name: r.name, description: r.description } })
        : await prisma.role.upsert({
            where: { tenantId_name: { tenantId: tenant.id, name: r.name } },
            update: { description: r.description, archetype: r.archetype, isSystem: true },
            create: { tenantId: tenant.id, name: r.name, description: r.description, archetype: r.archetype, isSystem: true },
          });
      roleIds.set(r.archetype, role.id);
    }

    await grant(
      tenant.id,
      roleIds.get('admin')!,
      Object.keys(PERMISSIONS).filter((code) => !PARENT_PERMISSIONS.includes(code) && !STUDENT_PERMISSIONS.includes(code)),
      permissionIds,
    );
    await grant(tenant.id, roleIds.get('staff')!, TEACHER_PERMISSIONS, permissionIds);
    await grant(tenant.id, roleIds.get('parent')!, PARENT_PERMISSIONS, permissionIds);
    await grant(tenant.id, roleIds.get('student')!, STUDENT_PERMISSIONS, permissionIds);

    if (s.slug === 'northfield') {
      const examOfficer = await prisma.role.upsert({
        where: { tenantId_name: { tenantId: tenant.id, name: 'Exam Officer' } },
        update: {},
        create: {
          tenantId: tenant.id,
          name: 'Exam Officer',
          description: 'Validates and locks marks, approves changes to locked marks, publishes results.',
        },
      });
      await grant(tenant.id, examOfficer.id, EXAM_OFFICER_PERMISSIONS, permissionIds);
    }

    const admin = await upsertUser({
      tenantId: tenant.id,
      email: s.adminEmail,
      firstName: s.adminFirst,
      lastName: s.adminLast,
      passwordHash,
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: admin.user.id, roleId: roleIds.get('admin')! } },
      update: {},
      create: { userId: admin.user.id, roleId: roleIds.get('admin')!, tenantId: tenant.id },
    });
    if (admin.created) createdAccounts.push(`${s.adminEmail}  (Administrator, ${s.slug})`);

    // Module Registry: switch on the demo modules (only creates missing rows,
    // so a Super Admin's later changes are never overwritten).
    for (const moduleCode of ACTIVE_MODULES[s.slug] ?? []) {
      await prisma.tenantModule.upsert({
        where: { tenantId_moduleCode: { tenantId: tenant.id, moduleCode } },
        update: {},
        create: { tenantId: tenant.id, moduleCode, active: true },
      });
    }

    if (s.slug === 'northfield') {
      await step('academic', () => seedAcademic(tenant.id));
      await step('staff', () => seedStaff(tenant.id));
      await step('teaching', () => seedTeaching(tenant.id));
      await step('assessments', () => seedAssessments(tenant.id));
      await step('students', () => seedStudents(tenant.id));
      await step('marks', () => seedMarks(tenant.id));
      await step('ready class', () => seedReadyClass(tenant.id));
      await step('finance', () => seedFinance(tenant.id, { id: admin.user.id, name: `${s.adminFirst} ${s.adminLast}` }));
      await step('reductions', () => seedReductions(tenant.id, { id: admin.user.id, name: `${s.adminFirst} ${s.adminLast}` }));

      // A teacher account for Ngwa Brenda, linked to her staff record if that record has no account yet.
      const t = DEMO_TEACHER_ACCOUNT;
      const teacher = await upsertUser({ tenantId: tenant.id, email: t.email, firstName: t.firstName, lastName: t.lastName, passwordHash });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: teacher.user.id, roleId: roleIds.get('staff')! } },
        update: {},
        create: { userId: teacher.user.id, roleId: roleIds.get('staff')!, tenantId: tenant.id },
      });
      const linked = await prisma.staffMember.findFirst({ where: { userId: teacher.user.id }, select: { id: true } });
      if (!linked) {
        await prisma.staffMember.updateMany({
          where: { tenantId: tenant.id, staffNumber: t.staffNumber, userId: null },
          data: { userId: teacher.user.id },
        });
      }
      if (teacher.created) createdAccounts.push(`${t.email}  (Staff / Teacher, northfield)`);

      // An Exam Officer account, to show a role made by the school.
      const e = DEMO_EXAM_OFFICER_ACCOUNT;
      const examRole = await prisma.role.findFirst({ where: { tenantId: tenant.id, name: 'Exam Officer' }, select: { id: true } });
      if (examRole) {
        const officer = await upsertUser({ tenantId: tenant.id, email: e.email, firstName: e.firstName, lastName: e.lastName, passwordHash });
        await prisma.userRole.upsert({
          where: { userId_roleId: { userId: officer.user.id, roleId: examRole.id } },
          update: {},
          create: { userId: officer.user.id, roleId: examRole.id, tenantId: tenant.id },
        });
        if (officer.created) createdAccounts.push(`${e.email}  (Exam Officer, northfield)`);
      }

      // A Bursar: fees and payments only (FR-ID-01: a role the school made).
      const bursarRole = await prisma.role.upsert({
        where: { tenantId_name: { tenantId: tenant.id, name: 'Bursar' } },
        update: {},
        create: { tenantId: tenant.id, name: 'Bursar', description: 'Fees, payments, receipts and the cashier report.' },
      });
      await grant(tenant.id, bursarRole.id, BURSAR_PERMISSIONS, permissionIds);
      const bursar = await upsertUser({ tenantId: tenant.id, email: 'bursar@northfield.school', firstName: 'Peter', lastName: 'Achu', passwordHash });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: bursar.user.id, roleId: bursarRole.id } },
        update: {},
        create: { userId: bursar.user.id, roleId: bursarRole.id, tenantId: tenant.id },
      });
      if (!(await prisma.staffMember.findFirst({ where: { userId: bursar.user.id }, select: { id: true } }))) {
        await prisma.staffMember.updateMany({ where: { tenantId: tenant.id, staffNumber: 'STF-0006', userId: null }, data: { userId: bursar.user.id } });
      }
      if (bursar.created) createdAccounts.push('bursar@northfield.school  (Bursar, northfield)');

      // A Discipline Master: conduct records school-wide, sanctions and suspensions (FR-AC-08).
      const disciplineRole = await prisma.role.upsert({
        where: { tenantId_name: { tenantId: tenant.id, name: 'Discipline Master' } },
        update: {},
        create: { tenantId: tenant.id, name: 'Discipline Master', description: 'Conduct records of every student: sanctions, suspensions and expulsions.' },
      });
      await grant(tenant.id, disciplineRole.id, DISCIPLINE_MASTER_PERMISSIONS, permissionIds);
      const master = await upsertUser({ tenantId: tenant.id, email: 'discipline@northfield.school', firstName: 'Paul', lastName: 'Etoa', passwordHash });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: master.user.id, roleId: disciplineRole.id } },
        update: {},
        create: { userId: master.user.id, roleId: disciplineRole.id, tenantId: tenant.id },
      });
      if (master.created) createdAccounts.push('discipline@northfield.school  (Discipline Master, northfield)');

      // A parent following two children of Form 1 A (parent portal, FR-ID-04).
      const parent = await upsertUser({ tenantId: tenant.id, email: 'parent@northfield.school', firstName: 'Grace', lastName: 'Abena', passwordHash });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: parent.user.id, roleId: roleIds.get('parent')! } },
        update: {},
        create: { userId: parent.user.id, roleId: roleIds.get('parent')!, tenantId: tenant.id },
      });
      const form1 = await prisma.schoolClass.findFirst({ where: { tenantId: tenant.id, name: 'Form 1' }, select: { id: true } });
      const f1a = form1 ? await prisma.section.findFirst({ where: { classId: form1.id, name: 'A' }, select: { id: true } }) : null;
      if (f1a) {
        const children = await prisma.enrollment.findMany({
          where: { tenantId: tenant.id, sectionId: f1a.id, status: 'active' },
          select: { studentId: true, student: { select: { matricule: true } } },
        });
        children.sort((a, b) => a.student.matricule.localeCompare(b.student.matricule));
        for (const [i, c] of children.slice(0, 2).entries()) {
          await prisma.guardianLink.upsert({
            where: { userId_studentId: { userId: parent.user.id, studentId: c.studentId } },
            update: {},
            create: { tenantId: tenant.id, userId: parent.user.id, studentId: c.studentId, relationship: i === 0 ? 'Mother' : 'Guardian' },
          });
        }
      }
      if (parent.created) createdAccounts.push('parent@northfield.school  (Parent of two Form 1 A students, northfield)');
    }

    if (s.slug === 'sunrise') {
      await step('academic', () => seedAcademic(tenant.id, SUNRISE_ACADEMIC));
      await step('staff', () => seedStaff(tenant.id, SUNRISE_STAFF));
      await step('students', () => seedStudents(tenant.id, SUNRISE_STUDENTS));
    }

    const demo = DEMO_SCHOOLS[s.slug];
    if (demo) {
      await step('academic', () => seedAcademic(tenant.id, demo.academic));
      await step('staff', () => seedStaff(tenant.id, demo.staff));
      await step('teaching', () => seedTeaching(tenant.id, demo.teacherOf));
      await step('assessments', () => seedAssessments(tenant.id, demo.assessments, demo.period));
      await step('students', () => seedStudents(tenant.id, demo.students));
      await step('marks', () => seedMarks(tenant.id, demo.assessments));
      await step('ready class', () => seedReadyClass(tenant.id, demo.ready, demo.assessments));

      const t = demo.teacher;
      const teacher = await upsertUser({ tenantId: tenant.id, email: t.email, firstName: t.firstName, lastName: t.lastName, passwordHash });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: teacher.user.id, roleId: roleIds.get('staff')! } },
        update: {},
        create: { userId: teacher.user.id, roleId: roleIds.get('staff')!, tenantId: tenant.id },
      });
      if (!(await prisma.staffMember.findFirst({ where: { userId: teacher.user.id }, select: { id: true } }))) {
        await prisma.staffMember.updateMany({
          where: { tenantId: tenant.id, staffNumber: t.staffNumber, userId: null },
          data: { userId: teacher.user.id },
        });
      }
      if (teacher.created) createdAccounts.push(`${t.email}  (${s.type === 'university' ? 'Staff / Lecturer' : 'Staff / Teacher'}, ${s.slug})`);

      if (demo.customRole) {
        const c = demo.customRole;
        const role = await prisma.role.upsert({
          where: { tenantId_name: { tenantId: tenant.id, name: c.name } },
          update: {},
          create: { tenantId: tenant.id, name: c.name, description: c.description },
        });
        await grant(tenant.id, role.id, c.permissions, permissionIds);
        const who = await upsertUser({ tenantId: tenant.id, ...c.account, passwordHash });
        await prisma.userRole.upsert({
          where: { userId_roleId: { userId: who.user.id, roleId: role.id } },
          update: {},
          create: { userId: who.user.id, roleId: role.id, tenantId: tenant.id },
        });
        if (who.created) createdAccounts.push(`${c.account.email}  (${c.name}, ${s.slug})`);
      }
    }

    if (TIMETABLE_DEMO.includes(s.slug)) await step('timetable', () => seedTimetable(tenant.id, s.type));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('leave', () => seedLeave(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('calendar', () => seedCalendar(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('staff attendance', () => seedStaffAttendance(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('syllabus', () => seedSyllabus(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('budget', () => seedBudget(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('inventory', () => seedInventory(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('payroll', () => seedPayroll(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('messaging', () => seedMessaging(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('notifications', () => seedNotifications(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('homework', () => seedHomework(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('hr', () => seedHr(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('certifications', () => seedCertifications(tenant.id, `${s.adminFirst} ${s.adminLast}`));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('billing', () => seedBilling(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('clubs', () => seedClubs(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('discipline', () => seedDiscipline(tenant.id));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('mobile money', () => seedMobileMoney(tenant.id, `${s.adminFirst} ${s.adminLast}`));
    if (TIMETABLE_DEMO.includes(s.slug)) await step('student logins', () => seedStudentLogins(tenant.id, s.slug, s.type, passwordHash, createdAccounts));
    await step('analytics', () => seedAnalytics(tenant.id));
    await step('credits', () => seedCredits(tenant.id));
  }

  // 5. Audit
  console.log('Finishing…');
  await prisma.auditLog.create({
    data: { action: 'seed.run', detail: { schools: SCHOOLS.map((s) => s.slug) } },
  });

  // 6. Report
  console.log(`\nSeed complete: ${MODULES.length} modules, ${Object.keys(PERMISSIONS).length} permissions, ${SCHOOLS.length} schools.`);
  if (createdAccounts.length > 0) {
    console.log('\nNew accounts (must change password at first sign-in):');
    for (const a of createdAccounts) console.log(`  - ${a}`);
    if (!process.env.SEED_DEFAULT_PASSWORD) {
      console.log(`\nGenerated password for these accounts: ${password}`);
      console.log('It is shown only now. Store it safely, or set SEED_DEFAULT_PASSWORD in .env and re-create the accounts.');
    }
  } else {
    console.log('No new accounts created (they already exist).');
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

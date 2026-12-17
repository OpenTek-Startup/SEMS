import { moduleOfPermission } from '../src/core/modules/module-rules';
import { randomUUID } from 'node:crypto';
import { currentTenantId } from '../src/core/tenancy/tenant-context';
import { scopeArgs } from '../src/core/tenancy/tenant-scope';

/**
 * A tiny in-memory stand-in for the Prisma calls the services make, so the
 * e2e tests run without a database (also in CI). It understands only the
 * `where` shapes those services use. `scoped()` puts the REAL tenant-scope
 * rules in front of it, exactly like TenantPrismaService does.
 */
type Row = Record<string, any>;

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'OR') return (expected as Row[]).some((w) => matches(row, w));
    const actual = row[key];
    if (expected === null) return actual === null || actual === undefined;
    if (expected instanceof Date) return actual?.getTime() === expected.getTime();
    if (typeof expected === 'object') {
      if ('path' in expected) return actual?.[expected.path[0]] === expected.equals;
      // Every operator present must hold (e.g. { gte, lt } for a date range).
      const checks: boolean[] = [];
      if ('in' in expected) checks.push((expected.in as unknown[]).includes(actual));
      if ('notIn' in expected) checks.push(!(expected.notIn as unknown[]).includes(actual));
      if ('not' in expected) checks.push(actual !== expected.not);
      // Like SQL: null is never greater or smaller than anything.
      const some = actual !== null && actual !== undefined;
      if ('gte' in expected) checks.push(some && actual >= expected.gte);
      if ('lt' in expected) checks.push(some && actual < expected.lt);
      if ('lte' in expected) checks.push(some && actual <= expected.lte);
      if ('has' in expected) checks.push(Array.isArray(actual) && actual.includes(expected.has));
      if ('startsWith' in expected) checks.push(typeof actual === 'string' && actual.startsWith(expected.startsWith));
      return checks.length > 0 && checks.every(Boolean);
    }
    return actual === expected;
  });
}

export interface FakeTenant {
  id: string;
  slug: string;
  name: string;
  type?: string;
  status?: string;
  messageCredits?: number;
  plan?: string;
}

export interface FakeRole {
  id: string;
  tenantId: string;
  name: string;
  archetype: string | null;
  permissions: string[];
  description?: string | null;
}

interface FakeUserRole {
  userId: string;
  roleId: string;
  tenantId: string;
}

/**
 * A generic table with the flat operations the academic service uses
 * (no relations, no select: every row field is returned).
 */
export class FakeTable {
  rows: Row[] = [];

  /**
   * withId: give new rows a uuid. defaults: the column defaults of the real
   * table (@default(...) in schema.prisma, and null for optional columns),
   * which Postgres fills in and the services rely on.
   */
  constructor(
    private readonly withId = true,
    private readonly defaults: Row = {},
    /** stamped: fill createdAt / updatedAt like @default(now()) and @updatedAt */
    private readonly stamped = false,
    /** unique: column sets that must be unique (@unique / @@unique); a clash throws P2002 like Prisma */
    private readonly unique: string[][] = [],
  ) {}

  private fresh(data: Row): Row {
    const stamps = this.stamped ? { createdAt: new Date(), updatedAt: new Date() } : {};
    const row: Row = this.withId ? { id: randomUUID(), ...this.defaults, ...stamps, ...data } : { ...this.defaults, ...stamps, ...data };
    const same = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);
    for (const cols of this.unique) {
      if (this.rows.some((r) => cols.every((c) => same(r[c], row[c])))) throw Object.assign(new Error(`Unique constraint failed on ${cols.join(', ')}`), { code: 'P2002', meta: { target: cols } });
    }
    return row;
  }

  private find(where: Row = {}): Row {
    const row = this.rows.find((r) => matches(r, where));
    if (!row) throw new Error('Record to update/delete not found');
    return row;
  }

  readonly ops = {
    findMany: async ({ where }: Row = {}) => this.rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
    findFirst: async ({ where }: Row = {}) => {
      const row = this.rows.find((r) => matches(r, where));
      return row ? { ...row } : null;
    },
    findUnique: async ({ where }: Row = {}) => {
      const row = this.rows.find((r) => matches(r, where));
      return row ? { ...row } : null;
    },
    count: async ({ where }: Row = {}) => this.rows.filter((r) => matches(r, where)).length,
    create: async ({ data }: Row) => {
      const row: Row = this.fresh(data);
      this.rows.push(row);
      return { ...row };
    },
    createMany: async ({ data }: Row) => {
      const list = (Array.isArray(data) ? data : [data]) as Row[];
      for (const d of list) this.rows.push(this.fresh(d));
      return { count: list.length };
    },
    update: async ({ where, data }: Row) => {
      const row = this.find(where);
      Object.assign(row, data, this.stamped ? { updatedAt: new Date() } : {});
      return { ...row };
    },
    updateMany: async ({ where, data }: Row) => {
      const hits = this.rows.filter((r) => matches(r, where));
      for (const r of hits) Object.assign(r, data);
      return { count: hits.length };
    },
    delete: async ({ where }: Row) => {
      const row = this.find(where);
      this.rows = this.rows.filter((r) => r !== row);
      return { ...row };
    },
    deleteMany: async ({ where }: Row = {}) => {
      const before = this.rows.length;
      this.rows = this.rows.filter((r) => !matches(r, where));
      return { count: before - this.rows.length };
    },
  };
}

export class FakeAuthDb {
  tenants: FakeTenant[] = [];
  users: Row[] = [];
  roles: FakeRole[] = [];
  userRoles: FakeUserRole[] = [];
  sessions: Row[] = [];
  audit: Row[] = [];
  /** Module catalogue: { code, name, category, description, dependsOn } */
  modules: Row[] = [];
  /** Module Registry rows: { tenantId, moduleCode, active } */
  tenantModules: Row[] = [];
  /** Permission catalogue: { id, code } (school creation grants from it) */
  permissions: Row[] = [];
  /** Academic structure (Phase 2) */
  readonly academicYears = new FakeTable();
  readonly terms = new FakeTable();
  readonly classes = new FakeTable();
  readonly sections = new FakeTable();
  readonly subjects = new FakeTable();
  readonly classSubjects = new FakeTable(false);
  /** Staff (Phase 2) */
  readonly staffMembers = new FakeTable(true, { status: 'active', email: null, phone: null, hireDate: null, userId: null, departmentId: null, contractType: null, contractStart: null, contractEnd: null });
  /** Teaching (Phase 2) */
  readonly teacherAssignments = new FakeTable();
  /** Assessment (Phase 3) */
  readonly assessments = new FakeTable(true, {
    maxScore: 20,
    weight: 1,
    heldOn: null,
    status: 'open',
    submittedAt: null,
    validatedAt: null,
    lockedAt: null,
  });
  /** Students and enrollment (Phase 2) */
  readonly students = new FakeTable(true, {
    status: 'active',
    dateOfBirth: null,
    placeOfBirth: null,
    guardianName: null,
    guardianPhone: null,
    guardianRelationship: null,
    admittedOn: null,
    userId: null,
    nationality: null,
    homeAddress: null,
    previousSchool: null,
  });
  readonly enrollments = new FakeTable(true, { status: 'active', leftOn: null, reason: null });
  /** Platform table (unscoped): Super Admin support sessions. */
  readonly supportSessions = new FakeTable(true, { readOnly: true, startedAt: null, endedAt: null, endedReason: null }, true);
  /** Marks (Phase 3) */
  readonly marks = new FakeTable(true, { score: null, absent: false });
  /** Results (Phase 3) */
  readonly resultPublications = new FakeTable(true, { version: 1 });
  /** Attendance (Phase 3) */
  readonly attendanceRegisters = new FakeTable(true, {}, true);
  readonly attendanceRecords = new FakeTable(true, { note: null }, true);
  readonly lessonRegisters = new FakeTable(true, {}, true);
  readonly lessonAttendances = new FakeTable(true, { note: null }, true);
  readonly transcriptIssues = new FakeTable(true, { voidedAt: null, voidedByName: null, voidReason: null }, true);
  readonly subjectPrerequisites = new FakeTable(true, {}, true);
  readonly studentHealth = new FakeTable(true, { bloodGroup: null, allergies: null, conditions: null, medications: null, doctorName: null, doctorPhone: null, notes: null }, true);
  readonly emergencyContacts = new FakeTable(true, { relationship: null }, true);
  readonly clubs = new FakeTable(true, { description: null, meets: null, capacity: null, patronId: null, active: true }, true);
  readonly clubMemberships = new FakeTable(true, { role: 'member', leftOn: null, leftReason: null }, true);
  readonly disciplineRecords = new FakeTable(true, {
    academicYearId: null, severity: null, points: 0, startsOn: null, endsOn: null, infractionId: null, staffOnly: false, voidedAt: null, voidedByName: null, voidReason: null,
  }, true);
  readonly departments = new FakeTable(true, { headStaffId: null }, true);
  readonly studentDocuments = new FakeTable(true, {}, true);
  readonly creditMovements = new FakeTable(true, { reference: null, note: null, broadcastId: null }, true);
  readonly platformInvoices = new FakeTable(true, { status: 'open', paidOn: null, paymentReference: null, voidReason: null, settledByName: null }, true, [['number'], ['tenantId', 'periodStart']]);
  readonly staffCertifications = new FakeTable(true, { reference: null, expiresOn: null }, true);
  readonly mobileMoneyAccounts = new FakeTable(true, { environment: 'sandbox', enabled: false, portal: true, sealedKeys: null, keyHint: null }, true);
  readonly mobileMoneyRequests = new FakeTable(true, {
    status: 'pending', transactionId: null, failureReason: null, paymentId: null, settlingAt: null, checkedAt: null, completedAt: null, payerNumber: null, checkoutUrl: null, simulatedOutcome: null,
  }, true);
  /** Finance */
  readonly feeItems = new FakeTable(true, { classId: null, dueDate: null }, true);
  readonly payments = new FakeTable(true, { reference: null, voidedAt: null, voidedByName: null, voidReason: null }, true);
  readonly feeReductions = new FakeTable(true, { feeItemId: null, reason: null, revokedAt: null, revokedByName: null, revokeReason: null }, true);
  readonly siblingDiscounts = new FakeTable(true, { feeItemIds: [] }, true);
  readonly invoices = new FakeTable(true, { voidedAt: null, voidedByName: null, voidReason: null }, true);
  /** Timetable */
  readonly timetablePeriods = new FakeTable(true, { label: null }, true);
  readonly timetableSlots = new FakeTable(true, { staffMemberId: null, room: null }, true);
  /** Leave */
  readonly leavePolicies = new FakeTable(true, { days: null }, true);
  readonly leaveRequests = new FakeTable(
    true,
    {
      status: 'pending',
      requestedById: null,
      reviewedById: null,
      reviewedByName: null,
      reviewedAt: null,
      reviewNote: null,
      decidedById: null,
      decidedByName: null,
      decidedAt: null,
      decisionNote: null,
    },
    true,
  );
  readonly leaveCovers = new FakeTable(true, {}, true);
  /** Staff attendance */
  readonly staffAttendancePolicies = new FakeTable(true, {}, true);
  readonly staffAttendanceRecords = new FakeTable(true, { checkIn: null, checkOut: null, note: null, source: 'office', recordedById: null, recordedByName: null }, true);
  /** Syllabus */
  readonly syllabusTopics = new FakeTable(true, { termId: null, plannedDate: null }, true);
  readonly syllabusCoverages = new FakeTable(true, { note: null, recordedById: null, recordedByName: null }, true);
  /** Budget */
  readonly budgetLines = new FakeTable(true, { note: null }, true);
  readonly expenses = new FakeTable(
    true,
    { reference: null, overdraft: false, overdraftReason: null, voidedAt: null, voidedByName: null, voidReason: null },
    true,
  );
  /** Inventory */
  readonly inventoryItems = new FakeTable(true, { stock: 0, reorderLevel: 0, active: true }, true);
  readonly stockMovements = new FakeTable(true, { note: null, saleId: null }, true);
  readonly sales = new FakeTable(true, { buyer: null, studentId: null, voidedAt: null, voidedByName: null, voidReason: null }, true);
  readonly saleLines = new FakeTable(true, {}, false);
  /** Payroll */
  readonly payrollSettings = new FakeTable(true, { absencesUnpaid: false, fourEyes: false }, true);
  readonly salaryScales = new FakeTable(true, {}, true);
  readonly staffPays = new FakeTable(true, {}, true);
  readonly payrollRuns = new FakeTable(
    true,
    { status: 'draft', computedById: null, computedByName: null, approvedByName: null, approvedAt: null, cancelledByName: null, cancelledAt: null, cancelReason: null },
    true,
  );
  readonly payslips = new FakeTable(true, {}, true);
  /** Messaging */
  readonly messageThreads = new FakeTable(true, { studentId: null, studentName: null }, true);
  readonly threadParticipants = new FakeTable(true, { lastReadAt: null }, false);
  readonly messages = new FakeTable(true, {}, false);
  /** Notifications */
  readonly notifications = new FakeTable(true, { broadcastId: null, readAt: null }, true);
  readonly notificationBroadcasts = new FakeTable(true, {}, true);
  /** Homework */
  readonly assignments = new FakeTable(true, { bookReference: null, links: [], maxScore: null, allowLate: false, status: 'draft', publishedAt: null }, true);
  readonly assignmentSubmissions = new FakeTable(
    true,
    { text: null, link: null, onPaper: false, submittedAt: null, late: false, score: null, feedback: null, gradedAt: null, gradedByName: null },
    true,
  );
  readonly notificationDeliveries = new FakeTable(true, { userId: null, studentId: null, dedupeKey: null, channel: null, address: null }, true);
  /** Calendar */
  readonly calendarEvents = new FakeTable(
    true,
    { audience: 'everyone', startTime: null, endTime: null, location: null, description: null, createdById: null, createdByName: null },
    true,
  );
  /** Guardians */
  readonly guardianLinks = new FakeTable(true, { relationship: null }, true);

  reset() {
    this.tenants = [];
    this.users = [];
    this.roles = [];
    this.userRoles = [];
    this.sessions = [];
    this.audit = [];
    this.modules = [];
    this.tenantModules = [];
    this.permissions = [];
    const tables = [
      this.academicYears,
      this.terms,
      this.classes,
      this.sections,
      this.subjects,
      this.classSubjects,
      this.staffMembers,
      this.teacherAssignments,
      this.assessments,
      this.students,
      this.enrollments,
      this.marks,
      this.resultPublications,
      this.attendanceRegisters,
      this.attendanceRecords,
      this.feeItems,
      this.payments,
      this.feeReductions,
      this.lessonRegisters,
      this.lessonAttendances,
      this.transcriptIssues,
      this.subjectPrerequisites,
      this.studentHealth,
      this.emergencyContacts,
      this.clubs,
      this.clubMemberships,
      this.disciplineRecords,
      this.departments,
      this.mobileMoneyAccounts,
      this.staffCertifications,
      this.studentDocuments,
      this.creditMovements,
      this.platformInvoices,
      this.mobileMoneyRequests,
      this.supportSessions,
      this.siblingDiscounts,
      this.invoices,
      this.timetablePeriods,
      this.timetableSlots,
      this.leavePolicies,
      this.leaveRequests,
      this.leaveCovers,
      this.calendarEvents,
      this.staffAttendancePolicies,
      this.staffAttendanceRecords,
      this.syllabusTopics,
      this.syllabusCoverages,
      this.budgetLines,
      this.expenses,
      this.inventoryItems,
      this.stockMovements,
      this.sales,
      this.saleLines,
      this.payrollSettings,
      this.salaryScales,
      this.staffPays,
      this.payrollRuns,
      this.payslips,
      this.messageThreads,
      this.threadParticipants,
      this.messages,
      this.notifications,
      this.notificationBroadcasts,
      this.notificationDeliveries,
      this.assignments,
      this.assignmentSubmissions,
      this.guardianLinks,
    ];
    for (const t of tables) {
      t.rows = [];
    }
  }

  /** Switch modules on for a school (test setup). */
  activate(tenantId: string, codes: string[]) {
    for (const moduleCode of codes) this.tenantModules.push({ tenantId, moduleCode, active: true });
  }

  addUser(user: Row, roleIds: string[] = []): Row {
    const row: Row = {
      id: randomUUID(),
      tenantId: null,
      status: 'active',
      isSuperAdmin: false,
      mustChangePassword: false,
      lastLoginAt: null,
      mfaSecret: null,
      mfaPendingSecret: null,
      mfaEnabledAt: null,
      mfaLastStep: null,
      mfaRecoveryHashes: [],
      createdAt: new Date(),
      ...user,
    };
    this.users.push(row);
    for (const roleId of roleIds) {
      this.userRoles.push({ userId: row.id, roleId, tenantId: row.tenantId });
    }
    return row;
  }

  /** User row enriched with tenant and roles (superset of every select used). */
  private userView(user: Row) {
    const tenant = this.tenants.find((t) => t.id === user.tenantId) ?? null;
    const roles = this.userRoles
      .filter((ur) => ur.userId === user.id)
      .map((ur) => this.roles.find((r) => r.id === ur.roleId))
      .filter((r): r is FakeRole => !!r)
      .map((r) => ({
        role: {
          id: r.id,
          name: r.name,
          archetype: r.archetype,
          permissions: r.permissions.map((code) => ({ permission: { code } })),
        },
      }));
    return { ...user, tenant, roles };
  }

  private roleView(role: FakeRole) {
    return {
      ...role,
      description: role.description ?? null,
      isSystem: role.archetype !== null,
      permissions: role.permissions.map((code) => ({ permission: { code } })),
    };
  }

  private sessionView(session: Row) {
    const user = this.users.find((u) => u.id === session.userId);
    const support = session.supportSessionId ? this.supportSessions.rows.find((r) => r.id === session.supportSessionId) : null;
    return { ...session, user: { ...user }, supportSession: support ? { ...support } : null };
  }

  readonly user = {
    findFirst: async ({ where }: Row = {}) => {
      const user = this.users.find((u) => matches(u, where));
      return user ? this.userView(user) : null;
    },
    findUnique: async ({ where }: Row) => {
      const user = this.users.find((u) => matches(u, where));
      return user ? this.userView(user) : null;
    },
    findMany: async ({ where }: Row = {}) =>
      this.users.filter((u) => matches(u, where)).map((u) => this.userView(u)),
    create: async ({ data }: Row) => this.userView(this.addUser(data)),
    update: async ({ where, data }: Row) => {
      const user = this.users.find((u) => matches(u, where));
      if (!user) throw new Error('user not found');
      Object.assign(user, data);
      return this.userView(user);
    },
    updateMany: async ({ where, data }: Row) => {
      const hits = this.users.filter((u) => matches(u, where));
      for (const u of hits) Object.assign(u, data);
      return { count: hits.length };
    },
  };

  readonly role = {
    findMany: async ({ where }: Row = {}) =>
      this.roles.filter((r) => matches(r, where)).map((r) => this.roleView(r)),
    create: async ({ data }: Row) => {
      const role: FakeRole = {
        id: randomUUID(),
        tenantId: data.tenantId,
        name: data.name,
        archetype: data.archetype ?? null,
        permissions: [],
        description: data.description ?? null,
      };
      this.roles.push(role);
      return this.roleView(role);
    },
    update: async ({ where, data }: Row) => {
      const role = this.roles.find((r) => matches(r, where));
      if (!role) throw new Error('role not found');
      if (data.name !== undefined) role.name = data.name;
      if (data.description !== undefined) role.description = data.description;
      return this.roleView(role);
    },
    delete: async ({ where }: Row) => {
      const role = this.roles.find((r) => matches(r, where));
      if (!role) throw new Error('role not found');
      this.roles = this.roles.filter((r) => r !== role);
      return this.roleView(role);
    },
  };

  /** The catalogue, with the module each permission belongs to (by its code). */
  readonly permission = {
    findMany: async ({ where }: Row = {}) =>
      this.permissions
        .filter((p) => !where?.code?.in || (where.code.in as string[]).includes(p.code))
        .map((p) => {
          const code = moduleOfPermission(p.code);
          return { ...p, description: p.description ?? null, module: { code, name: this.modules.find((m) => m.code === code)?.name ?? code } };
        }),
  };

  /** Grants are stored on the fake role as permission codes. */
  readonly rolePermission = {
    createMany: async ({ data }: Row) => {
      const rows = (Array.isArray(data) ? data : [data]) as Row[];
      for (const d of rows) {
        const role = this.roles.find((r) => r.id === d.roleId);
        const permission = this.permissions.find((p) => p.id === d.permissionId);
        if (role && permission && !role.permissions.includes(permission.code)) role.permissions.push(permission.code);
      }
      return { count: rows.length };
    },
    deleteMany: async ({ where }: Row = {}) => {
      const role = this.roles.find((r) => r.id === where?.roleId);
      const count = role?.permissions.length ?? 0;
      if (role) role.permissions = [];
      return { count };
    },
    findMany: async ({ where }: Row = {}) => {
      const role = this.roles.find((r) => r.id === where?.roleId);
      return (role?.permissions ?? []).map((code) => ({ permission: { code } }));
    },
  };

  readonly userRole = {
    findMany: async ({ where }: Row = {}) => this.userRoles.filter((ur) => matches(ur as unknown as Row, where)).map((ur) => ({ ...ur })),
    create: async ({ data }: Row) => {
      this.userRoles.push({ ...(data as FakeUserRole) });
      return { ...data };
    },
    deleteMany: async ({ where }: Row = {}) => {
      const before = this.userRoles.length;
      this.userRoles = this.userRoles.filter((ur) => !matches(ur, where));
      return { count: before - this.userRoles.length };
    },
    createMany: async ({ data }: Row) => {
      const rows = (Array.isArray(data) ? data : [data]) as FakeUserRole[];
      this.userRoles.push(...rows.map((r) => ({ ...r })));
      return { count: rows.length };
    },
  };

  readonly session = {
    create: async ({ data }: Row) => {
      const row = {
        id: randomUUID(),
        previousTokenHash: null,
        rotatedAt: null,
        revokedAt: null,
        revokedReason: null,
        createdAt: new Date(),
        supportSessionId: null,
        ...data,
      };
      this.sessions.push(row);
      return { ...row };
    },
    findUnique: async ({ where }: Row) => {
      const session = this.sessions.find((s) => matches(s, where));
      return session ? this.sessionView(session) : null;
    },
    update: async ({ where, data }: Row) => {
      const session = this.sessions.find((s) => matches(s, where));
      if (!session) throw new Error('session not found');
      Object.assign(session, data);
      return { ...session };
    },
    updateMany: async ({ where, data }: Row) => {
      const hits = this.sessions.filter((s) => matches(s, where));
      for (const s of hits) Object.assign(s, data);
      return { count: hits.length };
    },
  };

  readonly tenant = {
    findMany: async () => [...this.tenants].sort((a, b) => a.name.localeCompare(b.name)),
    findUnique: async ({ where }: Row) => {
      const tenant = this.tenants.find((t) => matches(t, where));
      return tenant ? { ...tenant } : null;
    },
    create: async ({ data }: Row) => {
      const tenant = { id: randomUUID(), status: 'active', ...data } as FakeTenant;
      this.tenants.push(tenant);
      return { ...tenant };
    },
    update: async ({ where, data }: Row) => {
      const tenant = this.tenants.find((t) => matches(t, where)) as Row | undefined;
      if (!tenant) throw new Error('tenant not found');
      for (const [k, v] of Object.entries(data as Row)) {
        // Prisma's atomic number updates.
        if (v && typeof v === 'object' && ('increment' in v || 'decrement' in v)) tenant[k] = (Number(tenant[k]) || 0) + (Number(v.increment) || 0) - (Number(v.decrement) || 0);
        else tenant[k] = v;
      }
      return { ...tenant };
    },
  };

  readonly module = {
    findMany: async () =>
      [...this.modules]
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((m) => ({ description: null, dependsOn: [], ...m })),
  };

  readonly tenantModule = {
    findMany: async ({ where }: Row = {}) => this.tenantModules.filter((r) => matches(r, where)).map((r) => ({ ...r })),
    upsert: async ({ where, update, create }: Row) => {
      const key = where.tenantId_moduleCode;
      const row = this.tenantModules.find((r) => r.tenantId === key.tenantId && r.moduleCode === key.moduleCode);
      if (row) Object.assign(row, update);
      else this.tenantModules.push({ ...create });
      return { ...(row ?? create) };
    },
  };

  readonly auditLog = {
    create: async ({ data }: Row) => {
      const row = { id: randomUUID(), createdAt: new Date(), seq: this.audit.length, ...data };
      this.audit.push(row);
      return row;
    },
    count: async ({ where }: Row = {}) => this.audit.filter((a) => matches(a, where)).length,
    /** Newest first (createdAt, then insertion order), with the actor joined. */
    findMany: async ({ where, skip = 0, take }: Row = {}) =>
      this.audit
        .filter((a) => matches(a, where))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.seq - a.seq)
        .slice(skip, take === undefined ? undefined : skip + take)
        .map((a) => {
          const actor = this.users.find((u) => u.id === a.actorUserId);
          return {
            ...a,
            actor: actor
              ? { id: actor.id, firstName: actor.firstName, lastName: actor.lastName, email: actor.email }
              : null,
          };
        }),
  };

  actions(): string[] {
    return this.audit.map((a) => a.action);
  }

  /**
   * The same models seen through the real tenant-scope rules, standing in
   * for TenantPrismaService.db in tests.
   */
  scoped() {
    const models: Record<string, Row> = {
      // Not school-owned (tenant-scope leaves it alone): the school's own settings, e.g. grading.
      tenant: this.tenant,
      // Platform table, read with an explicit tenantId (the school's audit log names its supporters).
      supportSession: this.supportSessions.ops,
      user: this.user,
      role: this.role,
      userRole: this.userRole,
      permission: this.permission,
      rolePermission: this.rolePermission,
      session: this.session,
      auditLog: this.auditLog,
      academicYear: this.academicYears.ops,
      term: this.terms.ops,
      schoolClass: this.classes.ops,
      section: this.sections.ops,
      subject: this.subjects.ops,
      classSubject: this.classSubjects.ops,
      staffMember: this.staffMembers.ops,
      teacherAssignment: this.teacherAssignments.ops,
      assessment: this.assessments.ops,
      student: this.students.ops,
      enrollment: this.enrollments.ops,
      mark: this.marks.ops,
      resultPublication: this.resultPublications.ops,
      attendanceRegister: this.attendanceRegisters.ops,
      attendanceRecord: this.attendanceRecords.ops,
      feeItem: this.feeItems.ops,
      payment: this.payments.ops,
      feeReduction: this.feeReductions.ops,
      lessonRegister: this.lessonRegisters.ops,
      lessonAttendance: this.lessonAttendances.ops,
      transcriptIssue: this.transcriptIssues.ops,
      subjectPrerequisite: this.subjectPrerequisites.ops,
      studentHealth: this.studentHealth.ops,
      emergencyContact: this.emergencyContacts.ops,
      club: this.clubs.ops,
      clubMembership: this.clubMemberships.ops,
      disciplineRecord: this.disciplineRecords.ops,
      department: this.departments.ops,
      mobileMoneyAccount: this.mobileMoneyAccounts.ops,
      staffCertification: this.staffCertifications.ops,
      studentDocument: this.studentDocuments.ops,
      creditMovement: this.creditMovements.ops,
      platformInvoice: this.platformInvoices.ops,
      mobileMoneyRequest: this.mobileMoneyRequests.ops,
      siblingDiscount: this.siblingDiscounts.ops,
      invoice: this.invoices.ops,
      timetablePeriod: this.timetablePeriods.ops,
      timetableSlot: this.timetableSlots.ops,
      leavePolicy: this.leavePolicies.ops,
      leaveRequest: this.leaveRequests.ops,
      leaveCover: this.leaveCovers.ops,
      calendarEvent: this.calendarEvents.ops,
      staffAttendancePolicy: this.staffAttendancePolicies.ops,
      staffAttendanceRecord: this.staffAttendanceRecords.ops,
      syllabusTopic: this.syllabusTopics.ops,
      syllabusCoverage: this.syllabusCoverages.ops,
      budgetLine: this.budgetLines.ops,
      expense: this.expenses.ops,
      inventoryItem: this.inventoryItems.ops,
      stockMovement: this.stockMovements.ops,
      sale: this.sales.ops,
      saleLine: this.saleLines.ops,
      payrollSetting: this.payrollSettings.ops,
      salaryScale: this.salaryScales.ops,
      staffPay: this.staffPays.ops,
      payrollRun: this.payrollRuns.ops,
      payslip: this.payslips.ops,
      messageThread: this.messageThreads.ops,
      threadParticipant: this.threadParticipants.ops,
      message: this.messages.ops,
      notification: this.notifications.ops,
      notificationBroadcast: this.notificationBroadcasts.ops,
      notificationDelivery: this.notificationDeliveries.ops,
      assignment: this.assignments.ops,
      assignmentSubmission: this.assignmentSubmissions.ops,
      guardianLink: this.guardianLinks.ops,
    };
    const client: Row = {};
    for (const [key, ops] of Object.entries(models)) {
      const model = key[0].toUpperCase() + key.slice(1);
      client[key] = Object.fromEntries(
        Object.entries(ops).map(([op, fn]) => [
          op,
          (args?: Row) => (fn as (a?: Row) => Promise<unknown>)(scopeArgs(model, op, args, currentTenantId())),
        ]),
      );
    }
    client.$transaction = (fn: (tx: Row) => Promise<unknown>) => fn(client);
    return client;
  }
}

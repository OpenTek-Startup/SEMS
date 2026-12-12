import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenant, currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import type { Problem } from '../academic/academic-rules';
import { canStart, checkBody, checkSubject, FAMILY_CONTACT, kindOf, preview, studentsInCommon, type Kind, type Party } from './messaging-rules';

function fail(status: 400 | 403 | 404, problem: Problem): HttpException {
  if (status === 403) return new ForbiddenException(problem);
  if (status === 404) return new NotFoundException(problem);
  return new BadRequestException(problem);
}

const NOT_FOUND: Problem = { code: 'THREAD_NOT_FOUND', message: 'This conversation does not exist, or you are not in it.' };

interface UserRow {
  id: string;
  firstName: string;
  lastName: string;
  status: string;
  roles: { role: { archetype: string | null } }[];
}

interface ThreadRow {
  id: string;
  subject: string;
  studentId: string | null;
  studentName: string | null;
  startedById: string;
  lastMessageAt: Date;
  createdAt: Date;
}

interface ParticipantRow {
  id: string;
  threadId: string;
  userId: string;
  name: string;
  kind: string;
  lastReadAt: Date | null;
}

interface MessageRow {
  id: string;
  threadId: string;
  senderId: string;
  senderName: string;
  body: string;
  createdAt: Date;
}

const THREAD_SELECT = { id: true, subject: true, studentId: true, studentName: true, startedById: true, lastMessageAt: true, createdAt: true } as const;
const PARTICIPANT_SELECT = { id: true, threadId: true, userId: true, name: true, kind: true, lastReadAt: true } as const;
const MESSAGE_SELECT = { id: true, threadId: true, senderId: true, senderName: true, body: true, createdAt: true } as const;

export interface Contact {
  userId: string;
  name: string;
  kind: Kind;
  /** "Mathematics teacher of Junior Ngwa (Form 1 A)", "Bursar", "Parent of Junior Ngwa (Form 1 A)" */
  detail: string;
  /** the students a conversation with this person can be about */
  students: { id: string; name: string }[];
}

export interface ThreadSummary {
  id: string;
  subject: string;
  student: { id: string; name: string } | null;
  with: { userId: string; name: string; kind: string };
  last: { senderName: string; preview: string; at: string; mine: boolean } | null;
  unread: number;
}

export interface ThreadView {
  id: string;
  subject: string;
  student: { id: string; name: string } | null;
  with: { userId: string; name: string; kind: string };
  messages: { id: string; senderName: string; mine: boolean; body: string; at: string }[];
}

/** Everyone in the school who can take part in messaging, with what links them. */
interface World {
  users: Map<string, UserRow>;
  staffPosition: Map<string, string>;
  children: Map<string, Set<string>>;
  teaches: Map<string, Set<string>>;
  /** userId -> "Mathematics" per student taught */
  subjectsFor: Map<string, Map<string, Set<string>>>;
  students: Map<string, { name: string; section: string | null }>;
  /** userId -> studentId, for students' own logins */
  ownStudent: Map<string, string>;
}

const nameOf = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`;
const EMPTY = new Set<string>();

/**
 * Messaging (module "messaging", SRS FR-CM-01 and FR-CM-02).
 * One-to-one conversations. Who may start one is decided by
 * messaging-rules.canStart (the communication firewall); anyone in a
 * conversation may reply. A blocked attempt is written to the audit log.
 * Messages are never edited or deleted, and only the two people in a
 * conversation can read it.
 */
@Injectable()
export class MessagingService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  /** The people the signed-in user may start a conversation with. */
  async contacts(actor: AuthContext): Promise<Contact[]> {
    this.requireSchool();
    const world = await this.world();
    const me = await this.party(world, actor.userId, true);
    const tier = currentTenant()?.type ?? 'secondary';
    const out: Contact[] = [];
    for (const user of world.users.values()) {
      if (user.status !== 'active' || user.id === actor.userId) continue;
      const them = await this.party(world, user.id, false);
      if (canStart(me, them, tier)) continue;
      out.push(this.contactOf(world, me, them, user));
    }
    const order: Record<string, number> = { staff: 0, parent: 1, student: 2, other: 3 };
    return out.sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name));
  }

  async threads(actor: AuthContext): Promise<ThreadSummary[]> {
    this.requireSchool();
    const mine = (await this.db.threadParticipant.findMany({ where: { userId: actor.userId }, select: PARTICIPANT_SELECT })) as ParticipantRow[];
    if (mine.length === 0) return [];
    const ids = mine.map((p) => p.threadId);
    const [threads, everyone, messages] = await Promise.all([
      this.db.messageThread.findMany({ where: { id: { in: ids } }, select: THREAD_SELECT }) as Promise<ThreadRow[]>,
      this.db.threadParticipant.findMany({ where: { threadId: { in: ids } }, select: PARTICIPANT_SELECT }) as Promise<ParticipantRow[]>,
      this.db.message.findMany({ where: { threadId: { in: ids } }, select: MESSAGE_SELECT }) as Promise<MessageRow[]>,
    ]);
    const myRow = new Map(mine.map((p) => [p.threadId, p]));
    return threads
      .map((t): ThreadSummary => {
        const other = everyone.find((p) => p.threadId === t.id && p.userId !== actor.userId);
        const list = messages.filter((m) => m.threadId === t.id).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        const last = list[list.length - 1];
        const readAt = myRow.get(t.id)?.lastReadAt?.getTime() ?? 0;
        return {
          id: t.id,
          subject: t.subject,
          student: t.studentId ? { id: t.studentId, name: t.studentName ?? '' } : null,
          with: other ? { userId: other.userId, name: other.name, kind: other.kind } : { userId: '', name: '—', kind: 'other' },
          last: last ? { senderName: last.senderName, preview: preview(last.body), at: last.createdAt.toISOString(), mine: last.senderId === actor.userId } : null,
          unread: list.filter((m) => m.senderId !== actor.userId && m.createdAt.getTime() > readAt).length,
        };
      })
      .sort((a, b) => (b.last?.at ?? '').localeCompare(a.last?.at ?? ''));
  }

  /** How many conversations have messages the user has not read (for the menu badge). */
  async unread(actor: AuthContext): Promise<{ threads: number; messages: number }> {
    const list = await this.threads(actor);
    return { threads: list.filter((t) => t.unread > 0).length, messages: list.reduce((s, t) => s + t.unread, 0) };
  }

  /** A conversation with all its messages; opening it marks it read. */
  async thread(actor: AuthContext, id: string): Promise<ThreadView> {
    this.requireSchool();
    const { thread, me, other } = await this.membership(actor, id);
    const messages = ((await this.db.message.findMany({ where: { threadId: id }, select: MESSAGE_SELECT })) as MessageRow[]).sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );
    await this.db.threadParticipant.update({ where: { id: me.id }, data: { lastReadAt: new Date() } });
    return {
      id: thread.id,
      subject: thread.subject,
      student: thread.studentId ? { id: thread.studentId, name: thread.studentName ?? '' } : null,
      with: { userId: other?.userId ?? '', name: other?.name ?? '—', kind: other?.kind ?? 'other' },
      messages: messages.map((m) => ({ id: m.id, senderName: m.senderName, mine: m.senderId === actor.userId, body: m.body, at: m.createdAt.toISOString() })),
    };
  }

  /** Starts a conversation, if the communication firewall allows it. */
  async start(actor: AuthContext, input: { recipientUserId: string; subject: string; body: string; studentId?: string }, ip: string | null): Promise<ThreadView> {
    const tenantId = this.requireSchool();
    const subject = checkSubject(input.subject);
    if (!subject.ok) throw fail(400, subject.problem);
    const body = checkBody(input.body);
    if (!body.ok) throw fail(400, body.problem);
    const world = await this.world();
    const to = world.users.get(input.recipientUserId);
    if (!to || to.status !== 'active') throw fail(404, { code: 'RECIPIENT_NOT_FOUND', message: 'This person does not exist in your school.' });
    const me = await this.party(world, actor.userId, true);
    const them = await this.party(world, to.id, false);
    const problem = canStart(me, them, currentTenant()?.type ?? 'secondary');
    if (problem) {
      await this.audit.record({
        action: 'messaging.firewall.blocked',
        tenantId,
        actorUserId: actor.userId,
        entity: 'user',
        entityId: to.id,
        detail: { from: kindOf(me), to: kindOf(them), toAdmin: them.isAdmin, reason: problem.code },
        ipAddress: ip,
      });
      throw fail(403, problem);
    }
    let student: { id: string; name: string } | null = null;
    if (input.studentId) {
      if (!studentsInCommon(me, them).includes(input.studentId)) {
        throw fail(400, { code: 'STUDENT_NOT_SHARED', message: 'Choose a student that links you to this person.' });
      }
      student = { id: input.studentId, name: world.students.get(input.studentId)?.name ?? '' };
    }
    const self = world.users.get(actor.userId)!;
    const now = new Date();
    const thread = (await this.db.messageThread.create({
      data: { tenantId, subject: subject.subject, studentId: student?.id ?? null, studentName: student?.name ?? null, startedById: actor.userId, lastMessageAt: now },
      select: THREAD_SELECT,
    })) as ThreadRow;
    await this.db.threadParticipant.create({ data: { tenantId, threadId: thread.id, userId: actor.userId, name: nameOf(self), kind: kindOf(me), lastReadAt: now } });
    await this.db.threadParticipant.create({ data: { tenantId, threadId: thread.id, userId: to.id, name: nameOf(to), kind: kindOf(them), lastReadAt: null } });
    await this.db.message.create({ data: { tenantId, threadId: thread.id, senderId: actor.userId, senderName: nameOf(self), body: body.body, createdAt: now } });
    await this.audit.record({
      action: 'messaging.thread.started',
      tenantId,
      actorUserId: actor.userId,
      entity: 'message_thread',
      entityId: thread.id,
      detail: { with: to.id, from: kindOf(me), to: kindOf(them), student: student?.id ?? null },
      ipAddress: ip,
    });
    return this.thread(actor, thread.id);
  }

  /** Replies in a conversation the user is in. */
  async send(actor: AuthContext, id: string, text: string): Promise<ThreadView> {
    const tenantId = this.requireSchool();
    const body = checkBody(text);
    if (!body.ok) throw fail(400, body.problem);
    const { me } = await this.membership(actor, id);
    const now = new Date();
    await this.db.message.create({ data: { tenantId, threadId: id, senderId: actor.userId, senderName: me.name, body: body.body, createdAt: now } });
    await this.db.messageThread.update({ where: { id }, data: { lastMessageAt: now } });
    return this.thread(actor, id);
  }

  // ------------------------------------------------------------ helpers

  private async membership(actor: AuthContext, id: string) {
    const thread = (await this.db.messageThread.findFirst({ where: { id }, select: THREAD_SELECT })) as ThreadRow | null;
    if (!thread) throw fail(404, NOT_FOUND);
    const people = (await this.db.threadParticipant.findMany({ where: { threadId: id }, select: PARTICIPANT_SELECT })) as ParticipantRow[];
    const me = people.find((p) => p.userId === actor.userId);
    if (!me) throw fail(404, NOT_FOUND);
    return { thread, me, other: people.find((p) => p.userId !== actor.userId) };
  }

  private async party(world: World, userId: string, self: boolean): Promise<Party> {
    const user = world.users.get(userId);
    const archetypes = new Set((user?.roles ?? []).map((r) => r.role.archetype));
    const isAdmin = archetypes.has('admin');
    return {
      userId,
      isAdmin,
      isStaff: world.staffPosition.has(userId) || isAdmin || archetypes.has('staff'),
      isStudent: archetypes.has('student'),
      ownStudent: world.ownStudent.get(userId) ?? null,
      children: world.children.get(userId) ?? EMPTY,
      teaches: world.teaches.get(userId) ?? EMPTY,
      familyContact: self ? (await this.auth.permissionsOf(userId)).has(FAMILY_CONTACT) : false,
    };
  }

  private contactOf(world: World, me: Party, them: Party, user: UserRow): Contact {
    const kind = kindOf(them);
    const studentRef = (id: string) => ({ id, name: world.students.get(id)?.name ?? '' });
    const label = (id: string) => {
      const s = world.students.get(id);
      return s ? `${s.name}${s.section ? ` (${s.section})` : ''}` : '';
    };
    const shared = studentsInCommon(me, them);
    let detail: string;
    if (kind === 'staff' && kindOf(me) !== 'staff') {
      const subjects = world.subjectsFor.get(them.userId) ?? new Map<string, Set<string>>();
      detail = shared.map((id) => `${[...(subjects.get(id) ?? [])].sort().join(', ')} teacher of ${label(id)}`).join('; ');
    } else if (kind === 'staff') {
      detail = world.staffPosition.get(them.userId) ?? (them.isAdmin ? 'Administration' : 'Staff');
    } else if (kind === 'student') {
      detail = `Student${them.ownStudent && world.students.get(them.ownStudent)?.section ? `, ${world.students.get(them.ownStudent)!.section}` : ''}`;
    } else {
      const theirs = shared.length > 0 ? shared : [...them.children];
      detail = `Parent of ${theirs.map(label).join(', ')}`;
    }
    return { userId: user.id, name: nameOf(user), kind, detail, students: shared.map(studentRef) };
  }

  private async world(): Promise<World> {
    const [users, staff, links, year] = await Promise.all([
      this.db.user.findMany({ select: { id: true, firstName: true, lastName: true, status: true, roles: { select: { role: { select: { archetype: true } } } } } }) as Promise<UserRow[]>,
      this.db.staffMember.findMany({ where: { status: 'active' }, select: { id: true, userId: true, position: true } }) as Promise<{ id: string; userId: string | null; position: string }[]>,
      this.db.guardianLink.findMany({ select: { userId: true, studentId: true } }) as Promise<{ userId: string; studentId: string }[]>,
      this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true } }) as Promise<{ id: string } | null>,
    ]);
    const staffPosition = new Map<string, string>();
    const userOfStaff = new Map<string, string>();
    for (const s of staff) {
      if (!s.userId) continue;
      staffPosition.set(s.userId, s.position);
      userOfStaff.set(s.id, s.userId);
    }
    const children = new Map<string, Set<string>>();
    for (const l of links) {
      if (!children.has(l.userId)) children.set(l.userId, new Set());
      children.get(l.userId)!.add(l.studentId);
    }
    const teaches = new Map<string, Set<string>>();
    const subjectsFor = new Map<string, Map<string, Set<string>>>();
    const sectionOf = new Map<string, string>();
    if (year) {
      const [assignments, enrollments, subjects] = await Promise.all([
        this.db.teacherAssignment.findMany({ where: { academicYearId: year.id }, select: { sectionId: true, subjectId: true, staffMemberId: true } }) as Promise<
          { sectionId: string; subjectId: string; staffMemberId: string }[]
        >,
        this.db.enrollment.findMany({ where: { academicYearId: year.id, status: 'active' }, select: { studentId: true, sectionId: true } }) as Promise<{ studentId: string; sectionId: string }[]>,
        this.db.subject.findMany({ select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
      ]);
      const subjectName = new Map(subjects.map((s) => [s.id, s.name]));
      const bySection = new Map<string, string[]>();
      for (const e of enrollments) {
        sectionOf.set(e.studentId, e.sectionId);
        bySection.set(e.sectionId, [...(bySection.get(e.sectionId) ?? []), e.studentId]);
      }
      for (const a of assignments) {
        const userId = userOfStaff.get(a.staffMemberId);
        if (!userId) continue;
        if (!teaches.has(userId)) teaches.set(userId, new Set());
        if (!subjectsFor.has(userId)) subjectsFor.set(userId, new Map());
        for (const studentId of bySection.get(a.sectionId) ?? []) {
          teaches.get(userId)!.add(studentId);
          const m = subjectsFor.get(userId)!;
          if (!m.has(studentId)) m.set(studentId, new Set());
          m.get(studentId)!.add(subjectName.get(a.subjectId) ?? 'Subject');
        }
      }
    }
    const logins = (await this.db.student.findMany({ where: { userId: { not: null } }, select: { id: true, userId: true } })) as { id: string; userId: string }[];
    const ownStudent = new Map(logins.map((l) => [l.userId, l.id]));
    const wanted = new Set<string>([...links.map((l) => l.studentId), ...logins.map((l) => l.id)]);
    const students = new Map<string, { name: string; section: string | null }>();
    if (wanted.size > 0) {
      const rows = (await this.db.student.findMany({ where: { id: { in: [...wanted] } }, select: { id: true, firstName: true, lastName: true } })) as { id: string; firstName: string; lastName: string }[];
      const sectionIds = [...new Set(rows.map((r) => sectionOf.get(r.id)).filter((x): x is string => Boolean(x)))];
      const sections = sectionIds.length
        ? ((await this.db.section.findMany({ where: { id: { in: sectionIds } }, select: { id: true, name: true, classId: true } })) as { id: string; name: string; classId: string }[])
        : [];
      const classes = sections.length
        ? ((await this.db.schoolClass.findMany({ where: { id: { in: [...new Set(sections.map((s) => s.classId))] } }, select: { id: true, name: true } })) as { id: string; name: string }[])
        : [];
      const sectionLabel = new Map(sections.map((s) => [s.id, `${classes.find((c) => c.id === s.classId)?.name ?? ''} ${s.name}`.trim()]));
      for (const r of rows) {
        const sec = sectionOf.get(r.id);
        students.set(r.id, { name: nameOf(r), section: sec ? (sectionLabel.get(sec) ?? null) : null });
      }
    }
    return { users: new Map(users.map((u) => [u.id, u])), staffPosition, children, teaches, subjectsFor, students, ownStudent };
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}

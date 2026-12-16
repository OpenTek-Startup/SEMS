import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { ModuleRegistryService } from '../../core/modules/module-registry.service';
import { currentTenant, currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, type Problem } from '../academic/academic-rules';
import { FinanceService } from '../finance/finance.service';
import { affordable, CREDIT_COST, LOW_CREDIT, NO_CREDIT, usage } from './credit-rules';
import { NotificationChannels } from './notification-channels';
import {
  absenceText,
  CATEGORY_NAMES,
  channelsFor,
  checkNotice,
  dispatch,
  feeText,
  isHighPriority,
  longDay,
  maskAddress,
  normaliseEmail,
  normalisePhone,
  outgoing,
  type Attempt,
  type Audience,
  type Category,
  type Channel,
  type Contact,
} from './notifications-rules';

export const NOTIFY_BROADCAST = 'notifications.broadcast.send';
export const NOTIFY_ALERTS = 'notifications.alerts.send';
export const NOTIFY_LOG = 'notifications.log.view';

/** Emergency notices a school may send per day: each one costs WhatsApp or SMS credit for every recipient. */
export const EMERGENCY_PER_DAY = 5;

function fail(status: 400 | 404 | 409, problem: Problem): HttpException {
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

/** One person (or a guardian known only by phone) to notify. */
interface Recipient {
  userId: string | null;
  name: string;
  contact: Contact;
  studentId: string | null;
  /** the same key is never sent twice (absence alerts, fee reminders) */
  dedupeKey: string | null;
  title: string;
  body: string;
}

interface UserRow {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  status: string;
  roles: { role: { archetype: string | null } }[];
}

interface StudentRow {
  id: string;
  firstName: string;
  lastName: string;
  guardianName: string | null;
  guardianPhone: string | null;
}

interface BroadcastRow {
  id: string;
  category: string;
  audience: string;
  title: string;
  body: string;
  createdByName: string;
  recipients: number;
  sent: number;
  failed: number;
  createdAt: Date;
}

const BROADCAST_SELECT = { id: true, category: true, audience: true, title: true, body: true, createdByName: true, recipients: true, sent: true, failed: true, createdAt: true } as const;

export interface BroadcastView {
  id: string;
  category: string;
  categoryName: string;
  audience: string;
  title: string;
  body: string;
  sentBy: string;
  at: string;
  recipients: number;
  sent: number;
  failed: number;
  inAppOnly: number;
}

export interface DeliveryView {
  recipient: string;
  student: string | null;
  status: string;
  channel: string | null;
  address: string | null;
  attempts: Attempt[];
}

export interface NotificationView {
  id: string;
  category: string;
  categoryName: string;
  title: string;
  body: string;
  at: string;
  read: boolean;
}

const nameOf = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;

/**
 * Notifications (module "notifications", SRS FR-CM-03).
 * Everyone has a bell of their own notifications. Senders
 * (notifications.broadcast.send) post notices to everyone, staff or
 * parents; emergency notices also go out by WhatsApp, SMS or email.
 * notifications.alerts.send sends absence alerts (from the attendance
 * registers of a day) and fee reminders (overdue fees) to guardians, each
 * at most once. Every send is kept with, for each recipient, the channels
 * tried and what happened (notifications.log.view).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly channels: NotificationChannels,
    private readonly modules: ModuleRegistryService,
    private readonly finance: FinanceService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // ---------------------------------------------------------------- bell

  async mine(actor: AuthContext): Promise<{ unread: number; items: NotificationView[] }> {
    this.requireSchool();
    const rows = (await this.db.notification.findMany({
      where: { userId: actor.userId },
      select: { id: true, category: true, title: true, body: true, readAt: true, createdAt: true },
    })) as { id: string; category: string; title: string; body: string; readAt: Date | null; createdAt: Date }[];
    rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return {
      unread: rows.filter((r) => !r.readAt).length,
      items: rows.slice(0, 50).map((r) => ({
        id: r.id,
        category: r.category,
        categoryName: CATEGORY_NAMES[r.category as Category] ?? r.category,
        title: r.title,
        body: r.body,
        at: r.createdAt.toISOString(),
        read: Boolean(r.readAt),
      })),
    };
  }

  async markRead(actor: AuthContext, id: string | null) {
    this.requireSchool();
    if (id) {
      const row = await this.db.notification.findFirst({ where: { id, userId: actor.userId }, select: { id: true } });
      if (!row) throw fail(404, { code: 'NOTIFICATION_NOT_FOUND', message: 'This notification does not exist.' });
    }
    await this.db.notification.updateMany({ where: { userId: actor.userId, readAt: null, ...(id ? { id } : {}) }, data: { readAt: new Date() } });
    return this.mine(actor);
  }

  // ---------------------------------------------------------------- send

  /** The school's message credits and their latest movements (FR-PL-04). */
  /**
   * A notice in the bell of the given people only (e.g. "your Mobile Money
   * payment was received"). In-app only: nothing is sent outside and no
   * message credit is used. Never throws: a notice is not worth failing the
   * work that caused it.
   */
  async notifyPeople(tenantId: string, userIds: string[], notice: { category: string; title: string; body: string }) {
    for (const userId of [...new Set(userIds)]) {
      try {
        await this.db.notification.create({ data: { tenantId, userId, broadcastId: null, category: notice.category, title: notice.title.slice(0, 200), body: notice.body.slice(0, 1000) } });
      } catch (err) {
        this.logger.warn(`Notice to ${userId} not saved: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  async credits() {
    const tenantId = this.requireSchool();
    const [tenant, movements] = await Promise.all([
      this.db.tenant.findUnique({ where: { id: tenantId }, select: { messageCredits: true } }) as Promise<{ messageCredits: number } | null>,
      this.db.creditMovement.findMany({
        select: { id: true, kind: true, amount: true, balanceAfter: true, reference: true, note: true, byName: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }) as Promise<{ id: string; kind: string; amount: number; balanceAfter: number; reference: string | null; note: string | null; byName: string; createdAt: Date }[]>,
    ]);
    const balance = tenant?.messageCredits ?? 0;
    return {
      balance,
      low: balance < LOW_CREDIT,
      costs: CREDIT_COST,
      movements: [...movements]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 30)
        .map((m) => ({ ...m, createdAt: new Date(m.createdAt).toISOString() })),
    };
  }

  /** The outside channels set up on this server. */
  status() {
    const configured = this.channels.configured();
    return { channels: (['whatsapp', 'sms', 'email'] as const).map((c) => ({ channel: c, configured: configured.has(c) })) };
  }

  /** A notice to everyone, the staff or the parents. */
  async broadcast(actor: AuthContext, input: { category: 'emergency' | 'general'; audience: string; title: string; body: string }, ip: string | null) {
    this.requireSchool();
    const notice = checkNotice(input);
    if (!notice.ok) throw fail(400, notice.problem);
    const audience = input.audience as Audience;
    if (input.category === 'emergency') {
      const since = new Date();
      since.setUTCHours(0, 0, 0, 0);
      const today = await this.db.notificationBroadcast.count({ where: { category: 'emergency', createdAt: { gte: since } } });
      if (today >= EMERGENCY_PER_DAY) {
        throw fail(409, { code: 'DAILY_LIMIT', message: `${EMERGENCY_PER_DAY} emergency notices were already sent today. Send an announcement in the app instead, or wait until tomorrow.` });
      }
    }
    const people = await this.people();
    const chosen = people.filter((p) => (audience === 'everyone' ? true : audience === 'staff' ? p.kind === 'staff' : p.kind === 'parent'));
    if (chosen.length === 0) throw fail(409, { code: 'NO_RECIPIENTS', message: 'Nobody is in this audience yet.' });
    const recipients: Recipient[] = chosen.map((p) => ({ userId: p.id, name: p.name, contact: p.contact, studentId: null, dedupeKey: null, title: notice.title, body: notice.body }));
    return this.send(actor, { category: input.category, audience, title: notice.title, body: notice.body }, recipients, ip);
  }

  /** Absence alerts to the guardians of every student marked absent on a day. */
  async absenceAlerts(actor: AuthContext, day: string, ip: string | null) {
    const tenantId = this.requireSchool();
    if (!(await this.modules.isActive(tenantId, 'attendance'))) throw fail(409, { code: 'ATTENDANCE_INACTIVE', message: 'Absence alerts need the Attendance module.' });
    const date = parseDay(day);
    if (!date) throw fail(400, { code: 'DAY_INVALID', message: 'Choose a valid day.' });
    const registers = (await this.db.attendanceRegister.findMany({ where: { day: date }, select: { id: true, sectionId: true } })) as { id: string; sectionId: string }[];
    const records = registers.length
      ? ((await this.db.attendanceRecord.findMany({ where: { registerId: { in: registers.map((r) => r.id) }, status: 'absent' }, select: { registerId: true, studentId: true } })) as {
          registerId: string;
          studentId: string;
        }[])
      : [];
    if (records.length === 0) throw fail(409, { code: 'NO_ABSENCES', message: `No student was marked absent on ${longDay(day)}.` });
    const sectionOf = new Map(registers.map((r) => [r.id, r.sectionId]));
    const labels = await this.sectionLabels([...new Set(registers.map((r) => r.sectionId))]);
    const school = currentTenant()?.name ?? 'School';
    const recipients = await this.guardiansOf(
      [...new Set(records.map((r) => r.studentId))],
      (student) => {
        const rec = records.find((r) => r.studentId === student.id)!;
        return absenceText(school, nameOf(student), day, labels.get(sectionOf.get(rec.registerId) ?? '') ?? null);
      },
      (studentId) => `absence:${studentId}:${day}`,
    );
    const result = await this.send(actor, { category: 'absence', audience: `Absences of ${day}`, title: `Absence alerts, ${longDay(day)}`, body: `${records.length} absence(s) recorded.` }, recipients, ip);
    return { ...result, unreachable: await this.unreachable(records.map((r) => r.studentId), recipients) };
  }

  /** Fee reminders to the guardians of every student with fees past their due date (once a day at most). */
  async feeReminders(actor: AuthContext, ip: string | null) {
    const tenantId = this.requireSchool();
    if (!(await this.modules.isActive(tenantId, 'finance'))) throw fail(409, { code: 'FINANCE_INACTIVE', message: 'Fee reminders need the Fees & payments module.' });
    const { students } = await this.finance.balances({});
    const late = students.filter((s) => s.overdue > 0);
    if (late.length === 0) throw fail(409, { code: 'NOTHING_OVERDUE', message: 'No student has fees past their due date.' });
    const today = formatDay(new Date());
    const school = currentTenant()?.name ?? 'School';
    const byId = new Map(late.map((s) => [s.student.id, s]));
    const recipients = await this.guardiansOf(
      late.map((s) => s.student.id),
      (student) => feeText(school, nameOf(student), byId.get(student.id)!.overdue, byId.get(student.id)!.balance),
      (studentId) => `fee:${studentId}:${today}`,
    );
    const result = await this.send(actor, { category: 'fee_reminder', audience: `Overdue fees on ${today}`, title: 'Fee reminders', body: `${late.length} student(s) with overdue fees.` }, recipients, ip);
    return { ...result, unreachable: await this.unreachable(late.map((s) => s.student.id), recipients) };
  }

  async broadcasts(): Promise<BroadcastView[]> {
    this.requireSchool();
    const rows = (await this.db.notificationBroadcast.findMany({ select: BROADCAST_SELECT })) as BroadcastRow[];
    return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 100).map(broadcastView);
  }

  async broadcastDetail(id: string): Promise<{ broadcast: BroadcastView; deliveries: DeliveryView[] }> {
    this.requireSchool();
    const row = (await this.db.notificationBroadcast.findFirst({ where: { id }, select: BROADCAST_SELECT })) as BroadcastRow | null;
    if (!row) throw fail(404, { code: 'BROADCAST_NOT_FOUND', message: 'This send does not exist in your school.' });
    const deliveries = (await this.db.notificationDelivery.findMany({
      where: { broadcastId: id },
      select: { recipientName: true, studentId: true, status: true, channel: true, address: true, attempts: true },
    })) as { recipientName: string; studentId: string | null; status: string; channel: string | null; address: string | null; attempts: unknown }[];
    const ids = [...new Set(deliveries.map((d) => d.studentId).filter((x): x is string => Boolean(x)))];
    const students = ids.length ? ((await this.db.student.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } })) as StudentRow[]) : [];
    const names = new Map(students.map((s) => [s.id, nameOf(s)]));
    return {
      broadcast: broadcastView(row),
      deliveries: deliveries
        .map((d) => ({
          recipient: d.recipientName,
          student: d.studentId ? (names.get(d.studentId) ?? null) : null,
          status: d.status,
          channel: d.channel,
          address: d.address,
          attempts: Array.isArray(d.attempts) ? (d.attempts as Attempt[]) : [],
        }))
        .sort((a, b) => a.recipient.localeCompare(b.recipient)),
    };
  }

  // ------------------------------------------------------------ helpers

  /** Sends to every recipient: in the app, then outside it for high-priority notices; keeps what happened. */
  private async send(actor: AuthContext, what: { category: Category; audience: string; title: string; body: string }, recipients: Recipient[], ip: string | null) {
    const tenantId = this.requireSchool();
    // An alert already sent (same student, day and person) is not sent again.
    const keys = recipients.map((r) => r.dedupeKey).filter((k): k is string => Boolean(k));
    const done = keys.length
      ? new Set(((await this.db.notificationDelivery.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } })) as { dedupeKey: string }[]).map((d) => d.dedupeKey))
      : new Set<string>();
    const todo = recipients.filter((r) => !r.dedupeKey || !done.has(r.dedupeKey));
    const skipped = recipients.length - todo.length;
    if (todo.length === 0) throw fail(409, { code: 'ALREADY_SENT', message: 'These alerts were already sent.' });

    const me = (await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } })) as { firstName: string; lastName: string } | null;
    const broadcast = (await this.db.notificationBroadcast.create({
      data: { tenantId, category: what.category, audience: what.audience, title: what.title, body: what.body, createdById: actor.userId, createdByName: me ? nameOf(me) : 'Unknown', recipients: todo.length, sent: 0, failed: 0 },
      select: BROADCAST_SELECT,
    })) as BroadcastRow;
    const configured = this.channels.configured();
    const outside = isHighPriority(what.category);
    // WhatsApp and SMS spend the school's credits (FR-PL-04); without credit they are skipped for the next channel.
    let balance = ((await this.db.tenant.findUnique({ where: { id: tenantId }, select: { messageCredits: true } })) as { messageCredits: number } | null)?.messageCredits ?? 0;
    const delivered: (Channel | null)[] = [];
    let sent = 0;
    let failed = 0;
    for (const r of todo) {
      if (r.userId) {
        await this.db.notification.create({ data: { tenantId, userId: r.userId, broadcastId: broadcast.id, category: what.category, title: r.title, body: r.body } });
      }
      const tryList: Channel[] = outside ? channelsFor(r.contact, configured) : [];
      let used: Channel | null = null;
      const outcome = await dispatch(tryList, async (channel) => {
        used = channel;
        if (!affordable(channel, balance)) throw new Error(NO_CREDIT);
        const to = channel === 'email' ? r.contact.email! : r.contact.phone!;
        await this.channels.send(channel, to, r.title, outgoing(r.title, r.body));
        balance -= CREDIT_COST[channel];
      });
      delivered.push(outcome.channel);
      if (outcome.status === 'sent') sent += 1;
      if (outcome.status === 'failed') failed += 1;
      const channel = outcome.channel ?? used;
      const address = channel ? (channel === 'email' ? r.contact.email : r.contact.phone) : null;
      await this.db.notificationDelivery.create({
        data: {
          tenantId,
          broadcastId: broadcast.id,
          userId: r.userId,
          recipientName: r.name,
          studentId: r.studentId,
          dedupeKey: r.dedupeKey,
          status: outcome.status,
          channel: outcome.channel,
          address: channel && address ? maskAddress(channel, address) : null,
          attempts: outcome.attempts as unknown as Prisma.InputJsonValue,
        },
      });
    }
    await this.db.notificationBroadcast.update({ where: { id: broadcast.id }, data: { sent, failed } });
    const spent = usage(delivered);
    let creditsLeft = balance;
    if (spent.total > 0) {
      const after = (await this.db.tenant.update({ where: { id: tenantId }, data: { messageCredits: { decrement: spent.total } }, select: { messageCredits: true } })) as { messageCredits: number };
      creditsLeft = after.messageCredits;
      await this.db.creditMovement.create({
        data: {
          tenantId,
          kind: 'usage',
          amount: -spent.total,
          balanceAfter: creditsLeft,
          note: `${what.title}: ${spent.whatsapp} WhatsApp, ${spent.sms} SMS`,
          broadcastId: broadcast.id,
          byName: me ? nameOf(me) : 'Unknown',
        },
      });
    }
    await this.audit.record({
      action: 'notifications.sent',
      tenantId,
      actorUserId: actor.userId,
      entity: 'notification_broadcast',
      entityId: broadcast.id,
      detail: { category: what.category, audience: what.audience, recipients: todo.length, sent, failed, skipped },
      ipAddress: ip,
    });
    return { ...broadcastView({ ...broadcast, sent, failed }), skipped, credits: { used: spent.total, left: creditsLeft, low: creditsLeft < LOW_CREDIT } };
  }

  /** The school's users with what kind they are and how to reach them. */
  private async people(): Promise<{ id: string; name: string; kind: 'staff' | 'parent'; contact: Contact }[]> {
    const [users, staff, links] = await Promise.all([
      this.db.user.findMany({ select: { id: true, firstName: true, lastName: true, email: true, status: true, roles: { select: { role: { select: { archetype: true } } } } } }) as Promise<UserRow[]>,
      this.db.staffMember.findMany({ where: { status: 'active' }, select: { userId: true, phone: true } }) as Promise<{ userId: string | null; phone: string | null }[]>,
      this.db.guardianLink.findMany({ select: { userId: true, studentId: true } }) as Promise<{ userId: string; studentId: string }[]>,
    ]);
    const phoneOfStaff = new Map(staff.filter((s) => s.userId).map((s) => [s.userId!, s.phone]));
    const childPhones = await this.guardianPhones(links);
    return users
      .filter((u) => u.status === 'active')
      .map((u) => {
        const archetypes = new Set(u.roles.map((r) => r.role.archetype));
        const isStaff = phoneOfStaff.has(u.id) || archetypes.has('admin') || archetypes.has('staff');
        const isParent = !isStaff && links.some((l) => l.userId === u.id);
        const phone = isStaff ? normalisePhone(phoneOfStaff.get(u.id)) : (childPhones.get(u.id) ?? null);
        return { id: u.id, name: nameOf(u), kind: isStaff ? ('staff' as const) : isParent ? ('parent' as const) : null, contact: { phone, email: normaliseEmail(u.email) } };
      })
      .filter((p): p is { id: string; name: string; kind: 'staff' | 'parent'; contact: Contact } => p.kind !== null);
  }

  /** A guardian account's phone: the guardian phone on their child's record. */
  private async guardianPhones(links: { userId: string; studentId: string }[]): Promise<Map<string, string>> {
    if (links.length === 0) return new Map();
    const students = (await this.db.student.findMany({ where: { id: { in: [...new Set(links.map((l) => l.studentId))] } }, select: { id: true, guardianPhone: true } })) as {
      id: string;
      guardianPhone: string | null;
    }[];
    const phoneOf = new Map(students.map((s) => [s.id, normalisePhone(s.guardianPhone)]));
    const out = new Map<string, string>();
    for (const l of links) {
      const p = phoneOf.get(l.studentId);
      if (p && !out.has(l.userId)) out.set(l.userId, p);
    }
    return out;
  }

  /**
   * The people to tell about each student: every linked guardian account,
   * or, when there is none, the guardian phone on the student's record.
   */
  private async guardiansOf(studentIds: string[], text: (s: StudentRow) => { title: string; body: string }, key: (studentId: string) => string): Promise<Recipient[]> {
    const [students, links, users] = await Promise.all([
      this.db.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, firstName: true, lastName: true, guardianName: true, guardianPhone: true } }) as Promise<StudentRow[]>,
      this.db.guardianLink.findMany({ where: { studentId: { in: studentIds } }, select: { userId: true, studentId: true } }) as Promise<{ userId: string; studentId: string }[]>,
      this.db.user.findMany({ select: { id: true, firstName: true, lastName: true, email: true, status: true, roles: { select: { role: { select: { archetype: true } } } } } }) as Promise<UserRow[]>,
    ]);
    const userById = new Map(users.map((u) => [u.id, u]));
    const out: Recipient[] = [];
    for (const s of students) {
      const words = text(s);
      const phone = normalisePhone(s.guardianPhone);
      const accounts = links.filter((l) => l.studentId === s.id).map((l) => userById.get(l.userId)).filter((u): u is UserRow => Boolean(u && u.status === 'active'));
      if (accounts.length > 0) {
        for (const u of accounts) {
          out.push({ userId: u.id, name: nameOf(u), contact: { phone, email: normaliseEmail(u.email) }, studentId: s.id, dedupeKey: `${key(s.id)}:${u.id}`, ...words });
        }
      } else if (phone) {
        out.push({ userId: null, name: s.guardianName?.trim() || `Guardian of ${nameOf(s)}`, contact: { phone, email: null }, studentId: s.id, dedupeKey: `${key(s.id)}:${phone}`, ...words });
      }
    }
    return out;
  }

  /** Students with neither a guardian account nor a guardian phone: nobody could be told. */
  private async unreachable(studentIds: string[], recipients: Recipient[]): Promise<string[]> {
    const reached = new Set(recipients.map((r) => r.studentId));
    const missing = [...new Set(studentIds)].filter((id) => !reached.has(id));
    if (missing.length === 0) return [];
    const rows = (await this.db.student.findMany({ where: { id: { in: missing } }, select: { id: true, firstName: true, lastName: true } })) as StudentRow[];
    return rows.map(nameOf).sort();
  }

  private async sectionLabels(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const sections = (await this.db.section.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, classId: true } })) as { id: string; name: string; classId: string }[];
    const classes = (await this.db.schoolClass.findMany({ where: { id: { in: [...new Set(sections.map((s) => s.classId))] } }, select: { id: true, name: true } })) as { id: string; name: string }[];
    return new Map(sections.map((s) => [s.id, `${classes.find((c) => c.id === s.classId)?.name ?? ''} ${s.name}`.trim()]));
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}

function broadcastView(r: BroadcastRow): BroadcastView {
  return {
    id: r.id,
    category: r.category,
    categoryName: CATEGORY_NAMES[r.category as Category] ?? r.category,
    audience: r.audience,
    title: r.title,
    body: r.body,
    sentBy: r.createdByName,
    at: r.createdAt.toISOString(),
    recipients: r.recipients,
    sent: r.sent,
    failed: r.failed,
    inAppOnly: r.recipients - r.sent - r.failed,
  };
}

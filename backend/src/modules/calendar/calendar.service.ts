import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, today as todayOf, type Problem } from '../academic/academic-rules';
import type { EventDto } from './dto/calendar.dto';
import {
  byStart,
  CATEGORY_NAMES,
  checkEvent,
  checkRange,
  overlapsRange,
  visibleAudiences,
  type Audience,
  type CleanEvent,
  type EventCategory,
} from './calendar-rules';

export const CALENDAR_MANAGE = 'calendar.event.manage';
/** The permission parents hold; a user with nothing else is a parent. */
const PARENT_ONLY = 'student.portal.view';

function fail(status: 400 | 404, problem: Problem): HttpException {
  return status === 404 ? new NotFoundException(problem) : new BadRequestException(problem);
}

export interface CalendarItem {
  id: string;
  /** event: added by the school; term: from the academic structure (read-only) */
  source: 'event' | 'term';
  title: string;
  category: EventCategory | 'term';
  categoryName: string;
  audience: Audience;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  description: string | null;
  createdBy: string | null;
}

const EVENT_SELECT = {
  id: true,
  title: true,
  category: true,
  audience: true,
  startDate: true,
  endDate: true,
  startTime: true,
  endTime: true,
  location: true,
  description: true,
  createdByName: true,
} as const;

interface EventRow {
  id: string;
  title: string;
  category: string;
  audience: string;
  startDate: Date;
  endDate: Date;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  description: string | null;
  createdByName: string | null;
}

const toItem = (r: EventRow): CalendarItem => ({
  id: r.id,
  source: 'event',
  title: r.title,
  category: r.category as EventCategory,
  categoryName: CATEGORY_NAMES[r.category as EventCategory] ?? r.category,
  audience: r.audience as Audience,
  startDate: formatDay(r.startDate),
  endDate: formatDay(r.endDate),
  startTime: r.startTime,
  endTime: r.endTime,
  location: r.location,
  description: r.description,
  createdBy: r.createdByName,
});

/**
 * The school's master calendar (module "calendar", SRS FR-CM-04).
 * Everyone in the school reads it; a parent sees the events for everyone and
 * for parents. Whoever holds calendar.event.manage adds, edits and removes
 * events. Term dates come from the academic structure and are shown too.
 */
@Injectable()
export class CalendarService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  async range(actor: AuthContext, from?: string, to?: string) {
    this.requireSchool();
    const start = from ?? formatDay(todayOf());
    const end = to ?? addDays(start, 30);
    const problem = checkRange(start, end);
    if (problem) throw fail(400, problem);
    const perms = await this.auth.permissionsOf(actor.userId);
    const manager = perms.has(CALENDAR_MANAGE);
    const audiences = visibleAudiences({ manager, parentOnly: ![...perms].some((p) => p !== PARENT_ONLY) });

    const rows = (await this.db.calendarEvent.findMany({ select: EVENT_SELECT })) as EventRow[];
    const events = rows
      .map(toItem)
      .filter((e) => audiences.includes(e.audience) && overlapsRange(e, start, end));
    const [terms, years] = await Promise.all([
      this.db.term.findMany({ select: { id: true, name: true, startDate: true, endDate: true, academicYearId: true } }),
      this.db.academicYear.findMany({ select: { id: true, name: true } }),
    ]);
    const yearName = new Map(years.map((y) => [y.id, y.name]));
    const termItems: CalendarItem[] = terms
      .map((t) => ({
        id: t.id,
        source: 'term' as const,
        title: `${t.name} (${yearName.get(t.academicYearId) ?? ''})`,
        category: 'term' as const,
        categoryName: CATEGORY_NAMES.term,
        audience: 'everyone' as const,
        startDate: formatDay(t.startDate),
        endDate: formatDay(t.endDate),
        startTime: null,
        endTime: null,
        location: null,
        description: null,
        createdBy: null,
      }))
      .filter((t) => overlapsRange(t, start, end));
    return { from: start, to: end, canManage: manager, items: [...termItems, ...events].sort(byStart) };
  }

  async create(actor: AuthContext, dto: EventDto, ip: string | null): Promise<CalendarItem> {
    const tenantId = this.requireSchool();
    const event = this.check(dto);
    const name = await this.userName(actor.userId);
    const row = (await this.db.calendarEvent.create({
      data: { tenantId, ...toData(event), createdById: actor.userId, createdByName: name },
      select: EVENT_SELECT,
    })) as EventRow;
    await this.audit.record({
      action: 'calendar.event.created',
      tenantId,
      actorUserId: actor.userId,
      entity: 'calendar_event',
      entityId: row.id,
      detail: { title: event.title, category: event.category, audience: event.audience, from: event.startDate, to: event.endDate },
      ipAddress: ip,
    });
    return toItem(row);
  }

  async update(actor: AuthContext, id: string, dto: EventDto, ip: string | null): Promise<CalendarItem> {
    const tenantId = this.requireSchool();
    const before = await this.find(id);
    const event = this.check(dto);
    const row = (await this.db.calendarEvent.update({ where: { id: before.id }, data: toData(event), select: EVENT_SELECT })) as EventRow;
    const was = toItem(before);
    const changed = (Object.keys(event) as (keyof CleanEvent)[]).filter((k) => event[k] !== was[k]);
    await this.audit.record({
      action: 'calendar.event.updated',
      tenantId,
      actorUserId: actor.userId,
      entity: 'calendar_event',
      entityId: row.id,
      detail: { title: event.title, changed, before: Object.fromEntries(changed.map((k) => [k, was[k]])) },
      ipAddress: ip,
    });
    return toItem(row);
  }

  async remove(actor: AuthContext, id: string, ip: string | null): Promise<{ removed: true }> {
    const tenantId = this.requireSchool();
    const before = await this.find(id);
    await this.db.calendarEvent.deleteMany({ where: { id: before.id } });
    await this.audit.record({
      action: 'calendar.event.removed',
      tenantId,
      actorUserId: actor.userId,
      entity: 'calendar_event',
      entityId: before.id,
      detail: { title: before.title, from: formatDay(before.startDate), to: formatDay(before.endDate) },
      ipAddress: ip,
    });
    return { removed: true };
  }

  private check(dto: EventDto): CleanEvent {
    const checked = checkEvent(dto);
    if (!checked.ok) throw fail(400, checked.problem);
    return checked.event;
  }

  private async find(id: string): Promise<EventRow> {
    const row = (await this.db.calendarEvent.findFirst({ where: { id }, select: EVENT_SELECT })) as EventRow | null;
    if (!row) throw fail(404, { code: 'EVENT_NOT_FOUND', message: 'This event does not exist in your school.' });
    return row;
  }

  private async userName(userId: string): Promise<string | null> {
    const u = await this.db.user.findFirst({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? `${u.firstName} ${u.lastName}` : null;
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}

function toData(e: CleanEvent) {
  return {
    title: e.title,
    category: e.category,
    audience: e.audience,
    startDate: parseDay(e.startDate)!,
    endDate: parseDay(e.endDate)!,
    startTime: e.startTime,
    endTime: e.endTime,
    location: e.location,
    description: e.description,
  };
}

function addDays(day: string, n: number): string {
  const d = parseDay(day)!;
  d.setUTCDate(d.getUTCDate() + n);
  return formatDay(d);
}

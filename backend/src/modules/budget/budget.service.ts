import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, today as todayOf, type Problem } from '../academic/academic-rules';
import type { ExpenseDto, LineDto } from './dto/budget.dto';
import {
  CATEGORY_NAMES,
  checkExpense,
  checkLine,
  expenseNumber,
  formatXaf,
  nextExpenseSequence,
  standing,
  type ExpenseCategory,
  type Standing,
} from './budget-rules';

export const BUDGET_PLAN = 'budget.plan.manage';
export const BUDGET_RECORD = 'budget.expense.record';
export const BUDGET_OVERDRAFT = 'budget.overdraft.approve';
export const BUDGET_REPORT = 'budget.report.view';

function fail(status: 400 | 403 | 404 | 409, problem: Problem): HttpException {
  if (status === 403) return new ForbiddenException(problem);
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

interface LineRow {
  id: string;
  academicYearId: string;
  department: string;
  category: string;
  amount: number;
  note: string | null;
}

interface ExpenseRow {
  id: string;
  budgetLineId: string;
  number: string;
  amount: number;
  paidOn: Date;
  payee: string;
  description: string;
  reference: string | null;
  overdraft: boolean;
  overdraftReason: string | null;
  recordedByName: string;
  voidedAt: Date | null;
  voidedByName: string | null;
  voidReason: string | null;
}

const LINE_SELECT = { id: true, academicYearId: true, department: true, category: true, amount: true, note: true } as const;
const EXPENSE_SELECT = {
  id: true,
  budgetLineId: true,
  number: true,
  amount: true,
  paidOn: true,
  payee: true,
  description: true,
  reference: true,
  overdraft: true,
  overdraftReason: true,
  recordedByName: true,
  voidedAt: true,
  voidedByName: true,
  voidReason: true,
} as const;

export interface LineView extends Standing {
  id: string;
  department: string;
  category: ExpenseCategory;
  categoryName: string;
  note: string | null;
  expenses: number;
}

export interface ExpenseView {
  id: string;
  number: string;
  line: { id: string; department: string; categoryName: string };
  amount: number;
  paidOn: string;
  payee: string;
  description: string;
  reference: string | null;
  overdraft: boolean;
  overdraftReason: string | null;
  recordedBy: string;
  voided: { at: string; by: string | null; reason: string | null } | null;
}

/**
 * Budgets and expenses (module "budget", SRS FR-FN-04).
 * Whoever plans the budget (budget.plan.manage) sets each department's
 * approved amount per category for the year. The bursar records expenses
 * against a line (budget.expense.record); an expense that would take the
 * line over its budget is refused unless someone with
 * budget.overdraft.approve records it with a reason. Lines at 80% or more
 * raise an alert; overdrawn lines raise a red one. Expenses are never
 * deleted: a mistake is voided, with the reason kept.
 */
@Injectable()
export class BudgetService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // ------------------------------------------------------------- lines

  /** The budget of the year: every line with what is spent, by department, and the alerts. */
  async overview(yearId?: string) {
    this.requireSchool();
    const year = await this.findYear(yearId);
    const [lines, expenses] = await Promise.all([this.linesOf(year.id), this.expensesOf(year.id)]);
    const views = this.lineViews(lines, expenses);
    const departments = [...new Set(views.map((l) => l.department))].map((department) => {
      const mine = views.filter((l) => l.department === department);
      return {
        department,
        ...standing(
          mine.reduce((s, l) => s + l.budget, 0),
          mine.reduce((s, l) => s + l.spent, 0),
        ),
      };
    });
    return {
      year,
      lines: views,
      departments,
      totals: standing(
        views.reduce((s, l) => s + l.budget, 0),
        views.reduce((s, l) => s + l.spent, 0),
      ),
      alerts: views.filter((l) => l.level !== 'ok').sort((a, b) => (b.percent ?? Infinity) - (a.percent ?? Infinity)),
    };
  }

  /** Sets the budget of a department for a category (creates or changes the line). */
  async saveLine(actor: AuthContext, dto: LineDto, ip: string | null): Promise<LineView> {
    const tenantId = this.requireSchool();
    const year = await this.findYear(dto.yearId);
    const checked = checkLine(dto);
    if (!checked.ok) throw fail(400, checked.problem);
    const lines = await this.linesOf(year.id);
    const existing = lines.find((l) => l.department.toLowerCase() === checked.department.toLowerCase() && l.category === checked.category);
    const row = (existing
      ? await this.db.budgetLine.update({ where: { id: existing.id }, data: { amount: checked.amount, note: checked.note }, select: LINE_SELECT })
      : await this.db.budgetLine.create({
          data: { tenantId, academicYearId: year.id, department: checked.department, category: checked.category, amount: checked.amount, note: checked.note },
          select: LINE_SELECT,
        })) as LineRow;
    await this.audit.record({
      action: existing ? 'budget.line.changed' : 'budget.line.created',
      tenantId,
      actorUserId: actor.userId,
      entity: 'budget_line',
      entityId: row.id,
      detail: { year: year.name, department: row.department, category: row.category, amount: row.amount, before: existing ? existing.amount : null },
      ipAddress: ip,
    });
    const [view] = this.lineViews([row], await this.expensesOf(year.id));
    return view;
  }

  /** Only a line with no expense can be removed. */
  async removeLine(actor: AuthContext, id: string, ip: string | null): Promise<{ removed: true }> {
    const tenantId = this.requireSchool();
    const line = await this.findLine(id);
    const used = await this.db.expense.findMany({ where: { budgetLineId: line.id }, select: { id: true } });
    if (used.length > 0) {
      throw fail(409, { code: 'LINE_HAS_EXPENSES', message: `${used.length} expense${used.length === 1 ? ' is' : 's are'} recorded against this line; set its budget to 0 instead.` });
    }
    await this.db.budgetLine.deleteMany({ where: { id: line.id } });
    await this.audit.record({
      action: 'budget.line.removed',
      tenantId,
      actorUserId: actor.userId,
      entity: 'budget_line',
      entityId: line.id,
      detail: { department: line.department, category: line.category, amount: line.amount },
      ipAddress: ip,
    });
    return { removed: true };
  }

  // ---------------------------------------------------------- expenses

  async expenses(filter: { yearId?: string; budgetLineId?: string; from?: string; to?: string }) {
    this.requireSchool();
    const year = await this.findYear(filter.yearId);
    const [lines, rows] = await Promise.all([this.linesOf(year.id), this.expensesOf(year.id)]);
    const byId = new Map(lines.map((l) => [l.id, l]));
    const list = rows
      .filter((e) => !filter.budgetLineId || e.budgetLineId === filter.budgetLineId)
      .filter((e) => !filter.from || formatDay(e.paidOn) >= filter.from)
      .filter((e) => !filter.to || formatDay(e.paidOn) <= filter.to)
      .sort((a, b) => b.paidOn.getTime() - a.paidOn.getTime() || b.number.localeCompare(a.number))
      .map((e) => this.expenseView(e, byId));
    const live = list.filter((e) => !e.voided);
    return { year, expenses: list, total: live.reduce((s, e) => s + e.amount, 0), count: live.length };
  }

  async record(actor: AuthContext, dto: ExpenseDto, ip: string | null): Promise<ExpenseView & { standing: Standing }> {
    const tenantId = this.requireSchool();
    const line = await this.findLine(dto.budgetLineId);
    const year = await this.findYear(line.academicYearId);
    const checked = checkExpense(
      { amount: dto.amount, date: dto.paidOn, payee: dto.payee, description: dto.description, reference: dto.reference },
      { today: formatDay(todayOf()), yearStart: year.start, yearEnd: year.end },
    );
    if (!checked.ok) throw fail(400, checked.problem);

    const all = await this.expensesOf(year.id);
    const spent = all.filter((e) => e.budgetLineId === line.id && !e.voidedAt).reduce((s, e) => s + e.amount, 0);
    const before = standing(line.amount, spent);
    const overdraws = spent + checked.amount > line.amount;
    const reason = dto.overdraftReason?.trim() || null;
    if (overdraws) {
      if (!dto.allowOverdraft) {
        throw fail(409, {
          code: 'OVERDRAFT',
          message: `This expense would take ${line.department} · ${CATEGORY_NAMES[line.category as ExpenseCategory]} over its budget: ${formatXaf(Math.max(before.remaining, 0))} left, ${formatXaf(checked.amount)} asked.`,
          remaining: before.remaining,
          amount: checked.amount,
        });
      }
      if (!(await this.auth.permissionsOf(actor.userId)).has(BUDGET_OVERDRAFT)) {
        throw fail(403, { code: 'OVERDRAFT_NOT_ALLOWED', message: 'Only someone who may approve overdrafts can record this expense.' });
      }
      if (!reason || reason.length < 5) throw fail(400, { code: 'OVERDRAFT_REASON_REQUIRED', message: 'Say why the budget may be exceeded.' });
    }

    const startYear = Number(year.start.slice(0, 4));
    const number = expenseNumber(startYear, nextExpenseSequence(all.map((e) => e.number), startYear));
    const name = (await this.userName(actor.userId)) ?? 'Unknown';
    const row = (await this.db.expense.create({
      data: {
        tenantId,
        academicYearId: year.id,
        budgetLineId: line.id,
        number,
        amount: checked.amount,
        paidOn: parseDay(checked.date)!,
        payee: checked.payee,
        description: checked.description,
        reference: checked.reference,
        overdraft: overdraws,
        overdraftReason: overdraws ? reason : null,
        recordedByUserId: actor.userId,
        recordedByName: name,
      },
      select: EXPENSE_SELECT,
    })) as ExpenseRow;
    const after = standing(line.amount, spent + checked.amount);
    await this.audit.record({
      action: 'budget.expense.recorded',
      tenantId,
      actorUserId: actor.userId,
      entity: 'expense',
      entityId: row.id,
      detail: { number, amount: checked.amount, payee: checked.payee, department: line.department, category: line.category, spentPercent: after.percent },
      ipAddress: ip,
    });
    if (overdraws) {
      await this.audit.record({
        action: 'budget.overdraft.approved',
        tenantId,
        actorUserId: actor.userId,
        entity: 'budget_line',
        entityId: line.id,
        detail: { number, department: line.department, category: line.category, budget: line.amount, spent: after.spent, reason },
        ipAddress: ip,
      });
    }
    return { ...this.expenseView(row, new Map([[line.id, line]])), standing: after };
  }

  async void(actor: AuthContext, id: string, reasonText: string, ip: string | null): Promise<ExpenseView> {
    const tenantId = this.requireSchool();
    const row = (await this.db.expense.findFirst({ where: { id }, select: EXPENSE_SELECT })) as ExpenseRow | null;
    if (!row) throw fail(404, { code: 'EXPENSE_NOT_FOUND', message: 'This expense does not exist in your school.' });
    if (row.voidedAt) throw fail(409, { code: 'ALREADY_VOIDED', message: `Expense ${row.number} is already voided.` });
    const reason = reasonText.trim();
    if (reason.length < 5) throw fail(400, { code: 'REASON_REQUIRED', message: 'Say why the expense is voided.' });
    const name = await this.userName(actor.userId);
    const updated = (await this.db.expense.update({
      where: { id: row.id },
      data: { voidedAt: new Date(), voidedByName: name, voidReason: reason },
      select: EXPENSE_SELECT,
    })) as ExpenseRow;
    await this.audit.record({
      action: 'budget.expense.voided',
      tenantId,
      actorUserId: actor.userId,
      entity: 'expense',
      entityId: row.id,
      detail: { number: row.number, amount: row.amount, reason },
      ipAddress: ip,
    });
    const line = await this.findLine(row.budgetLineId);
    return this.expenseView(updated, new Map([[line.id, line]]));
  }

  // ----------------------------------------------------------- helpers

  private lineViews(lines: readonly LineRow[], expenses: readonly ExpenseRow[]): LineView[] {
    return lines
      .map((l) => {
        const mine = expenses.filter((e) => e.budgetLineId === l.id && !e.voidedAt);
        return {
          id: l.id,
          department: l.department,
          category: l.category as ExpenseCategory,
          categoryName: CATEGORY_NAMES[l.category as ExpenseCategory] ?? l.category,
          note: l.note,
          expenses: mine.length,
          ...standing(
            l.amount,
            mine.reduce((s, e) => s + e.amount, 0),
          ),
        };
      })
      .sort((a, b) => a.department.localeCompare(b.department) || a.categoryName.localeCompare(b.categoryName));
  }

  private expenseView(e: ExpenseRow, lines: Map<string, LineRow>): ExpenseView {
    const line = lines.get(e.budgetLineId);
    return {
      id: e.id,
      number: e.number,
      line: { id: e.budgetLineId, department: line?.department ?? '', categoryName: line ? (CATEGORY_NAMES[line.category as ExpenseCategory] ?? line.category) : '' },
      amount: e.amount,
      paidOn: formatDay(e.paidOn),
      payee: e.payee,
      description: e.description,
      reference: e.reference,
      overdraft: e.overdraft,
      overdraftReason: e.overdraftReason,
      recordedBy: e.recordedByName,
      voided: e.voidedAt ? { at: e.voidedAt.toISOString(), by: e.voidedByName, reason: e.voidReason } : null,
    };
  }

  private async linesOf(yearId: string): Promise<LineRow[]> {
    return (await this.db.budgetLine.findMany({ where: { academicYearId: yearId }, select: LINE_SELECT })) as LineRow[];
  }

  private async expensesOf(yearId: string): Promise<ExpenseRow[]> {
    return (await this.db.expense.findMany({ where: { academicYearId: yearId }, select: EXPENSE_SELECT })) as ExpenseRow[];
  }

  private async findLine(id: string): Promise<LineRow> {
    const row = (await this.db.budgetLine.findFirst({ where: { id }, select: LINE_SELECT })) as LineRow | null;
    if (!row) throw fail(404, { code: 'LINE_NOT_FOUND', message: 'This budget line does not exist in your school.' });
    return row;
  }

  private async userName(userId: string): Promise<string | null> {
    const u = await this.db.user.findFirst({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? `${u.firstName} ${u.lastName}` : null;
  }

  private async findYear(yearId?: string): Promise<{ id: string; name: string; start: string; end: string }> {
    const row = yearId
      ? await this.db.academicYear.findFirst({ where: { id: yearId }, select: { id: true, name: true, startDate: true, endDate: true } })
      : await this.db.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true, startDate: true, endDate: true } });
    if (!row) {
      throw yearId
        ? fail(404, { code: 'YEAR_NOT_FOUND', message: 'This academic year does not exist in your school.' })
        : fail(400, { code: 'YEAR_REQUIRED', message: 'There is no current academic year. Choose a year.' });
    }
    return { id: row.id, name: row.name, start: formatDay(row.startDate), end: formatDay(row.endDate) };
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}

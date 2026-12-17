import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { DataKeys } from '../../core/security/data-keys.service';
import { open, seal } from '../../core/security/secret-box';
import { currentTenant, currentTenantId, runWithTenant } from '../../core/tenancy/tenant-context';
import { TenantDirectory } from '../../core/tenancy/tenant-directory.service';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, today as todayOf } from '../academic/academic-rules';
import { FinanceService } from '../finance/finance.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AccountDto, CardOutcomeDto, RequestsQueryDto, StartPaymentDto } from './dto/mobile-money.dto';
import {
  checkRequest,
  isCard,
  operatorsFor,
  paymentMethodOf,
  type CardOutcome,
  EXPIRY_MINUTES,
  guessOperator,
  isExpired,
  maskNumber,
  MOMO_MAX,
  MOMO_MIN,
  needsCheck,
  nextStatus,
  OPERATOR_LABEL,
  type Operator,
  type ProviderCode,
  type RequestStatus,
} from './mobile-money-rules';
import { MtnMomoProvider } from './providers/mtn-momo.provider';
import { ProviderError, type MobileMoneyProvider, type ProviderAccount } from './providers/provider';
import { SimulatorProvider } from './providers/simulator.provider';

export const MOMO_MANAGE = 'finance.mobile_money.manage';
const PAY_AT_DESK = 'finance.payment.record';
const REPORT = 'finance.report.view';
/** A status is asked again at most this often for one request. */
const RECHECK_SECONDS = 3;
/** A receipt being made longer than this was interrupted: another check may finish it. */
const SETTLING_STALE_MS = 2 * 60_000;

type Problem = { code: string; message: string };
function fail(status: 400 | 403 | 404 | 409, problem: Problem): HttpException {
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  if (status === 403) return new ForbiddenException(problem);
  return new BadRequestException(problem);
}

type AccountRow = { id: string; provider: string; environment: string; enabled: boolean; portal: boolean; sealedKeys: string | null; keyHint: string | null; updatedByName: string; updatedAt: Date };

type RequestRow = {
  id: string;
  tenantId: string;
  studentId: string;
  academicYearId: string;
  amount: number;
  operator: string;
  provider: string;
  environment: string;
  payerNumber: string | null;
  checkoutUrl: string | null;
  simulatedOutcome: string | null;
  status: string;
  transactionId: string | null;
  failureReason: string | null;
  requestedByUserId: string;
  requestedByName: string;
  requestedVia: string;
  paymentId: string | null;
  settlingAt: Date | null;
  checkedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
};

const REQUEST_SELECT = {
  id: true,
  tenantId: true,
  studentId: true,
  academicYearId: true,
  amount: true,
  operator: true,
  provider: true,
  environment: true,
  payerNumber: true,
  checkoutUrl: true,
  simulatedOutcome: true,
  status: true,
  transactionId: true,
  failureReason: true,
  requestedByUserId: true,
  requestedByName: true,
  requestedVia: true,
  paymentId: true,
  settlingAt: true,
  checkedAt: true,
  completedAt: true,
  createdAt: true,
} satisfies Prisma.MobileMoneyRequestSelect;

export interface RequestView {
  id: string;
  student: { id: string; fullName: string; matricule: string };
  amount: number;
  operator: Operator;
  operatorLabel: string;
  /** "677 •• •• 56" */
  payer: string;
  status: RequestStatus;
  failureReason: string | null;
  transactionId: string | null;
  requestedBy: string;
  requestedVia: 'portal' | 'desk';
  createdAt: string;
  expiresAt: string;
  completedAt: string | null;
  receipt: { paymentId: string; receiptNumber: string } | null;
  /** made with the simulator: no money moved */
  simulated: boolean;
  /** a card waiting to be paid: the gateway's secure page (null with the simulator, whose card page is in the portal) */
  checkoutUrl: string | null;
}

/**
 * Mobile Money (SRS FR-FN-03). A parent, a student or the bursar asks the
 * school's provider to charge a phone for school fees; the payer approves on
 * the phone; once the provider confirms, the payment is recorded with a
 * normal receipt, exactly once. What the provider says is always read from
 * the provider itself: a callback only means "look again".
 */
/** How many of a student's Mobile Money payments the portal shows. */
const STUDENT_HISTORY = 20;

/** For a sentence: "MTN Mobile Money", "Orange Money", "card". */
const paidWith = (operator: string) => (isCard(operator) ? 'card' : (OPERATOR_LABEL[operator as Operator] ?? 'Mobile Money'));

/** 25000 -> "25 000 XAF" */
const formatXaf = (amount: number) => `${amount.toLocaleString('en-GB').replace(/,/g, ' ')} XAF`;

@Injectable()
export class MobileMoneyService {
  private readonly logger = new Logger('MobileMoney');
  private readonly providers: Record<ProviderCode, MobileMoneyProvider>;

  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly keys: DataKeys,
    private readonly auth: AuthService,
    private readonly finance: FinanceService,
    private readonly tenants: TenantDirectory,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
  ) {
    this.providers = { simulator: new SimulatorProvider(), mtn_momo: new MtnMomoProvider() };
  }

  private get db() {
    return this.tdb.db;
  }

  /** For tests: a provider that talks to a fake MTN. */
  useProvider(provider: MobileMoneyProvider) {
    this.providers[provider.code] = provider;
  }

  private get simulatorAllowed(): boolean {
    return this.config.get<boolean>('mobileMoney.simulator') === true;
  }

  // ------------------------------------------------------------ the school's account

  async account() {
    this.requireSchool();
    const row = await this.accountRow();
    return {
      provider: (row?.provider ?? null) as ProviderCode | null,
      environment: (row?.environment ?? 'sandbox') as 'sandbox' | 'production',
      enabled: row?.enabled ?? false,
      portal: row?.portal ?? true,
      keysSet: Boolean(row?.sealedKeys),
      keyHint: row?.keyHint ?? null,
      updatedBy: row?.updatedByName ?? null,
      updatedAt: row ? row.updatedAt.toISOString() : null,
      simulatorAllowed: this.simulatorAllowed,
      callbackUrl: this.callbackBase(),
    };
  }

  async setAccount(actor: AuthContext, dto: AccountDto, ip: string | null) {
    const tenantId = this.requireSchool();
    const provider = dto.provider as ProviderCode;
    if (provider === 'simulator' && !this.simulatorAllowed) {
      throw fail(400, { code: 'SIMULATOR_OFF', message: 'The simulator is switched off on this server: it takes no real money.' });
    }
    const before = await this.accountRow();
    const sent = [dto.apiUser, dto.apiKey, dto.subscriptionKey].filter((v) => v !== undefined && v.trim() !== '');
    if (sent.length > 0 && sent.length < 3) {
      throw fail(400, { code: 'KEYS_INCOMPLETE', message: 'Enter the API user, the API key and the subscription key together.' });
    }
    let sealedKeys = before?.sealedKeys ?? null;
    let keyHint = before?.keyHint ?? null;
    if (sent.length === 3) {
      sealedKeys = seal(this.keys.key('momo'), JSON.stringify({ apiUser: dto.apiUser!.trim(), apiKey: dto.apiKey!.trim(), subscriptionKey: dto.subscriptionKey!.trim() }));
      keyHint = `…${dto.apiUser!.trim().slice(-4)}`;
    }
    if (dto.enabled && provider === 'mtn_momo' && !sealedKeys) {
      throw fail(400, { code: 'KEYS_REQUIRED', message: 'Enter the MTN keys before switching Mobile Money on.' });
    }
    const user = await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } });
    const data = {
      provider,
      environment: provider === 'simulator' ? 'sandbox' : dto.environment,
      enabled: dto.enabled,
      portal: dto.portal,
      sealedKeys,
      keyHint,
      updatedByName: user ? `${user.firstName} ${user.lastName}` : 'Unknown',
    };
    if (before) await this.db.mobileMoneyAccount.update({ where: { id: before.id }, data });
    else await this.db.mobileMoneyAccount.create({ data: { tenantId, ...data } });
    await this.audit.record({
      action: 'finance.momo.account',
      tenantId,
      actorUserId: actor.userId,
      entity: 'mobile_money_account',
      entityId: tenantId,
      // Never the keys: only that they changed.
      detail: { provider, environment: data.environment, enabled: dto.enabled, portal: dto.portal, keysChanged: sent.length === 3 },
      ipAddress: ip,
    });
    return this.account();
  }

  /** Signs in to the provider with the saved keys: tells the bursar whether they work, before a parent finds out. */
  async testAccount() {
    this.requireSchool();
    const row = await this.accountRow();
    if (!row) throw fail(409, { code: 'MOMO_NOT_SET', message: 'Mobile Money is not set up for this school.' });
    try {
      await this.providers[row.provider as ProviderCode].status(this.openKeys(row), randomUUID(), new Date(), '237600000001');
      return { ok: true, message: 'The provider accepted the school\'s keys.' };
    } catch (err) {
      return { ok: false, message: err instanceof ProviderError ? err.message : 'The provider could not be reached.' };
    }
  }

  // ------------------------------------------------------------ paying

  /** What the payment form needs for one student: whether it is open, the balance, a request still waiting. */
  async options(actor: AuthContext, studentId: string) {
    this.requireSchool();
    const via = await this.access(actor, studentId);
    const row = await this.accountRow();
    const open = Boolean(row?.enabled) && (via === 'desk' || Boolean(row?.portal));
    const statement = await this.finance.statement(studentId);
    const pending = (await this.db.mobileMoneyRequest.findFirst({ where: { studentId, status: 'pending' }, select: REQUEST_SELECT, orderBy: { createdAt: 'desc' } })) as RequestRow | null;
    return {
      open,
      operators: open && row ? operatorsFor(row.provider as ProviderCode, via).map((code) => ({ code, label: OPERATOR_LABEL[code] })) : [],
      simulated: row?.provider === 'simulator',
      balance: statement.balance,
      min: MOMO_MIN,
      max: Math.min(MOMO_MAX, Math.max(statement.balance, 0)),
      pending: pending ? await this.view(await this.refresh(pending)) : null,
    };
  }

  /** Suggests the operator for a number the payer types (the payer may change it). */
  operatorOf(phone: string) {
    const digits = phone.replace(/\D/g, '');
    return { operator: guessOperator(digits.startsWith('237') ? digits : `237${digits}`) };
  }

  async start(actor: AuthContext, dto: StartPaymentDto, ip: string | null): Promise<RequestView> {
    const tenantId = this.requireSchool();
    const via = await this.access(actor, dto.studentId);
    const account = await this.accountRow();
    if (!account?.enabled) throw fail(409, { code: 'MOMO_OFF', message: 'The school does not take Mobile Money payments yet.' });
    if (via === 'portal' && !account.portal) throw fail(403, { code: 'MOMO_DESK_ONLY', message: 'Mobile Money payments are started at the bursar\'s office.' });
    if (account.provider === 'simulator' && !this.simulatorAllowed) throw fail(409, { code: 'MOMO_OFF', message: 'The school does not take Mobile Money payments yet.' });

    // A request still waiting: look again first; if it really waits, the payer finishes it.
    const waiting = (await this.db.mobileMoneyRequest.findFirst({ where: { studentId: dto.studentId, status: 'pending' }, select: REQUEST_SELECT })) as RequestRow | null;
    if (waiting && (await this.refresh(waiting)).status === 'pending') {
      throw fail(409, {
        code: 'MOMO_PENDING',
        message: isCard(waiting.operator)
          ? `A card payment of ${waiting.amount} francs is waiting. Finish or cancel it first.`
          : `A payment of ${waiting.amount} francs to ${maskNumber(waiting.payerNumber)} is waiting for approval. Approve or decline it on the phone first.`,
      });
    }

    const statement = await this.finance.statement(dto.studentId);
    if (!statement.section) throw fail(409, { code: 'NOT_ENROLLED', message: `${statement.student.fullName} is not in a class this year.` });
    const checked = checkRequest({ amount: dto.amount, balance: statement.balance, phone: dto.phone, operator: dto.operator, provider: account.provider as ProviderCode, via });
    if (!checked.ok) throw fail(checked.problem.code === 'OVERPAYMENT' || checked.problem.code === 'NOTHING_OWED' ? 409 : 400, checked.problem);

    const user = await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } });
    const row = (await this.db.mobileMoneyRequest.create({
      data: {
        tenantId,
        studentId: dto.studentId,
        academicYearId: statement.year.id,
        amount: dto.amount,
        operator: dto.operator,
        provider: account.provider,
        environment: account.environment,
        payerNumber: checked.number,
        requestedByUserId: actor.userId,
        requestedByName: user ? `${user.firstName} ${user.lastName}` : 'Unknown',
        requestedVia: via,
      },
      select: REQUEST_SELECT,
    })) as RequestRow;

    const school = currentTenant();
    try {
      const sent = await this.providers[account.provider as ProviderCode].request(
        this.openKeys(account),
        {
          reference: row.id,
          amount: dto.amount,
          number: checked.number,
          operator: dto.operator as Operator,
          payerMessage: `${school?.name ?? 'School'} fees: ${statement.student.fullName}`,
          externalId: statement.student.matricule,
          callbackUrl: this.callbackUrl(school?.slug ?? '', row.id),
        },
        row.createdAt,
      );
      if (!sent.accepted) {
        await this.db.mobileMoneyRequest.update({ where: { id: row.id }, data: { status: 'failed', failureReason: sent.reason, completedAt: new Date() } });
      } else if (sent.checkoutUrl) {
        await this.db.mobileMoneyRequest.update({ where: { id: row.id }, data: { checkoutUrl: sent.checkoutUrl } });
      }
    } catch (err) {
      // Unknown whether it reached the provider: stays pending, checked again
      // (the reference makes a repeat harmless); unconfirmed, it expires.
      this.logger.warn(`Mobile Money request ${row.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
    await this.audit.record({
      action: 'finance.momo.requested',
      tenantId,
      actorUserId: actor.userId,
      entity: 'mobile_money_request',
      entityId: row.id,
      detail: { student: statement.student.fullName, amount: dto.amount, operator: dto.operator, payer: maskNumber(checked.number), via },
      ipAddress: ip,
    });
    return this.get(actor, row.id);
  }

  /**
   * The simulated card page (FR-FN-02, simulator only): the payer approves,
   * is declined or cancels. No card number is ever sent: a real gateway takes
   * it on its own page. Only whoever started the payment may answer.
   */
  async simulateCard(actor: AuthContext, id: string, dto: CardOutcomeDto, ip: string | null): Promise<RequestView> {
    const tenantId = this.requireSchool();
    const row = await this.findRequest(id);
    await this.access(actor, row.studentId, row);
    if (row.requestedByUserId !== actor.userId) throw fail(403, { code: 'NOT_YOUR_PAYMENT', message: 'Only whoever started this card payment can finish it.' });
    if (!isCard(row.operator) || row.provider !== 'simulator' || !this.simulatorAllowed) {
      throw fail(409, { code: 'NOT_SIMULATED_CARD', message: 'This payment is not a simulated card payment.' });
    }
    if (isExpired(row.createdAt, new Date())) throw fail(409, { code: 'MOMO_EXPIRED', message: `This card payment was not finished within ${EXPIRY_MINUTES} minutes. Start a new one.` });
    const answered = await this.db.mobileMoneyRequest.updateMany({ where: { id, status: 'pending', simulatedOutcome: null }, data: { simulatedOutcome: dto.outcome } });
    if (answered.count !== 1) throw fail(409, { code: 'CARD_ANSWERED', message: 'This card payment was already answered.' });
    await this.audit.record({
      action: 'finance.momo.card_page',
      tenantId,
      actorUserId: actor.userId,
      entity: 'mobile_money_request',
      entityId: id,
      detail: { outcome: dto.outcome, simulated: true },
      ipAddress: ip,
    });
    return this.view(await this.refresh(await this.findRequest(id), true));
  }

  /** One request, looked at again with the provider when it may have moved. */
  async get(actor: AuthContext, id: string): Promise<RequestView> {
    this.requireSchool();
    const row = await this.findRequest(id);
    await this.access(actor, row.studentId, row);
    return this.view(await this.refresh(row));
  }

  /**
   * A student's own Mobile Money payments (pending, received, failed), newest
   * first, for the parent or student portal and the desk. Pending ones are
   * checked again so the list is current.
   */
  async forStudent(actor: AuthContext, studentId: string): Promise<RequestView[]> {
    this.requireSchool();
    await this.access(actor, studentId);
    const rows = ((await this.db.mobileMoneyRequest.findMany({ where: { studentId }, orderBy: { createdAt: 'desc' }, take: STUDENT_HISTORY })) as RequestRow[])
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, STUDENT_HISTORY);
    const current: RequestRow[] = [];
    for (const row of rows) current.push(row.status === 'pending' ? await this.refresh(row) : row);
    return this.views(current);
  }

  /** The bursar's list: every request, newest first, with the totals received. */
  async list(q: RequestsQueryDto) {
    this.requireSchool();
    const where: Prisma.MobileMoneyRequestWhereInput = {};
    if (q.status) where.status = q.status;
    if (q.studentId) where.studentId = q.studentId;
    if (q.from || q.to) {
      where.createdAt = {
        ...(q.from ? { gte: new Date(`${q.from}T00:00:00Z`) } : {}),
        ...(q.to ? { lt: new Date(new Date(`${q.to}T00:00:00Z`).getTime() + 86_400_000) } : {}),
      };
    }
    const rows = (await this.db.mobileMoneyRequest.findMany({ where, select: REQUEST_SELECT, orderBy: { createdAt: 'desc' }, take: Math.min(q.limit ?? 200, 500) })) as RequestRow[];
    const views = await this.views(rows);
    const sum = (s: RequestStatus) => views.filter((v) => v.status === s).reduce((t, v) => t + v.amount, 0);
    return {
      requests: views,
      totals: {
        received: sum('successful'),
        pending: sum('pending'),
        count: { successful: views.filter((v) => v.status === 'successful').length, pending: views.filter((v) => v.status === 'pending').length, failed: views.filter((v) => v.status === 'failed').length, expired: views.filter((v) => v.status === 'expired').length },
      },
    };
  }

  /** Asks the provider about every request that may still move (pending, or expired in the last day). */
  async checkAll() {
    this.requireSchool();
    const since = new Date(Date.now() - 24 * 3_600_000);
    const rows = (await this.db.mobileMoneyRequest.findMany({
      where: { OR: [{ status: 'pending' }, { status: 'expired', createdAt: { gte: since } }, { status: 'successful', paymentId: null }] },
      select: REQUEST_SELECT,
      take: 100,
    })) as RequestRow[];
    let changed = 0;
    for (const row of rows) {
      const after = await this.refresh(row, true);
      if (after.status !== row.status || after.paymentId !== row.paymentId) changed++;
    }
    return { checked: rows.length, changed };
  }

  /**
   * The provider's call-back (public). Nothing in the body is believed: the
   * reference in the address names a request, which is then looked up with
   * the provider. Always answers the same, so it tells a stranger nothing.
   */
  async callback(schoolSlug: string, reference: string): Promise<{ received: true }> {
    const tenant = /^[0-9a-f-]{36}$/i.test(reference) ? await this.tenants.bySlug(schoolSlug.toLowerCase()) : null;
    if (!tenant) return { received: true };
    await runWithTenant(tenant, async () => {
      const row = (await this.db.mobileMoneyRequest.findFirst({ where: { id: reference }, select: REQUEST_SELECT })) as RequestRow | null;
      if (row) await this.refresh(row, true);
    });
    return { received: true };
  }

  // ------------------------------------------------------------ status and settlement

  /**
   * Looks at a request again: asks the provider when it may have moved (not
   * more than every few seconds), applies the new status, and records the
   * payment once it succeeded. Provider errors leave it as it was.
   */
  private async refresh(row: RequestRow, force = false): Promise<RequestRow> {
    const now = new Date();
    let current = row;
    const recent = row.checkedAt && now.getTime() - row.checkedAt.getTime() < RECHECK_SECONDS * 1000;
    if (needsCheck(row.status as RequestStatus, row.createdAt, now) && (force || !recent)) {
      const account = await this.accountRow();
      try {
        const provider = this.providers[row.provider as ProviderCode];
        if (!provider || (row.provider === 'simulator' && !this.simulatorAllowed)) throw new ProviderError('This provider is not available.');
        const report = await provider.status(account ? this.openKeys(account) : { environment: row.environment as 'sandbox' }, row.id, row.createdAt, row.payerNumber, {
          operator: row.operator as Operator,
          simulatedOutcome: (row.simulatedOutcome as CardOutcome | null) ?? null,
        });
        const status = nextStatus(row.status as RequestStatus, report.status, isExpired(row.createdAt, now));
        const data: Prisma.MobileMoneyRequestUpdateInput = { checkedAt: now };
        if (status !== row.status) {
          data.status = status;
          if (status === 'successful') data.transactionId = report.transactionId ?? null;
          if (status === 'failed') data.failureReason = report.reason ?? 'The payment did not go through.';
          if (status === 'expired') data.failureReason = `Not approved within ${EXPIRY_MINUTES} minutes.`;
          if (status !== 'pending') data.completedAt = now;
        }
        // Only from the status read: two checks at once cannot both change it.
        const moved = await this.db.mobileMoneyRequest.updateMany({ where: { id: row.id, status: row.status }, data: data as Prisma.MobileMoneyRequestUpdateManyMutationInput });
        current = (await this.findRequest(row.id)) as RequestRow;
        if (moved.count === 1 && status !== row.status && status !== 'pending') {
          await this.audit.record({
            action: `finance.momo.${status}`,
            tenantId: row.tenantId,
            actorUserId: row.requestedByUserId,
            entity: 'mobile_money_request',
            entityId: row.id,
            detail: { amount: row.amount, transactionId: report.transactionId ?? null, reason: (data.failureReason as string | undefined) ?? null },
            ipAddress: null,
          });
          if (status === 'failed' || status === 'expired') await this.tellNotCompleted(current);
        }
      } catch (err) {
        if (!(err instanceof ProviderError)) throw err;
        this.logger.warn(`Mobile Money check ${row.id}: ${err.message}`);
        // Still expires on time even when the provider cannot be reached; a late success is still honoured.
        if (row.status === 'pending' && isExpired(row.createdAt, now)) {
          const moved = await this.db.mobileMoneyRequest.updateMany({ where: { id: row.id, status: 'pending' }, data: { status: 'expired', failureReason: `Not approved within ${EXPIRY_MINUTES} minutes.`, completedAt: now, checkedAt: now } });
          current = await this.findRequest(row.id);
          if (moved.count === 1) await this.tellNotCompleted(current);
        }
      }
    }
    if (current.status === 'successful' && !current.paymentId) current = await this.settle(current);
    return current;
  }

  /** Records the payment of a successful request, once: whoever claims it makes the receipt. */
  private async settle(row: RequestRow): Promise<RequestRow> {
    const now = new Date();
    const claimed = await this.db.mobileMoneyRequest.updateMany({
      where: { id: row.id, status: 'successful', paymentId: null, OR: [{ settlingAt: null }, { settlingAt: { lt: new Date(now.getTime() - SETTLING_STALE_MS) } }] },
      data: { settlingAt: now },
    });
    if (claimed.count !== 1) return this.findRequest(row.id);
    try {
      const year = await this.finance.findYear(row.academicYearId);
      const student = await this.db.student.findFirst({ where: { id: row.studentId }, select: { firstName: true, lastName: true } });
      const paymentId = await this.finance.recordReceived({
        tenantId: row.tenantId,
        year,
        studentId: row.studentId,
        studentName: student ? `${student.lastName} ${student.firstName}` : '',
        amount: row.amount,
        method: paymentMethodOf(row.operator),
        reference: row.transactionId ?? row.id,
        paidOn: formatDay(todayOf()),
        recordedByUserId: row.requestedByUserId,
        recordedByName: isCard(row.operator) ? 'Bank card (online)' : `${OPERATOR_LABEL[row.operator as Operator] ?? 'Mobile Money'} (${maskNumber(row.payerNumber)})`,
        ip: null,
        detail: { mobileMoney: row.id, simulated: row.provider === 'simulator' },
      });
      await this.db.mobileMoneyRequest.update({ where: { id: row.id }, data: { paymentId } });
      const receipt = (await this.db.payment.findFirst({ where: { id: paymentId }, select: { receiptNumber: true } })) as { receiptNumber: string } | null;
      const who = student ? `${student.firstName} ${student.lastName}` : 'the student';
      await this.notifications.notifyPeople(row.tenantId, [row.requestedByUserId], {
        category: 'payment',
        title: `Payment received: ${formatXaf(row.amount)}`,
        body: `${row.requestedVia === 'desk' ? 'The' : 'Your'} ${paidWith(row.operator)} payment of ${formatXaf(row.amount)} for ${who}'s school fees was received${receipt ? `. Receipt ${receipt.receiptNumber}` : ''}.`,
      });
    } catch (err) {
      // Let the next check finish it (the claim goes stale).
      this.logger.error(`Mobile Money settlement ${row.id} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    return this.findRequest(row.id);
  }

  // ------------------------------------------------------------ helpers

  /** Tells whoever started a payment that it did not go through, and why. */
  private async tellNotCompleted(row: RequestRow) {
    const student = (await this.db.student.findFirst({ where: { id: row.studentId }, select: { firstName: true, lastName: true } })) as { firstName: string; lastName: string } | null;
    const who = student ? `${student.firstName} ${student.lastName}` : 'the student';
    const reason = (row.failureReason ?? 'no reason given').replace(/\.+$/, '');
    await this.notifications.notifyPeople(row.tenantId, [row.requestedByUserId], {
      category: 'payment',
      title: row.status === 'expired' ? 'Payment not approved in time' : 'Payment did not go through',
      body:
        row.requestedVia === 'desk'
          ? `The ${paidWith(row.operator)} payment of ${formatXaf(row.amount)} for ${who} was not completed: ${reason}.`
          : `Your ${paidWith(row.operator)} payment of ${formatXaf(row.amount)} for ${who} was not completed: ${reason}. You can try again; if your account was charged anyway, show this notice to the bursar.`,
    });
  }

  /**
   * Who may pay for (and follow the payments of) a student: the bursar at the
   * desk, a parent linked to the student, or the student. Anyone else: 403.
   */
  private async access(actor: AuthContext, studentId: string, row?: RequestRow): Promise<'desk' | 'portal'> {
    const permissions = await this.auth.permissionsOf(actor.userId);
    if (permissions.has(PAY_AT_DESK) || (row && permissions.has(REPORT))) return 'desk';
    const student = (await this.db.student.findFirst({ where: { id: studentId }, select: { id: true, userId: true } })) as { id: string; userId: string | null } | null;
    if (!student) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'This student does not exist in your school.' });
    if (student.userId === actor.userId) return 'portal';
    const link = await this.db.guardianLink.findFirst({ where: { userId: actor.userId, studentId }, select: { id: true } });
    if (link) return 'portal';
    throw fail(403, { code: 'NOT_YOUR_STUDENT', message: 'You can only pay for your own children.' });
  }

  private async findRequest(id: string): Promise<RequestRow> {
    const row = (await this.db.mobileMoneyRequest.findFirst({ where: { id }, select: REQUEST_SELECT })) as RequestRow | null;
    if (!row) throw fail(404, { code: 'MOMO_NOT_FOUND', message: 'This payment request does not exist in your school.' });
    return row;
  }

  private async accountRow(): Promise<AccountRow | null> {
    return (await this.db.mobileMoneyAccount.findFirst({
      select: { id: true, provider: true, environment: true, enabled: true, portal: true, sealedKeys: true, keyHint: true, updatedByName: true, updatedAt: true },
    })) as AccountRow | null;
  }

  private openKeys(row: AccountRow): ProviderAccount {
    const account: ProviderAccount = { environment: row.environment === 'production' ? 'production' : 'sandbox' };
    if (!row.sealedKeys) return account;
    const text = open(this.keys.key('momo'), row.sealedKeys);
    if (!text) throw new ProviderError('The saved keys cannot be read (was DATA_KEY changed?). Enter them again.');
    return { ...account, ...(JSON.parse(text) as Omit<ProviderAccount, 'environment'>) };
  }

  private callbackBase(): string | null {
    const base = this.config.get<string>('mobileMoney.publicApiUrl');
    return base ? `${base.replace(/\/+$/, '')}/public/mobile-money/callback` : null;
  }

  private callbackUrl(slug: string, reference: string): string | null {
    const base = this.callbackBase();
    return base && slug ? `${base}/${slug}/${reference}` : null;
  }

  private async views(rows: RequestRow[]): Promise<RequestView[]> {
    if (rows.length === 0) return [];
    const [students, payments] = await Promise.all([
      this.db.student.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.studentId))] } }, select: { id: true, firstName: true, lastName: true, matricule: true } }) as Promise<
        { id: string; firstName: string; lastName: string; matricule: string }[]
      >,
      this.db.payment.findMany({ where: { id: { in: rows.map((r) => r.paymentId).filter((x): x is string => Boolean(x)) } }, select: { id: true, receiptNumber: true } }) as Promise<
        { id: string; receiptNumber: string }[]
      >,
    ]);
    const s = new Map(students.map((x) => [x.id, x]));
    const p = new Map(payments.map((x) => [x.id, x.receiptNumber]));
    return rows.map((r) => {
      const st = s.get(r.studentId);
      return {
        id: r.id,
        student: { id: r.studentId, fullName: st ? `${st.lastName} ${st.firstName}` : '', matricule: st?.matricule ?? '' },
        amount: r.amount,
        operator: r.operator as Operator,
        operatorLabel: OPERATOR_LABEL[r.operator as Operator] ?? r.operator,
        payer: maskNumber(r.payerNumber),
        status: r.status as RequestStatus,
        failureReason: r.failureReason,
        transactionId: r.transactionId,
        requestedBy: r.requestedByName,
        requestedVia: r.requestedVia === 'desk' ? 'desk' : 'portal',
        createdAt: r.createdAt.toISOString(),
        expiresAt: new Date(r.createdAt.getTime() + EXPIRY_MINUTES * 60_000).toISOString(),
        completedAt: r.completedAt ? r.completedAt.toISOString() : null,
        receipt: r.paymentId && p.has(r.paymentId) ? { paymentId: r.paymentId, receiptNumber: p.get(r.paymentId)! } : null,
        simulated: r.provider === 'simulator',
        checkoutUrl: r.status === 'pending' ? r.checkoutUrl : null,
      };
    });
  }

  private async view(row: RequestRow): Promise<RequestView> {
    return (await this.views([row]))[0];
  }

  private requireSchool(): string {
    const id = currentTenantId();
    if (!id) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return id;
  }
}

/**
 * Billing cycles (FR-PL-02): what YESE charges each school for its plan, and
 * the periods an automatic run has to invoice.
 *
 * A school is billed monthly, quarterly or yearly (a year costs ten months).
 * Periods start on the same day of the month, at most the 28th so that a
 * period never drifts (a school first billed on 31 January is billed on the
 * 28th of each month). A school's `billedUntil` is the first day not yet
 * invoiced; the run invoices every period that has started by today, at most
 * twelve at once.
 *
 * Periods with nothing to pay (trial plan, price 0) or while the school is
 * suspended are passed over without an invoice. No proration: a plan change
 * counts from the next period.
 */
import type { Problem } from './platform-rules';

export const BILLING_CYCLES = ['monthly', 'quarterly', 'yearly'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export const CYCLE: Record<BillingCycle, { name: string; months: number; charged: number }> = {
  monthly: { name: 'Monthly', months: 1, charged: 1 },
  quarterly: { name: 'Quarterly', months: 3, charged: 3 },
  yearly: { name: 'Yearly', months: 12, charged: 10 },
};

/** Monthly price of each plan, in XAF; custom: set per school. */
export const PLAN_PRICE: Record<string, number | null> = {
  trial: 0,
  starter: 25_000,
  standard: 50_000,
  premium: 100_000,
  custom: null,
};

export const CURRENCY = 'XAF';
export const PAYMENT_DAYS = 14;
export const MAX_CATCH_UP = 12;
export const MAX_PRICE = 10_000_000;

const DAY = 86_400_000;

/** Today's date at 00:00 UTC. */
export const dayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export const addDays = (d: Date, days: number) => new Date(dayOf(d).getTime() + days * DAY);

/** The same day `months` later; days 29 to 31 are never used as period starts, so no clamping is needed. */
export function addMonths(d: Date, months: number): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, d.getUTCDate()));
}

/** Where a school's first period starts: today, or the 28th if today is later in the month. */
export function firstStart(today: Date): Date {
  const t = dayOf(today);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(t.getUTCDate(), 28)));
}

/** The monthly price a school pays: its own when set, otherwise its plan's (null: not set). */
export function monthlyPrice(plan: string, own: number | null | undefined): number | null {
  if (own !== null && own !== undefined) return own;
  return plan in PLAN_PRICE ? PLAN_PRICE[plan] : PLAN_PRICE.standard;
}

export function cycleOf(value: string | null | undefined): BillingCycle {
  return (BILLING_CYCLES as readonly string[]).includes(value ?? '') ? (value as BillingCycle) : 'monthly';
}

/** What one period costs. */
export const periodAmount = (monthly: number, cycle: BillingCycle) => monthly * CYCLE[cycle].charged;

export interface Period {
  start: Date;
  /** first day of the next period */
  end: Date;
}

/** The periods that have started by `today` and are not invoiced yet (oldest first, at most MAX_CATCH_UP). */
export function periodsDue(billedUntil: Date | null | undefined, today: Date, cycle: BillingCycle): Period[] {
  const t = dayOf(today);
  let start = billedUntil ? dayOf(billedUntil) : firstStart(t);
  const out: Period[] = [];
  while (start.getTime() <= t.getTime() && out.length < MAX_CATCH_UP) {
    const end = addMonths(start, CYCLE[cycle].months);
    out.push({ start, end });
    start = end;
  }
  return out;
}

export const dueDate = (periodStart: Date) => addDays(periodStart, PAYMENT_DAYS);

/** YESE-2026-00042 */
export const invoiceNumber = (year: number, seq: number) => `YESE-${year}-${String(seq).padStart(5, '0')}`;

/** The sequence number of an invoice number, 0 when it is not one. */
export function invoiceSeq(number: string): number {
  const m = /^YESE-\d{4}-(\d+)$/.exec(number);
  return m ? Number(m[1]) : 0;
}

export type InvoiceStatus = 'open' | 'paid' | 'void';

export const isOverdue = (inv: { status: string; dueOn: Date }, today: Date) => inv.status === 'open' && dayOf(today).getTime() > dayOf(inv.dueOn).getTime();

/** A school's billing settings: a known cycle, and a price that is a whole number of XAF (null: the plan's). */
export function checkBillingSettings(cycle: string, price: number | null | undefined): Problem | null {
  if (!(BILLING_CYCLES as readonly string[]).includes(cycle)) return { code: 'CYCLE_INVALID', message: 'Choose monthly, quarterly or yearly billing.' };
  if (price !== null && price !== undefined && (!Number.isInteger(price) || price < 0 || price > MAX_PRICE)) {
    return { code: 'PRICE_INVALID', message: `A monthly price is a whole number of francs from 0 to ${MAX_PRICE.toLocaleString('en-GB')}, or empty for the plan's price.` };
  }
  return null;
}

/** Marking an invoice paid: it must be open, with the payment's reference. */
export function checkSettle(status: string, reference: string): Problem | null {
  if (status !== 'open') return { code: 'INVOICE_NOT_OPEN', message: status === 'paid' ? 'This invoice is already paid.' : 'This invoice was voided.' };
  const r = reference.trim();
  if (r.length < 3 || r.length > 80) return { code: 'REFERENCE_REQUIRED', message: 'Give the payment reference (bank transfer, Mobile Money transaction…), 3 to 80 characters.' };
  return null;
}

/** Voiding: only an open invoice, with a reason; a paid invoice stays as it is. */
export function checkVoid(status: string, reason: string): Problem | null {
  if (status === 'paid') return { code: 'INVOICE_PAID', message: 'A paid invoice cannot be voided.' };
  if (status !== 'open') return { code: 'INVOICE_NOT_OPEN', message: 'This invoice was already voided.' };
  if (reason.trim().length < 10) return { code: 'REASON_REQUIRED', message: 'Give the reason for voiding (at least 10 characters).' };
  return null;
}

// ------------------------------------------------------------ automatic suspension

/** An invoice still open this many days after its due date suspends the school (unless exempted). */
export const SUSPEND_AFTER_DAYS = 30;
/** After the Super Admin reactivates a school suspended for non-payment, it is not suspended again for this long. */
export const SUSPENSION_PAUSE_DAYS = 14;

/** The day from which an unpaid invoice suspends the school. */
export const suspendsOn = (dueOn: Date) => addDays(dueOn, SUSPEND_AFTER_DAYS);

/** The open invoices that suspend the school today. */
export function suspendingInvoices<T extends { status: string; dueOn: Date }>(invoices: T[], today: Date): T[] {
  const t = dayOf(today).getTime();
  return invoices.filter((i) => i.status === 'open' && t >= suspendsOn(i.dueOn).getTime());
}

/** The earliest day an open invoice will suspend the school (null: none open). */
export function nextSuspension(invoices: { status: string; dueOn: Date }[]): Date | null {
  const days = invoices.filter((i) => i.status === 'open').map((i) => suspendsOn(i.dueOn).getTime());
  return days.length ? new Date(Math.min(...days)) : null;
}

/** Whether billing may suspend this school today: an active school, not exempted, not within a pause. */
export function maySuspend(t: { status: string; autoSuspend: boolean; autoSuspendPausedUntil: Date | null }, today: Date): boolean {
  if (t.status !== 'active' || !t.autoSuspend) return false;
  return !t.autoSuspendPausedUntil || dayOf(today).getTime() > dayOf(t.autoSuspendPausedUntil).getTime();
}

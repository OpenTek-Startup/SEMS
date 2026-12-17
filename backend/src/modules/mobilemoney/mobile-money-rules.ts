/**
 * Online payment rules (SRS FR-FN-02/03), with no database: payer numbers,
 * the ways to pay (MTN Mobile Money, Orange Money, a bank card), limits and
 * how a request moves from one status to the next.
 */

export const OPERATORS = ['mtn', 'orange', 'card'] as const;
export type Operator = (typeof OPERATORS)[number];
export const OPERATOR_LABEL: Record<Operator, string> = { mtn: 'MTN Mobile Money', orange: 'Orange Money', card: 'Bank card' };

/** A card is paid on the gateway's own secure page: YESE never sees the card number. */
export const isCard = (operator: string) => operator === 'card';
/** How the receipt records it. */
export const paymentMethodOf = (operator: string): 'card' | 'mobile_money' => (isCard(operator) ? 'card' : 'mobile_money');
/** What the payer chose on the card page (simulator only). */
export const CARD_OUTCOMES = ['approved', 'declined', 'cancelled'] as const;
export type CardOutcome = (typeof CARD_OUTCOMES)[number];

export const PROVIDERS = ['simulator', 'mtn_momo'] as const;
export type ProviderCode = (typeof PROVIDERS)[number];
/** What each provider can charge. The simulator takes all three; a real Orange or card gateway is added as a provider. */
export const PROVIDER_OPERATORS: Record<ProviderCode, readonly Operator[]> = { simulator: ['mtn', 'orange', 'card'], mtn_momo: ['mtn'] };

/** The ways to pay offered on a form: a card only by the parent or student (at the desk the bursar records a card payment directly). */
export function operatorsFor(provider: ProviderCode, via: 'portal' | 'desk'): Operator[] {
  return PROVIDER_OPERATORS[provider].filter((o) => via === 'portal' || !isCard(o));
}

export const STATUSES = ['pending', 'successful', 'failed', 'expired'] as const;
export type RequestStatus = (typeof STATUSES)[number];

/** A request the payer has not approved within this time is expired. */
export const EXPIRY_MINUTES = 15;
/** One transaction may not exceed this (operators' own ceiling). */
export const MOMO_MAX = 1_000_000;
export const MOMO_MIN = 100;

export interface Problem {
  code: string;
  message: string;
}

/**
 * A Cameroonian mobile number as the operators want it: 237 then 9 digits
 * starting with 6 ("+237 677 12 34 56", "677123456" → "237677123456").
 */
export function payerNumber(raw: string): string | null {
  const digits = raw.replace(/[\s().-]/g, '').replace(/^\+/, '').replace(/^00/, '');
  if (!/^\d+$/.test(digits)) return null;
  const local = digits.length === 12 && digits.startsWith('237') ? digits.slice(3) : digits;
  return /^6\d{8}$/.test(local) ? `237${local}` : null;
}

/**
 * The operator a number most likely belongs to, by its prefix: a suggestion
 * only (numbers move between operators), the payer confirms it.
 */
export function guessOperator(number: string): Operator | null {
  const local = number.startsWith('237') ? number.slice(3) : number;
  const p2 = local.slice(0, 2);
  const p3 = Number(local.slice(0, 3));
  if (p2 === '67' || (p3 >= 650 && p3 <= 654) || (p3 >= 680 && p3 <= 684)) return 'mtn';
  if (p2 === '69' || (p3 >= 655 && p3 <= 659) || (p3 >= 640 && p3 <= 649)) return 'orange';
  return null;
}

/** "677 •• •• 56": enough for the payer and the bursar to recognise it ("Bank card" for a card). */
export function maskNumber(number: string | null): string {
  if (!number) return 'Bank card';
  const local = number.startsWith('237') ? number.slice(3) : number;
  return `${local.slice(0, 3)} •• •• ${local.slice(-2)}`;
}

/** Checks a new request; `balance` is what the student still owes. */
export function checkRequest(input: { amount: number; balance: number; phone?: string; operator: string; provider: ProviderCode; via?: 'portal' | 'desk' }): { ok: true; number: string | null } | { ok: false; problem: Problem } {
  const { amount, balance } = input;
  if (!Number.isInteger(amount) || amount < MOMO_MIN || amount > MOMO_MAX) {
    return { ok: false, problem: { code: 'MOMO_AMOUNT', message: `A Mobile Money payment is between ${MOMO_MIN} and ${MOMO_MAX.toLocaleString('en')} francs.` } };
  }
  if (balance <= 0) return { ok: false, problem: { code: 'NOTHING_OWED', message: 'This student owes nothing for the year.' } };
  if (amount > balance) return { ok: false, problem: { code: 'OVERPAYMENT', message: `The amount is more than what is still owed (${balance} francs).` } };
  if (!(OPERATORS as readonly string[]).includes(input.operator)) {
    return { ok: false, problem: { code: 'MOMO_OPERATOR', message: 'Choose MTN Mobile Money, Orange Money or a bank card.' } };
  }
  if (!PROVIDER_OPERATORS[input.provider].includes(input.operator as Operator)) {
    return { ok: false, problem: { code: 'MOMO_OPERATOR', message: `The school does not take ${OPERATOR_LABEL[input.operator as Operator]} online yet.` } };
  }
  if (isCard(input.operator)) {
    if (input.via === 'desk') {
      return { ok: false, problem: { code: 'CARD_PORTAL_ONLY', message: 'At the desk, record a card payment under Record a payment. Online card payments are made by the parent or the student.' } };
    }
    return { ok: true, number: null };
  }
  const number = payerNumber(input.phone ?? '');
  if (!number) return { ok: false, problem: { code: 'MOMO_NUMBER', message: 'Enter a Cameroonian mobile number, such as 677 12 34 56.' } };
  return { ok: true, number };
}

/** What the provider says about a request. */
export type ProviderStatus = 'pending' | 'successful' | 'failed';

/**
 * The next status of a request. Successful and failed are final. A pending
 * request past its expiry becomes expired; an expired one the provider later
 * reports as paid becomes successful, because the money was taken.
 */
export function nextStatus(current: RequestStatus, reported: ProviderStatus, expired: boolean): RequestStatus {
  if (current === 'successful' || current === 'failed') return current;
  if (reported === 'successful') return 'successful';
  if (current === 'expired') return 'expired';
  if (reported === 'failed') return 'failed';
  return expired ? 'expired' : 'pending';
}

export function isExpired(createdAt: Date, now: Date): boolean {
  return now.getTime() - createdAt.getTime() > EXPIRY_MINUTES * 60_000;
}

/** How long a request is still checked with the provider after it was made (late approvals). */
export const RECHECK_HOURS = 24;

/** Whether the provider should be asked again about a request. */
export function needsCheck(status: RequestStatus, createdAt: Date, now: Date): boolean {
  if (status === 'pending') return true;
  return status === 'expired' && now.getTime() - createdAt.getTime() < RECHECK_HOURS * 3_600_000;
}

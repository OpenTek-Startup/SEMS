import type { Problem } from '../academic/academic-rules';

/**
 * Pure rules of notifications (SRS FR-CM-03): what is sent, to whom, and
 * through which channel. Every notification lands in the person's in-app
 * list (the bell). High-priority ones (emergency notices, absence alerts,
 * fee reminders) also go out by WhatsApp first, then SMS, then email: the
 * next channel is tried only when the one before fails or cannot be used.
 */

export const CHANNELS = ['whatsapp', 'sms', 'email'] as const;
export type Channel = (typeof CHANNELS)[number];

export const CATEGORIES = ['emergency', 'absence', 'fee_reminder', 'general'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_NAMES: Record<Category, string> = {
  emergency: 'Emergency notice',
  absence: 'Absence alert',
  fee_reminder: 'Fee reminder',
  general: 'Announcement',
};

/** Only these leave the platform (WhatsApp, SMS, email); the rest stay in the app. */
export const isHighPriority = (c: Category) => c !== 'general';

export const AUDIENCES = ['everyone', 'staff', 'parents'] as const;
export type Audience = (typeof AUDIENCES)[number];

export interface Contact {
  /** digits with the country code, e.g. 237677123456; null when unknown or not usable */
  phone: string | null;
  email: string | null;
}

/**
 * A phone number as WhatsApp and SMS gateways want it: digits only, with the
 * country code. Cameroon numbers typed without it (6xx xx xx xx, 2xx xx xx xx)
 * get 237. Anything that does not look like a phone number gives null.
 */
export function normalisePhone(raw: string | null | undefined, country = '237'): string | null {
  if (!raw) return null;
  let digits = raw.replace(/[\s().-]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (/^[26]\d{8}$/.test(digits)) digits = country + digits;
  if (!/^\d{8,15}$/.test(digits)) return null;
  return digits;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const normaliseEmail = (raw: string | null | undefined) => {
  const e = (raw ?? '').trim().toLowerCase();
  return EMAIL.test(e) ? e : null;
};

/** The channels to try, in order, for this person: only those that are set up and that the person can be reached on. */
export function channelsFor(contact: Contact, configured: ReadonlySet<Channel>): Channel[] {
  return CHANNELS.filter((c) => configured.has(c) && (c === 'email' ? Boolean(contact.email) : Boolean(contact.phone)));
}

export interface Attempt {
  channel: Channel;
  ok: boolean;
  error: string | null;
}

export interface Outcome {
  /** sent: one channel worked; failed: every channel tried failed; in_app: no channel could be tried */
  status: 'sent' | 'failed' | 'in_app';
  channel: Channel | null;
  attempts: Attempt[];
}

/** Tries each channel in turn until one works (the fallback of FR-CM-03). */
export async function dispatch(channels: readonly Channel[], send: (channel: Channel) => Promise<void>): Promise<Outcome> {
  const attempts: Attempt[] = [];
  for (const channel of channels) {
    try {
      await send(channel);
      attempts.push({ channel, ok: true, error: null });
      return { status: 'sent', channel, attempts };
    } catch (e) {
      attempts.push({ channel, ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
    }
  }
  return { status: attempts.length ? 'failed' : 'in_app', channel: null, attempts };
}

/** "+237 6•• •• •• 56", "ma•••@mail.cm": enough to recognise, not to copy. */
export function maskAddress(channel: Channel, address: string): string {
  if (channel === 'email') {
    const [user, domain] = address.split('@');
    return `${user.slice(0, 2)}•••@${domain ?? ''}`;
  }
  return `+${address.slice(0, 3)} ${address.slice(3, 4)}•• •• •• ${address.slice(-2)}`;
}

export function checkNotice(input: { title: string; body: string }): { ok: true; title: string; body: string } | { ok: false; problem: Problem } {
  const title = (input.title ?? '').trim().replace(/\s+/g, ' ');
  const body = (input.body ?? '').replace(/\r\n/g, '\n').trim();
  if (title.length < 3 || title.length > 120) return { ok: false, problem: { code: 'TITLE_INVALID', message: 'Give the notice a title (3 to 120 characters).' } };
  if (body.length < 3 || body.length > 1000) return { ok: false, problem: { code: 'BODY_INVALID', message: 'Write the notice (3 to 1000 characters). SMS and WhatsApp messages should stay short.' } };
  return { ok: true, title, body };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const longDay = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
const money = (n: number) => `${new Intl.NumberFormat('fr-FR').format(n).replace(/ | /g, ' ')} FCFA`;

/** The words of an absence alert. */
export function absenceText(school: string, student: string, day: string, section: string | null) {
  return {
    title: `${student} was absent`,
    body: `${school}: ${student}${section ? ` (${section})` : ''} was marked absent on ${longDay(day)}. Please contact the school if you were not aware.`,
  };
}

/** The words of a fee reminder. */
export function feeText(school: string, student: string, overdue: number, balance: number) {
  return {
    title: `School fees for ${student}`,
    body: `${school}: ${money(overdue)} of ${student}'s school fees is past its due date (balance for the year: ${money(balance)}). Please pay at the bursary or by mobile money.`,
  };
}

/** What goes out by WhatsApp, SMS and email: the title, then the text. */
export const outgoing = (title: string, body: string) => `${title}\n${body}`;

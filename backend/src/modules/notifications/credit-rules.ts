/**
 * Message credits (SRS FR-PL-04), with no database. WhatsApp and SMS cost
 * the platform money, so each school holds a credit balance, topped up by
 * the Super Admin; e-mail is free. A paid channel is tried only while the
 * school has credit; otherwise the message falls back to the next channel.
 */
import type { Channel } from './notifications-rules';

export interface Problem {
  code: string;
  message: string;
}

/** Credits one message costs on each channel. */
export const CREDIT_COST: Record<Channel, number> = { whatsapp: 1, sms: 1, email: 0 };
/** Below this the school is warned. */
export const LOW_CREDIT = 50;
/** What every new school starts with, so its first alerts reach phones. */
export const OPENING_CREDITS = 500;
export const MAX_MOVEMENT = 1_000_000;

export const NO_CREDIT = 'No message credit left: ask YESE support to top up.';

/** Whether a channel can be used with this balance. */
export const affordable = (channel: Channel, balance: number) => balance >= CREDIT_COST[channel];

/**
 * A movement the Super Admin records: a top-up (more credit, with the
 * payment's reference) or an adjustment (a correction, either way, with a
 * reason). A balance never goes below zero by an adjustment.
 */
export function checkMovement(input: { kind: string; amount: number; reference?: string | null; note?: string | null }, balance: number):
  | { ok: true; value: { kind: 'top_up' | 'adjustment'; amount: number; reference: string | null; note: string | null } }
  | { ok: false; problem: Problem } {
  const bad = (code: string, message: string) => ({ ok: false as const, problem: { code, message } });
  const reference = (input.reference ?? '').trim() || null;
  const note = (input.note ?? '').trim() || null;
  if (!Number.isInteger(input.amount) || input.amount === 0 || Math.abs(input.amount) > MAX_MOVEMENT) {
    return bad('CREDIT_AMOUNT', `An amount is a whole number of credits, not zero, at most ${MAX_MOVEMENT.toLocaleString('en-GB')}.`);
  }
  if (reference && reference.length > 80) return bad('CREDIT_INVALID', 'The reference has at most 80 characters.');
  if (note && note.length > 300) return bad('CREDIT_INVALID', 'The note has at most 300 characters.');
  if (input.kind === 'top_up') {
    if (input.amount < 0) return bad('CREDIT_AMOUNT', 'A top-up adds credit: use an adjustment to take some away.');
    if (!reference) return bad('CREDIT_REFERENCE', "Give the top-up's payment reference (receipt or transaction number).");
    return { ok: true, value: { kind: 'top_up', amount: input.amount, reference, note } };
  }
  if (input.kind === 'adjustment') {
    if (!note || note.length < 10) return bad('CREDIT_REASON', 'Say why the balance is corrected (at least 10 characters).');
    if (balance + input.amount < 0) return bad('CREDIT_AMOUNT', `The school has ${balance} credits: it cannot go below zero.`);
    return { ok: true, value: { kind: 'adjustment', amount: input.amount, reference, note } };
  }
  return bad('CREDIT_INVALID', 'A movement is a top-up or an adjustment.');
}

/** Credits used by a send, per channel, from the channels that delivered. */
export function usage(channelsUsed: readonly (Channel | null)[]): { total: number; whatsapp: number; sms: number } {
  const whatsapp = channelsUsed.filter((c) => c === 'whatsapp').length;
  const sms = channelsUsed.filter((c) => c === 'sms').length;
  return { total: whatsapp * CREDIT_COST.whatsapp + sms * CREDIT_COST.sms, whatsapp, sms };
}

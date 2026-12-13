import type { MobileMoneyProvider, StatusReport } from './provider';

/** Seconds the simulated payer takes to approve. */
export const SIMULATED_APPROVAL_SECONDS = 5;

/**
 * A pretend provider for demonstrations and tests: no money moves. The payer
 * "approves" a few seconds after the request, except numbers ending in 00
 * (the payer declines) and in 99 (the payer never answers: it expires).
 * Only available when MOBILE_MONEY_SIMULATOR=true.
 */
export class SimulatorProvider implements MobileMoneyProvider {
  readonly code = 'simulator' as const;

  async request() {
    return { accepted: true as const };
  }

  async status(_account: unknown, reference: string, createdAt: Date, number: string, now = new Date()): Promise<StatusReport> {
    if (number.endsWith('00')) return { status: 'failed', reason: 'The payer declined.' };
    if (number.endsWith('99')) return { status: 'pending' };
    if (now.getTime() - createdAt.getTime() < SIMULATED_APPROVAL_SECONDS * 1000) return { status: 'pending' };
    return { status: 'successful', transactionId: `SIM${reference.replace(/-/g, '').slice(0, 10).toUpperCase()}` };
  }
}

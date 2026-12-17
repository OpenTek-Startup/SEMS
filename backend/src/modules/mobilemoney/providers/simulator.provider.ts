import type { MobileMoneyProvider, StatusContext, StatusReport } from './provider';

/** Seconds the simulated payer takes to approve. */
export const SIMULATED_APPROVAL_SECONDS = 5;

/**
 * A pretend provider for demonstrations and tests: no money moves. Only
 * available when MOBILE_MONEY_SIMULATOR=true.
 *  - MTN and Orange Money: the payer "approves" a few seconds after the
 *    request, except numbers ending in 00 (the payer declines) and in 99 (the
 *    payer never answers: it expires).
 *  - Bank card: the portal shows a simulated card page instead of a real
 *    gateway's; the payer's choice there (approved, declined, cancelled) is
 *    what the simulator reports.
 */
export class SimulatorProvider implements MobileMoneyProvider {
  readonly code = 'simulator' as const;

  async request() {
    // A real card gateway returns the address of its payment page; the simulated page is part of the portal.
    return { accepted: true as const, checkoutUrl: null };
  }

  async status(_account: unknown, reference: string, createdAt: Date, number: string | null, context?: StatusContext, now = new Date()): Promise<StatusReport> {
    const code = reference.replace(/-/g, '').slice(0, 10).toUpperCase();
    if (context?.operator === 'card') {
      if (context.simulatedOutcome === 'approved') return { status: 'successful', transactionId: `SIMCARD${code}` };
      if (context.simulatedOutcome === 'declined') return { status: 'failed', reason: 'The card was declined.' };
      if (context.simulatedOutcome === 'cancelled') return { status: 'failed', reason: 'The payer cancelled the card payment.' };
      return { status: 'pending' };
    }
    const n = number ?? '';
    if (n.endsWith('00')) return { status: 'failed', reason: 'The payer declined.' };
    if (n.endsWith('99')) return { status: 'pending' };
    if (now.getTime() - createdAt.getTime() < SIMULATED_APPROVAL_SECONDS * 1000) return { status: 'pending' };
    return { status: 'successful', transactionId: `SIM${code}` };
  }
}

import type { MobileMoneyProvider, PayRequest, ProviderAccount, StatusReport } from './provider';
import { ProviderError } from './provider';

const BASE = { sandbox: 'https://sandbox.momodeveloper.mtn.com', production: 'https://proxy.momoapi.mtn.com' } as const;
/** X-Target-Environment: the MTN sandbox, or MTN Cameroon. */
const TARGET = { sandbox: 'sandbox', production: 'mtncameroon' } as const;
/** The sandbox only takes euros; real payments in Cameroon are in francs. */
const CURRENCY = { sandbox: 'EUR', production: 'XAF' } as const;
const TIMEOUT_MS = 15_000;

type Fetch = typeof fetch;

/**
 * MTN Mobile Money, Collections API ("request to pay"). The school's API user
 * and key get a short-lived token; the request carries our reference as
 * X-Reference-Id, so sending it twice never charges twice. The status is
 * always read from MTN: a callback only says "look again".
 */
export class MtnMomoProvider implements MobileMoneyProvider {
  readonly code = 'mtn_momo' as const;
  private readonly tokens = new Map<string, { token: string; until: number }>();

  constructor(private readonly http: Fetch = fetch) {}

  async request(account: ProviderAccount, pay: PayRequest) {
    if (!pay.number) return { accepted: false as const, reason: 'MTN Mobile Money needs a phone number.' };
    const env = account.environment;
    const headers: Record<string, string> = {
      ...(await this.auth(account)),
      'X-Reference-Id': pay.reference,
      'X-Target-Environment': TARGET[env],
      'Content-Type': 'application/json',
    };
    // The sandbox refuses callback addresses it cannot reach; production gets ours.
    if (pay.callbackUrl && env === 'production') headers['X-Callback-Url'] = pay.callbackUrl;
    const res = await this.call(`${BASE[env]}/collection/v1_0/requesttopay`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        amount: String(pay.amount),
        currency: CURRENCY[env],
        externalId: pay.externalId,
        payer: { partyIdType: 'MSISDN', partyId: pay.number },
        payerMessage: pay.payerMessage.slice(0, 160),
        payeeNote: pay.externalId,
      }),
    });
    if (res.status === 202) return { accepted: true as const };
    // 409: this reference was already sent; MTN keeps the first one.
    if (res.status === 409) return { accepted: true as const };
    if (res.status === 400) return { accepted: false as const, reason: 'MTN refused the request (number or amount).' };
    throw new ProviderError(`MTN answered ${res.status} to the payment request.`);
  }

  async status(account: ProviderAccount, reference: string): Promise<StatusReport> {
    const env = account.environment;
    const res = await this.call(`${BASE[env]}/collection/v1_0/requesttopay/${reference}`, {
      method: 'GET',
      headers: { ...(await this.auth(account)), 'X-Target-Environment': TARGET[env] },
    });
    if (res.status === 404) return { status: 'pending' }; // not registered yet
    if (!res.ok) throw new ProviderError(`MTN answered ${res.status} to the status check.`);
    const body = (await res.json()) as { status?: string; financialTransactionId?: string; reason?: string | { message?: string } };
    const reason = typeof body.reason === 'string' ? body.reason : body.reason?.message;
    switch ((body.status ?? '').toUpperCase()) {
      case 'SUCCESSFUL':
        return { status: 'successful', transactionId: body.financialTransactionId };
      case 'FAILED':
      case 'REJECTED':
      case 'TIMEOUT':
        return { status: 'failed', reason: reason ? humanReason(reason) : 'The payment did not go through.' };
      default:
        return { status: 'pending' };
    }
  }

  private async auth(account: ProviderAccount): Promise<Record<string, string>> {
    const { apiUser, apiKey, subscriptionKey } = account;
    if (!apiUser || !apiKey || !subscriptionKey) throw new ProviderError('The school has not finished setting up MTN Mobile Money.');
    const key = `${account.environment}:${apiUser}`;
    const cached = this.tokens.get(key);
    if (!cached || cached.until < Date.now() + 60_000) {
      const res = await this.call(`${BASE[account.environment]}/collection/token/`, {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${apiUser}:${apiKey}`).toString('base64')}`, 'Ocp-Apim-Subscription-Key': subscriptionKey },
      });
      if (!res.ok) throw new ProviderError(res.status === 401 ? 'MTN refused the school\'s API user or key.' : `MTN answered ${res.status} to the sign-in.`);
      const body = (await res.json()) as { access_token: string; expires_in: number };
      this.tokens.set(key, { token: body.access_token, until: Date.now() + body.expires_in * 1000 });
    }
    return { Authorization: `Bearer ${this.tokens.get(key)!.token}`, 'Ocp-Apim-Subscription-Key': subscriptionKey };
  }

  private async call(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.http(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new ProviderError('MTN Mobile Money could not be reached. Try again in a moment.');
    }
  }
}

/** MTN's reason codes in words a parent understands. */
export function humanReason(code: string): string {
  const map: Record<string, string> = {
    APPROVAL_REJECTED: 'The payer declined.',
    NOT_ENOUGH_FUNDS: 'Not enough money on the Mobile Money account.',
    PAYER_LIMIT_REACHED: 'The payer has reached their Mobile Money limit.',
    PAYER_NOT_FOUND: 'This number has no MTN Mobile Money account.',
    EXPIRED: 'The payer did not approve in time.',
    TRANSACTION_CANCELED: 'The payment was cancelled.',
    INTERNAL_PROCESSING_ERROR: 'MTN could not complete the payment.',
  };
  return map[code] ?? 'The payment did not go through.';
}

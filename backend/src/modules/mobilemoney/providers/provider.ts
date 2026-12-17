import type { CardOutcome, Operator, ProviderCode, ProviderStatus } from '../mobile-money-rules';

/** A school's account with a provider, opened from its sealed form only when used. */
export interface ProviderAccount {
  environment: 'sandbox' | 'production';
  /** MTN MoMo: API user, API key and the Collections subscription key */
  apiUser?: string;
  apiKey?: string;
  subscriptionKey?: string;
}

export interface PayRequest {
  /** our reference (a UUID): the provider's idempotency key, and in the callback URL */
  reference: string;
  amount: number;
  /** 2376XXXXXXXX; null for a card */
  number: string | null;
  operator: Operator;
  /** shown on the payer's phone */
  payerMessage: string;
  /** e.g. the student's matricule, for the school's statement */
  externalId: string;
  /** where the provider calls back; null when the API has no public address */
  callbackUrl: string | null;
}

export interface StatusReport {
  status: ProviderStatus;
  /** the operator's transaction id, on the receipt */
  transactionId?: string;
  reason?: string;
}

/** What else a provider may need to read a request's status. */
export interface StatusContext {
  operator: Operator;
  /** simulator only: what the payer chose on the simulated card page */
  simulatedOutcome?: CardOutcome | null;
}

/**
 * One online payment provider (Mobile Money, Orange Money, a card gateway or
 * an aggregator offering several). `request` asks the payer to approve: on
 * the phone, or, for a card, on the gateway's own secure page (checkoutUrl,
 * where the card number is typed: YESE never sees it). `status` says where
 * it stands. Both may throw ProviderError: the request then stays as it is
 * and is asked about again later.
 */
export interface MobileMoneyProvider {
  readonly code: ProviderCode;
  request(account: ProviderAccount, pay: PayRequest, createdAt: Date): Promise<{ accepted: true; checkoutUrl?: string | null } | { accepted: false; reason: string }>;
  status(account: ProviderAccount, reference: string, createdAt: Date, number: string | null, context?: StatusContext): Promise<StatusReport>;
}

/** The provider could not be reached or refused us (not the payer's doing). */
export class ProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderError';
  }
}

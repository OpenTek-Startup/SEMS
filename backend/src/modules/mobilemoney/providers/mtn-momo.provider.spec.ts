import { humanReason, MtnMomoProvider } from './mtn-momo.provider';
import { ProviderError } from './provider';

type Call = { url: string; init: RequestInit };

function fakeMtn(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  const http = (async (url: string, init: RequestInit) => {
    const call = { url, init };
    calls.push(call);
    return answer(call);
  }) as unknown as typeof fetch;
  return { calls, http };
}

const account = { environment: 'sandbox' as const, apiUser: 'api-user-0001', apiKey: 'api-key-0001', subscriptionKey: 'sub-0001' };
const pay = { reference: '0b5a3f8e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', amount: 25000, number: '237677123456', operator: 'mtn' as const, payerMessage: 'Northfield fees', externalId: 'STU-1', callbackUrl: 'https://api.yese.app/api/public/mobile-money/callback/northfield/x' };
const token = () => new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 });

describe('MTN MoMo provider', () => {
  it('requests a payment with our reference as idempotency key, signing in once', async () => {
    const { calls, http } = fakeMtn((c) => (c.url.endsWith('/token/') ? token() : new Response(null, { status: 202 })));
    const mtn = new MtnMomoProvider(http);
    expect(await mtn.request(account, pay)).toEqual({ accepted: true });
    expect(await mtn.request(account, pay)).toEqual({ accepted: true });
    expect(calls.filter((c) => c.url.endsWith('/token/'))).toHaveLength(1);
    const req = calls.find((c) => c.url.endsWith('/requesttopay'))!;
    const headers = req.init.headers as Record<string, string>;
    expect(headers['X-Reference-Id']).toBe(pay.reference);
    expect(headers['X-Target-Environment']).toBe('sandbox');
    expect(headers['X-Callback-Url']).toBeUndefined(); // the sandbox cannot call us
    expect(JSON.parse(req.init.body as string)).toMatchObject({ amount: '25000', currency: 'EUR', payer: { partyIdType: 'MSISDN', partyId: '237677123456' } });
  });

  it('uses francs, MTN Cameroon and our callback in production', async () => {
    const { calls, http } = fakeMtn((c) => (c.url.endsWith('/token/') ? token() : new Response(null, { status: 202 })));
    await new MtnMomoProvider(http).request({ ...account, environment: 'production' }, pay);
    const req = calls.find((c) => c.url.endsWith('/requesttopay'))!;
    expect(req.url.startsWith('https://proxy.momoapi.mtn.com/')).toBe(true);
    expect((req.init.headers as Record<string, string>)['X-Target-Environment']).toBe('mtncameroon');
    expect((req.init.headers as Record<string, string>)['X-Callback-Url']).toBe(pay.callbackUrl);
    expect(JSON.parse(req.init.body as string).currency).toBe('XAF');
  });

  it('reads the status; reasons in plain words', async () => {
    let body: object = { status: 'SUCCESSFUL', financialTransactionId: '987' };
    const { http } = fakeMtn((c) => (c.url.endsWith('/token/') ? token() : new Response(JSON.stringify(body), { status: 200 })));
    const mtn = new MtnMomoProvider(http);
    expect(await mtn.status(account, pay.reference)).toEqual({ status: 'successful', transactionId: '987' });
    body = { status: 'FAILED', reason: 'NOT_ENOUGH_FUNDS' };
    expect(await mtn.status(account, pay.reference)).toEqual({ status: 'failed', reason: 'Not enough money on the Mobile Money account.' });
    body = { status: 'PENDING' };
    expect(await mtn.status(account, pay.reference)).toEqual({ status: 'pending' });
    expect(humanReason('SOMETHING_NEW')).toBe('The payment did not go through.');
  });

  it('refusals and outages are provider errors, a refused payer is not', async () => {
    const bad = fakeMtn(() => new Response(null, { status: 401 }));
    await expect(new MtnMomoProvider(bad.http).status(account, pay.reference)).rejects.toBeInstanceOf(ProviderError);
    const down = new MtnMomoProvider((async () => { throw new Error('ECONNRESET'); }) as unknown as typeof fetch);
    await expect(down.request(account, pay)).rejects.toBeInstanceOf(ProviderError);
    await expect(new MtnMomoProvider(bad.http).request({ environment: 'sandbox' }, pay)).rejects.toThrow('not finished setting up');
    const refused = fakeMtn((c) => (c.url.endsWith('/token/') ? token() : new Response(null, { status: 400 })));
    expect(await new MtnMomoProvider(refused.http).request(account, pay)).toEqual({ accepted: false, reason: 'MTN refused the request (number or amount).' });
  });
});

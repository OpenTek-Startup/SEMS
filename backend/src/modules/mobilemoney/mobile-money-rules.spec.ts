import { checkRequest, guessOperator, isExpired, maskNumber, needsCheck, nextStatus, operatorsFor, payerNumber, paymentMethodOf } from './mobile-money-rules';

describe('mobile money rules', () => {
  it('reads Cameroonian mobile numbers', () => {
    expect(payerNumber('+237 677 12 34 56')).toBe('237677123456');
    expect(payerNumber('677-123-456')).toBe('237677123456');
    expect(payerNumber('00237699112233')).toBe('237699112233');
    expect(payerNumber('222 23 45 67')).toBeNull(); // a landline
    expect(payerNumber('67712345')).toBeNull();
    expect(payerNumber('six seven seven')).toBeNull();
    expect(maskNumber('237677123456')).toBe('677 •• •• 56');
  });

  it('guesses the operator from the prefix', () => {
    expect(guessOperator('237677123456')).toBe('mtn');
    expect(guessOperator('651000000')).toBe('mtn');
    expect(guessOperator('237699112233')).toBe('orange');
    expect(guessOperator('656000000')).toBe('orange');
    expect(guessOperator('662000000')).toBeNull();
  });

  it('checks a request: amount, balance, number, operator', () => {
    const base = { amount: 25_000, balance: 60_000, phone: '677123456', operator: 'mtn', provider: 'mtn_momo' as const };
    expect(checkRequest(base)).toEqual({ ok: true, number: '237677123456' });
    expect(checkRequest({ ...base, amount: 50 })).toMatchObject({ ok: false, problem: { code: 'MOMO_AMOUNT' } });
    expect(checkRequest({ ...base, amount: 2_000_000, balance: 3_000_000 })).toMatchObject({ ok: false, problem: { code: 'MOMO_AMOUNT' } });
    expect(checkRequest({ ...base, amount: 25_000.5 })).toMatchObject({ ok: false, problem: { code: 'MOMO_AMOUNT' } });
    expect(checkRequest({ ...base, balance: 0 })).toMatchObject({ ok: false, problem: { code: 'NOTHING_OWED' } });
    expect(checkRequest({ ...base, amount: 70_000 })).toMatchObject({ ok: false, problem: { code: 'OVERPAYMENT' } });
    expect(checkRequest({ ...base, phone: '222234567' })).toMatchObject({ ok: false, problem: { code: 'MOMO_NUMBER' } });
    expect(checkRequest({ ...base, operator: 'orange' })).toMatchObject({ ok: false, problem: { code: 'MOMO_OPERATOR' } });
    expect(checkRequest({ ...base, operator: 'orange', provider: 'simulator' })).toMatchObject({ ok: true });
    expect(checkRequest({ ...base, operator: 'nexttel', provider: 'simulator' })).toMatchObject({ ok: false, problem: { code: 'MOMO_OPERATOR' } });
  });

  it('takes a bank card online (FR-FN-02): no phone number, from the portal only, through a provider that has cards', () => {
    const card = { amount: 25_000, balance: 60_000, operator: 'card', provider: 'simulator' as const };
    expect(checkRequest(card)).toEqual({ ok: true, number: null });
    expect(checkRequest({ ...card, phone: 'anything' })).toEqual({ ok: true, number: null });
    expect(checkRequest({ ...card, via: 'desk' })).toMatchObject({ ok: false, problem: { code: 'CARD_PORTAL_ONLY' } });
    expect(checkRequest({ ...card, provider: 'mtn_momo' })).toMatchObject({ ok: false, problem: { code: 'MOMO_OPERATOR' } });
    expect(checkRequest({ ...card, amount: 70_000 })).toMatchObject({ ok: false, problem: { code: 'OVERPAYMENT' } });
    expect(operatorsFor('simulator', 'portal')).toEqual(['mtn', 'orange', 'card']);
    expect(operatorsFor('simulator', 'desk')).toEqual(['mtn', 'orange']);
    expect(operatorsFor('mtn_momo', 'portal')).toEqual(['mtn']);
    expect(paymentMethodOf('card')).toBe('card');
    expect(paymentMethodOf('orange')).toBe('mobile_money');
    expect(maskNumber(null)).toBe('Bank card');
  });

  it('moves a request from status to status; a late approval still counts', () => {
    expect(nextStatus('pending', 'pending', false)).toBe('pending');
    expect(nextStatus('pending', 'pending', true)).toBe('expired');
    expect(nextStatus('pending', 'successful', true)).toBe('successful');
    expect(nextStatus('pending', 'failed', false)).toBe('failed');
    expect(nextStatus('expired', 'successful', true)).toBe('successful');
    expect(nextStatus('expired', 'failed', true)).toBe('expired');
    expect(nextStatus('successful', 'failed', false)).toBe('successful');
    expect(nextStatus('failed', 'successful', false)).toBe('failed');
  });

  it('knows when to ask the provider again', () => {
    const made = new Date('2026-12-12T10:00:00Z');
    expect(isExpired(made, new Date('2026-12-12T10:14:00Z'))).toBe(false);
    expect(isExpired(made, new Date('2026-12-12T10:16:00Z'))).toBe(true);
    expect(needsCheck('pending', made, new Date('2026-12-13T10:00:00Z'))).toBe(true);
    expect(needsCheck('expired', made, new Date('2026-12-12T20:00:00Z'))).toBe(true);
    expect(needsCheck('expired', made, new Date('2026-12-13T11:00:00Z'))).toBe(false);
    expect(needsCheck('successful', made, made)).toBe(false);
  });
});

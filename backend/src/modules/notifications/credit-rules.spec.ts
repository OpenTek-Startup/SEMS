import { affordable, checkMovement, usage } from './credit-rules';

describe('message credit rules', () => {
  it('a paid channel needs credit; e-mail is free', () => {
    expect(affordable('whatsapp', 1)).toBe(true);
    expect(affordable('sms', 0)).toBe(false);
    expect(affordable('email', 0)).toBe(true);
  });

  it('checks top-ups and adjustments', () => {
    expect(checkMovement({ kind: 'top_up', amount: 500, reference: ' MOMO-778812 ' }, 0)).toEqual({ ok: true, value: { kind: 'top_up', amount: 500, reference: 'MOMO-778812', note: null } });
    expect(checkMovement({ kind: 'top_up', amount: 500 }, 0)).toMatchObject({ ok: false, problem: { code: 'CREDIT_REFERENCE' } });
    expect(checkMovement({ kind: 'top_up', amount: -5, reference: 'x' }, 0)).toMatchObject({ ok: false, problem: { code: 'CREDIT_AMOUNT' } });
    expect(checkMovement({ kind: 'top_up', amount: 2.5, reference: 'x' }, 0)).toMatchObject({ ok: false, problem: { code: 'CREDIT_AMOUNT' } });
    expect(checkMovement({ kind: 'adjustment', amount: -20, note: 'Duplicate top-up of 3 Dec' }, 100)).toMatchObject({ ok: true, value: { kind: 'adjustment', amount: -20 } });
    expect(checkMovement({ kind: 'adjustment', amount: -20, note: 'oops' }, 100)).toMatchObject({ ok: false, problem: { code: 'CREDIT_REASON' } });
    expect(checkMovement({ kind: 'adjustment', amount: -200, note: 'Duplicate top-up of 3 Dec' }, 100)).toMatchObject({ ok: false, problem: { code: 'CREDIT_AMOUNT' } });
    expect(checkMovement({ kind: 'gift', amount: 5 }, 0)).toMatchObject({ ok: false, problem: { code: 'CREDIT_INVALID' } });
  });

  it('counts what a send used', () => {
    expect(usage(['whatsapp', 'sms', 'email', null, 'whatsapp'])).toEqual({ total: 3, whatsapp: 2, sms: 1 });
  });
});

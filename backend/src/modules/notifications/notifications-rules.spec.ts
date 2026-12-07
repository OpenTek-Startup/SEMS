import { absenceText, channelsFor, checkNotice, dispatch, feeText, maskAddress, normaliseEmail, normalisePhone, type Channel } from './notifications-rules';

describe('notification rules', () => {
  it('reads phone numbers and emails as people type them', () => {
    expect(normalisePhone('+237 677 12 34 56')).toBe('237677123456');
    expect(normalisePhone('677-12-34-56')).toBe('237677123456');
    expect(normalisePhone('00237 233 33 44 55')).toBe('237233334455');
    expect(normalisePhone('12')).toBeNull();
    expect(normalisePhone(null)).toBeNull();
    expect(normaliseEmail(' Mother@Mail.CM ')).toBe('mother@mail.cm');
    expect(normaliseEmail('nope')).toBeNull();
  });

  it('tries WhatsApp, then SMS, then email, only where the person can be reached', () => {
    const all = new Set<Channel>(['whatsapp', 'sms', 'email']);
    expect(channelsFor({ phone: '237677123456', email: 'a@b.cm' }, all)).toEqual(['whatsapp', 'sms', 'email']);
    expect(channelsFor({ phone: null, email: 'a@b.cm' }, all)).toEqual(['email']);
    expect(channelsFor({ phone: '237677123456', email: null }, new Set<Channel>(['sms', 'email']))).toEqual(['sms']);
    expect(channelsFor({ phone: null, email: null }, all)).toEqual([]);
  });

  it('falls back to the next channel when one fails', async () => {
    const tried: Channel[] = [];
    const outcome = await dispatch(['whatsapp', 'sms', 'email'], async (c) => {
      tried.push(c);
      if (c === 'whatsapp') throw new Error('template not approved');
    });
    expect(tried).toEqual(['whatsapp', 'sms']);
    expect(outcome).toEqual({
      status: 'sent',
      channel: 'sms',
      attempts: [
        { channel: 'whatsapp', ok: false, error: 'template not approved' },
        { channel: 'sms', ok: true, error: null },
      ],
    });
    expect(
      await dispatch(['sms'], async () => {
        throw new Error('no credit');
      }),
    ).toMatchObject({ status: 'failed', channel: null });
    expect(await dispatch([], async () => undefined)).toEqual({ status: 'in_app', channel: null, attempts: [] });
  });

  it('writes the messages and masks addresses', () => {
    expect(absenceText('Northfield', 'Ada Abena', '2026-12-07', 'Form 1 A').body).toBe(
      'Northfield: Ada Abena (Form 1 A) was marked absent on 7 December 2026. Please contact the school if you were not aware.',
    );
    expect(feeText('Northfield', 'Ada Abena', 50000, 125000).body).toContain('50 000 FCFA');
    expect(maskAddress('sms', '237677123456')).toBe('+237 6•• •• •• 56');
    expect(maskAddress('email', 'mother@mail.cm')).toBe('mo•••@mail.cm');
    expect(checkNotice({ title: '  School  closed ', body: 'Heavy rain: no classes today.' })).toEqual({ ok: true, title: 'School closed', body: 'Heavy rain: no classes today.' });
    expect(checkNotice({ title: 'x', body: 'y' })).toMatchObject({ ok: false });
  });
});

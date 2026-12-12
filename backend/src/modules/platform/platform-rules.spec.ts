import { isReadMethod } from '../../core/auth/auth-rules';
import { checkQuota, checkSlug, checkSupportRequest, cleanText, normalizeSlug, permissionIdsFor, resolvePlan, slugFromName } from './platform-rules';

describe('platform rules', () => {
  it('normalizes and accepts good school codes', () => {
    expect(normalizeSlug('  Hillside-College ')).toBe('hillside-college');
    expect(checkSlug('hillside')).toBeNull();
    expect(checkSlug('gbhs-buea-2')).toBeNull();
  });

  it('refuses bad school codes with a clear reason', () => {
    expect(checkSlug('ab')?.code).toBe('SLUG_INVALID');
    expect(checkSlug('a'.repeat(41))?.code).toBe('SLUG_INVALID');
    expect(checkSlug('hill side')?.code).toBe('SLUG_INVALID');
    expect(checkSlug('Hillside')?.code).toBe('SLUG_INVALID');
    expect(checkSlug('-hillside')?.code).toBe('SLUG_INVALID');
    expect(checkSlug('hill--side')?.code).toBe('SLUG_INVALID');
    expect(checkSlug('admin')?.code).toBe('SLUG_RESERVED');
    expect(checkSlug('platform')?.code).toBe('SLUG_RESERVED');
    expect(checkSlug('support')?.code).toBe('SLUG_RESERVED');
  });

  it('proposes a code from the school name', () => {
    expect(slugFromName('Lycée Bilingue de Buea')).toBe('lycee-bilingue-de-buea');
    expect(slugFromName("  G.B.H.S. Molyko's ")).toBe('g-b-h-s-molyko-s');
    expect(slugFromName('A'.repeat(60)).length).toBe(40);
  });

  it('cleans text and maps permission codes to ids', () => {
    expect(cleanText('  Hillside   College ')).toBe('Hillside College');
    const catalogue = [
      { id: 'p1', code: 'core.user.view' },
      { id: 'p2', code: 'staff.record.view' },
    ];
    expect(permissionIdsFor(['staff.record.view', 'core.user.view', 'staff.record.view', 'gone.code'], catalogue)).toEqual([
      'p2',
      'p1',
    ]);
  });
});

describe('plans, quotas and support sessions', () => {
  it('gives each plan its quota; a custom plan takes the one given', () => {
    expect(resolvePlan('starter', 5)).toEqual({ ok: true, plan: 'starter', studentQuota: 300 });
    expect(resolvePlan('premium', undefined)).toEqual({ ok: true, plan: 'premium', studentQuota: null });
    expect(resolvePlan('custom', 450)).toEqual({ ok: true, plan: 'custom', studentQuota: 450 });
    expect(resolvePlan('custom', null)).toEqual({ ok: true, plan: 'custom', studentQuota: null });
    expect(resolvePlan('custom', 0)).toMatchObject({ ok: false, problem: { code: 'QUOTA_INVALID' } });
    expect(resolvePlan('gold', null)).toMatchObject({ ok: false, problem: { code: 'PLAN_INVALID' } });
  });

  it('refuses enrollments past the quota and says how much room is left', () => {
    expect(checkQuota(null, 5000, 10, 'premium')).toBeNull();
    expect(checkQuota(300, 298, 2, 'starter')).toBeNull();
    expect(checkQuota(300, 298, 3, 'starter')).toMatchObject({ code: 'QUOTA_REACHED', quota: 300, enrolled: 298 });
    expect(checkQuota(300, 298, 3, 'starter')?.message).toContain('room for 2 more, not 3');
    expect(checkQuota(50, 50, 1, 'trial')?.message).toContain('has reached it');
  });

  it('asks a reason and a duration for a support session; read-only means reading methods', () => {
    expect(checkSupportRequest({ reason: 'Bursar cannot see December receipts', minutes: 30 })).toBeNull();
    expect(checkSupportRequest({ reason: 'help', minutes: 30 })?.code).toBe('REASON_REQUIRED');
    expect(checkSupportRequest({ reason: 'Bursar cannot see December receipts', minutes: 90 })?.code).toBe('DURATION_INVALID');
    expect(['GET', 'head', 'OPTIONS'].every(isReadMethod)).toBe(true);
    expect(['POST', 'PUT', 'PATCH', 'DELETE'].some(isReadMethod)).toBe(false);
  });
});

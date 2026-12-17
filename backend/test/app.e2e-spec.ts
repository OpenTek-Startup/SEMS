import { Test, TestingModule } from '@nestjs/testing';
import { Controller, Get, INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { PrismaService } from './../src/prisma/prisma.service';
import { TenantPrismaService } from './../src/core/tenancy/tenant-prisma.service';
import { FakeAuthDb } from './fake-auth-db';
import { RequireModule, RequirePermission } from './../src/core/auth/decorators';
import { ModuleRegistryService } from './../src/core/modules/module-registry.service';
import { NotificationChannels } from './../src/modules/notifications/notification-channels';
import { stepAt, totp } from './../src/core/security/secret-box';
import { TenantDirectory } from './../src/core/tenancy/tenant-directory.service';

// The e2e suite runs without a real database (also in CI):
// the Prisma client is replaced by fakes whose answers we control.
const queryRaw = jest.fn();
const findTenant = jest.fn();
const fakeDb = new FakeAuthDb();
jest.mock('./../src/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

/** A protected route with no special rules, to test the global AuthGuard. */
@Controller('probe')
class ProbeController {
  @Get()
  ok() {
    return { ok: true };
  }

  /** A route of the Assessment module (closed while the module is inactive). */
  @Get('assessment')
  @RequireModule('assessment')
  assessment() {
    return { ok: true };
  }

  /** A route that needs a Students permission (no module gate). */
  @Get('students')
  @RequirePermission('student.record.view')
  students() {
    return { ok: true };
  }
}

describe('YESE API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    // The unscoped client (platform code, auth, tenant lookup).
    const unscoped: Record<string, any> = {
      $queryRaw: queryRaw,
      tenant: {
        findUnique: findTenant,
        findMany: fakeDb.tenant.findMany,
        create: fakeDb.tenant.create,
        update: fakeDb.tenant.update,
      },
      module: fakeDb.module,
      tenantModule: fakeDb.tenantModule,
      user: fakeDb.user,
      session: fakeDb.session,
      auditLog: fakeDb.auditLog,
      permission: fakeDb.permission,
      role: fakeDb.role,
      rolePermission: fakeDb.rolePermission,
      userRole: fakeDb.userRole,
      supportSession: fakeDb.supportSessions.ops,
      academicYear: fakeDb.academicYears.ops,
      enrollment: fakeDb.enrollments.ops,
      studentDocument: fakeDb.studentDocuments.ops,
      creditMovement: fakeDb.creditMovements.ops,
      platformInvoice: fakeDb.platformInvoices.ops,
      student: fakeDb.students.ops,
      studentHealth: fakeDb.studentHealth.ops,
    };
    unscoped.$transaction = (fn: (tx: Record<string, any>) => Promise<unknown>) => fn(unscoped);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProbeController],
    })
      .overrideProvider(PrismaService)
      .useValue(unscoped)
      // School-scoped client: the fake behind the REAL tenant-scope rules.
      .overrideProvider(TenantPrismaService)
      .useValue({ db: fakeDb.scoped() })
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app); // same prefix, pipes, filter and interceptor as main.ts
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    queryRaw.mockReset();
    findTenant.mockReset();
  });

  it('GET /api/health returns ok when the database answers', async () => {
    queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    const res = await request(app.getHttpServer()).get('/api/health').expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({ status: 'ok', database: 'connected' });
  });

  it('sends the security headers on every response', async () => {
    queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
    // Errors too.
    const missing = await request(app.getHttpServer()).get('/api/no-such-route').expect(404);
    expect(missing.headers['x-frame-options']).toBe('DENY');
  });

  it('GET /api/health returns 503 in the error shape when the database is down', async () => {
    queryRaw.mockRejectedValue(new Error('connect ECONNREFUSED'));

    const res = await request(app.getHttpServer()).get('/api/health').expect(503);

    expect(res.body.success).toBe(false);
    expect(res.body.statusCode).toBe(503);
    expect(res.body.error).toMatchObject({ database: 'unreachable' });
  });

  it('unknown routes return 404 in the error shape', async () => {
    const res = await request(app.getHttpServer()).get('/api/nope').expect(404);

    expect(res.body.success).toBe(false);
    expect(res.body.path).toBe('/api/nope');
  });
  describe('tenancy', () => {
    const school = (slug: string, status: 'active' | 'suspended') => ({
      id: '11111111-1111-4111-8111-111111111111',
      slug,
      name: `School ${slug}`,
      type: 'secondary',
      status,
    });

    it('GET /api/tenant/current returns the school named in X-Tenant', async () => {
      findTenant.mockResolvedValue(school('northfield', 'active'));

      const res = await request(app.getHttpServer())
        .get('/api/tenant/current')
        .set('X-Tenant', 'northfield')
        .expect(200);

      expect(res.body.data).toMatchObject({ slug: 'northfield', name: 'School northfield' });
      expect(findTenant).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: 'northfield' } }));
    });

    it('unknown school returns 404', async () => {
      findTenant.mockResolvedValue(null);

      const res = await request(app.getHttpServer())
        .get('/api/tenant/current')
        .set('X-Tenant', 'ghost-school')
        .expect(404);

      expect(res.body.success).toBe(false);
    });

    it('suspended school returns 403', async () => {
      findTenant.mockResolvedValue(school('closed-school', 'suspended'));

      await request(app.getHttpServer())
        .get('/api/tenant/current')
        .set('X-Tenant', 'closed-school')
        .expect(403);
    });

    it('invalid school names are rejected without a database lookup', async () => {
      await request(app.getHttpServer())
        .get('/api/tenant/current')
        .set('X-Tenant', 'bad name!')
        .expect(404);

      expect(findTenant).not.toHaveBeenCalled();
    });

    it('a school-scoped route without a school returns 400', async () => {
      await request(app.getHttpServer()).get('/api/tenant/current').expect(400);
    });

    it('platform routes such as /api/health work without a school', async () => {
      queryRaw.mockResolvedValue([{ '?column?': 1 }]);
      await request(app.getHttpServer()).get('/api/health').expect(200);
      expect(findTenant).not.toHaveBeenCalled();
    });
  });

  describe('authentication', () => {
    const NORTHFIELD = {
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'northfield',
      name: 'School northfield',
      type: 'secondary',
      status: 'active',
    };
    const SUNRISE = {
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'sunrise',
      name: 'School sunrise',
      type: 'secondary',
      status: 'active',
    };
    const PASSWORD = 'Northfield2026';
    const ROLE_ADMIN = 'a0000000-0000-4000-8000-000000000001';
    const ROLE_TEACHER = 'a0000000-0000-4000-8000-000000000002';
    const ROLE_SUNRISE_ADMIN = 'a0000000-0000-4000-8000-000000000003';
    const ADMIN_PERMISSIONS = [
      'core.audit.view',
      'core.role.manage',
      'core.user.manage',
      'core.user.view',
      'student.record.view',
    ];
    let passwordHash: string;

    const http = () => request(app.getHttpServer());

    /** Signs in and returns the access token and the refresh cookie. */
    async function signIn(email: string, school: string | null = 'northfield', password = PASSWORD) {
      const headers: Record<string, string> = school ? { 'X-Tenant': school } : {};
      const res = await http().post('/api/auth/login').set(headers).send({ email, password }).expect(200);
      return { res, token: res.body.data.accessToken as string, cookie: refreshCookie(res) };
    }

    function refreshCookie(res: { headers: Record<string, any> }): string {
      const raw = res.headers['set-cookie'] as string[] | undefined;
      const line = (raw ?? []).find((c) => c.startsWith('yese_rt='));
      if (!line) throw new Error('no refresh cookie in response');
      return line.split(';')[0];
    }

    beforeAll(async () => {
      passwordHash = await hash(PASSWORD);
    });

    beforeEach(() => {
      fakeDb.reset();
      // Copies: a test may suspend a school, the next one starts fresh.
      // 500 message credits each, as the credits migration gives existing schools.
      fakeDb.tenants = [{ ...NORTHFIELD, messageCredits: 500 }, { ...SUNRISE, messageCredits: 500 }];
      fakeDb.roles = [
        { id: ROLE_ADMIN, tenantId: NORTHFIELD.id, name: 'Administrator', archetype: 'admin', permissions: ADMIN_PERMISSIONS },
        {
          id: ROLE_TEACHER,
          tenantId: NORTHFIELD.id,
          name: 'Staff / Teacher',
          archetype: 'staff',
          permissions: ['attendance.register.take', 'student.record.view'],
        },
        { id: ROLE_SUNRISE_ADMIN, tenantId: SUNRISE.id, name: 'Administrator', archetype: 'admin', permissions: ADMIN_PERMISSIONS },
      ];
      fakeDb.addUser(
        { tenantId: NORTHFIELD.id, email: 'admin@northfield.school', firstName: 'M.', lastName: 'Ndzana', passwordHash },
        [ROLE_ADMIN],
      );
      fakeDb.addUser(
        { tenantId: NORTHFIELD.id, email: 'teacher@northfield.school', firstName: 'R.', lastName: 'Fon', passwordHash },
        [ROLE_TEACHER],
      );
      fakeDb.addUser(
        { tenantId: SUNRISE.id, email: 'admin@sunrise.school', firstName: 'School', lastName: 'Administrator', passwordHash },
        [ROLE_SUNRISE_ADMIN],
      );
      fakeDb.addUser({
        tenantId: NORTHFIELD.id,
        email: 'new@northfield.school',
        firstName: 'New',
        lastName: 'Teacher',
        passwordHash,
        mustChangePassword: true,
      });
      fakeDb.addUser({
        tenantId: NORTHFIELD.id,
        email: 'gone@northfield.school',
        firstName: 'Former',
        lastName: 'Teacher',
        passwordHash,
        status: 'disabled',
      });
      fakeDb.addUser({
        tenantId: null,
        email: 'superadmin@yese.local',
        firstName: 'Platform',
        lastName: 'Super Admin',
        passwordHash,
        isSuperAdmin: true,
      });
      findTenant.mockImplementation(({ where }: { where: { slug?: string; id?: string } }) =>
        Promise.resolve(
          // A copy, like a real database read: a cached answer only changes when the cache is cleared.
          ((t) => (t ? { ...t } : null))(fakeDb.tenants.find((t) => t.slug === where.slug || t.id === where.id)),
        ),
      );
      app.get(TenantDirectory).invalidateAll();

      // Module Registry: a small catalogue; Northfield runs Students + Academic, Sunrise only Students.
      fakeDb.modules = [
        { code: 'core', name: 'Core platform', category: 'core', dependsOn: [] },
        { code: 'student', name: 'Students', category: 'business', dependsOn: [] },
        { code: 'academic', name: 'Academic structure', category: 'business', dependsOn: [] },
        { code: 'enrollment', name: 'Enrollment', category: 'business', dependsOn: ['student', 'academic'] },
        { code: 'assessment', name: 'Assessment', category: 'business', dependsOn: ['academic', 'enrollment'] },
      ];
      fakeDb.activate(NORTHFIELD.id, ['student', 'academic']);
      fakeDb.activate(SUNRISE.id, ['student']);
      app.get(ModuleRegistryService).invalidateAll();
    });

    it('second factor (NFR 7.1): finance permissions wait for it; codes cannot be replayed; recovery codes work once', async () => {
      fakeDb.modules.push({ code: 'finance', name: 'Finance', category: 'business', dependsOn: [] });
      fakeDb.activate(NORTHFIELD.id, ['finance']);
      app.get(ModuleRegistryService).invalidateAll();
      // A new array: ADMIN_PERMISSIONS is shared by every test.
      const admin = fakeDb.roles.find((r) => r.id === ROLE_ADMIN)!;
      admin.permissions = [...admin.permissions, 'finance.report.view', 'core.settings.manage'];
      Object.assign(fakeDb.tenants.find((t) => t.id === NORTHFIELD.id)!, { financeMfa: true });
      const auth = (token: string) => ({ 'X-Tenant': 'northfield', Authorization: `Bearer ${token}` });

      // Without a second factor the finance permission is withheld, everything else stays.
      const first = await signIn('admin@northfield.school');
      expect(first.res.body.data.user.mfa).toEqual({ enabled: false, required: true, withheld: ['finance.report.view'] });
      expect(first.res.body.data.user.permissions).not.toContain('finance.report.view');
      expect((await http().get('/api/finance/balances').set(auth(first.token)).expect(403)).body.error.code).toBe('PERMISSION_DENIED');

      // Set-up: a key for the app, confirmed with a code.
      const setup = (await http().post('/api/auth/mfa/setup').set(auth(first.token)).expect(200)).body.data;
      expect(setup.otpauthUrl).toContain(`secret=${setup.secret}`);
      const code = totp(setup.secret, stepAt(Date.now()));
      const wrong = String((Number(code) + 500_000) % 1_000_000).padStart(6, '0');
      expect((await http().post('/api/auth/mfa/enable').set(auth(first.token)).send({ code: wrong }).expect(400)).body.error.code).toBe('MFA_CODE_INVALID');
      const on = (await http().post('/api/auth/mfa/enable').set(auth(first.token)).send({ code }).expect(200)).body.data;
      expect(on.recoveryCodes).toHaveLength(10);
      expect(on.user.permissions).toContain('finance.report.view');
      await http().get('/api/finance/balances').set(auth(first.token)).expect((r: { status: number }) => expect(r.status).not.toBe(403));
      expect(fakeDb.users.find((u) => u.email === 'admin@northfield.school')!.mfaSecret).not.toContain(setup.secret);

      // Sign-in now asks for a code; the one already used is refused, a recovery code works once.
      const login = await http().post('/api/auth/login').set('X-Tenant', 'northfield').send({ email: 'admin@northfield.school', password: PASSWORD }).expect(200);
      expect(login.body.data).toEqual({ mfaRequired: true, mfaToken: expect.any(String) });
      expect(login.headers['set-cookie']).toBeUndefined();
      const step2 = (c: string) => http().post('/api/auth/login/mfa').set('X-Tenant', 'northfield').send({ mfaToken: login.body.data.mfaToken, code: c });
      expect((await step2(code).expect(401)).body.error.code).toBe('MFA_CODE_INVALID');
      const done = await step2(on.recoveryCodes[0].toLowerCase()).expect(200);
      expect(done.body.data.accessToken).toEqual(expect.any(String));
      expect(refreshCookie(done)).toMatch(/^yese_rt=/);
      expect((await step2(on.recoveryCodes[0]).expect(401)).body.error.code).toBe('MFA_CODE_INVALID');
      // The challenge is not an access token.
      await http().get('/api/auth/me').set(auth(login.body.data.mfaToken)).expect(401);
      expect((await http().get('/api/auth/mfa').set(auth(done.body.data.accessToken)).expect(200)).body.data).toMatchObject({ enabled: true, recoveryCodesLeft: 9 });

      // Turning it off needs the password and a code; the school can drop the rule.
      const token = done.body.data.accessToken as string;
      expect((await http().post('/api/auth/mfa/disable').set(auth(token)).send({ password: 'wrong-password', code: on.recoveryCodes[1] }).expect(401)).body.error.code).toBe(
        'INVALID_CREDENTIALS',
      );
      const off = (await http().post('/api/auth/mfa/disable').set(auth(token)).send({ password: PASSWORD, code: on.recoveryCodes[1] }).expect(200)).body.data;
      expect(off.user.mfa).toMatchObject({ enabled: false, required: true });
      await http().put('/api/auth/mfa/policy').set(auth(token)).send({ required: false }).expect(200);
      expect((await http().get('/api/auth/me').set(auth(token)).expect(200)).body.data.permissions).toContain('finance.report.view');
      expect(fakeDb.actions()).toEqual(expect.arrayContaining(['auth.mfa.enabled', 'auth.mfa.failed', 'auth.mfa.passed', 'auth.mfa.disabled', 'auth.mfa.policy']));
    });

    it('signs in: access token + user in JSON, refresh token in an httpOnly cookie', async () => {
      const { res } = await signIn('Admin@Northfield.school');

      expect(res.body.data).toMatchObject({
        expiresIn: 900,
        user: {
          email: 'admin@northfield.school',
          school: { slug: 'northfield' },
          roles: [{ name: 'Administrator', archetype: 'admin' }],
          permissions: ADMIN_PERMISSIONS,
          mustChangePassword: false,
        },
      });
      expect(res.body.data.accessToken).toEqual(expect.any(String));
      expect(res.body.data.user).not.toHaveProperty('passwordHash');

      const cookie = (res.headers['set-cookie'] as string[]).join(';');
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/Path=\/api\/auth/);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(fakeDb.actions()).toContain('auth.login.success');
      expect(fakeDb.sessions).toHaveLength(1);
      expect(fakeDb.sessions[0].refreshTokenHash).not.toBe(refreshCookie(res).split('=')[1]);
    });

    it('wrong password and unknown email get the same generic 401', async () => {
      const wrong = await http()
        .post('/api/auth/login')
        .set('X-Tenant', 'northfield')
        .send({ email: 'admin@northfield.school', password: 'nope-nope-1' })
        .expect(401);
      const unknown = await http()
        .post('/api/auth/login')
        .set('X-Tenant', 'northfield')
        .send({ email: 'ghost@northfield.school', password: 'nope-nope-1' })
        .expect(401);

      expect(wrong.body.error).toMatchObject({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
      expect(unknown.body.error.message).toBe(wrong.body.error.message);
      expect(fakeDb.actions().filter((a) => a === 'auth.login.failed')).toHaveLength(2);
    });

    it('an account of one school cannot sign in at another school', async () => {
      await http()
        .post('/api/auth/login')
        .set('X-Tenant', 'sunrise')
        .send({ email: 'admin@northfield.school', password: PASSWORD })
        .expect(401);
    });

    it('protects routes by default and accepts a valid token', async () => {
      const none = await http().get('/api/probe').set('X-Tenant', 'northfield').expect(401);
      expect(none.body.error.code).toBe('NOT_SIGNED_IN');

      const { token } = await signIn('admin@northfield.school');
      await http().get('/api/probe').set('X-Tenant', 'northfield').set('Authorization', `Bearer ${token}`).expect(200);

      const me = await http()
        .get('/api/auth/me')
        .set('X-Tenant', 'northfield')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(me.body.data.email).toBe('admin@northfield.school');
    });

    it("rejects a Northfield token on a Sunrise request (or with no school)", async () => {
      const { token } = await signIn('admin@northfield.school');

      const sunrise = await http()
        .get('/api/auth/me')
        .set('X-Tenant', 'sunrise')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expect(sunrise.body.error.code).toBe('WRONG_SCHOOL');

      await http().get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
    });

    it('rejects a tampered token', async () => {
      const { token } = await signIn('admin@northfield.school');
      const tampered = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA');
      const res = await http()
        .get('/api/auth/me')
        .set('X-Tenant', 'northfield')
        .set('Authorization', `Bearer ${tampered}`)
        .expect(401);
      expect(res.body.error.code).toBe('TOKEN_INVALID');
    });

    it('rotates the refresh token, and ends the session if an old one is replayed later', async () => {
      const { cookie: first } = await signIn('admin@northfield.school');

      const refreshed = await http().post('/api/auth/refresh').set('X-Tenant', 'northfield').set('Cookie', first).expect(200);
      const second = refreshCookie(refreshed);
      expect(second).not.toBe(first);
      expect(refreshed.body.data.accessToken).toEqual(expect.any(String));

      // Replayed seconds later (two tabs racing): refused, session kept.
      const race = await http().post('/api/auth/refresh').set('X-Tenant', 'northfield').set('Cookie', first).expect(401);
      expect(race.body.error.code).toBe('REFRESH_TOKEN_INVALID');
      expect(fakeDb.sessions[0].revokedAt).toBeNull();

      // Replayed a minute later: treated as theft, the whole session ends.
      fakeDb.sessions[0].rotatedAt = new Date(Date.now() - 60_000);
      const reuse = await http().post('/api/auth/refresh').set('X-Tenant', 'northfield').set('Cookie', first).expect(401);
      expect(reuse.body.error.code).toBe('REFRESH_TOKEN_REUSED');
      expect(fakeDb.sessions[0].revokedReason).toBe('token_reuse');
      await http().post('/api/auth/refresh').set('X-Tenant', 'northfield').set('Cookie', second).expect(401);
    });

    it('logout revokes the session and clears the cookie', async () => {
      const { token, cookie } = await signIn('admin@northfield.school');

      const out = await http().post('/api/auth/logout').set('X-Tenant', 'northfield').set('Cookie', cookie).expect(200);
      expect((out.headers['set-cookie'] as string[]).join(';')).toMatch(/yese_rt=;/);
      expect(fakeDb.actions()).toContain('auth.logout');

      const me = await http()
        .get('/api/auth/me')
        .set('X-Tenant', 'northfield')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expect(me.body.error.code).toBe('SESSION_ENDED');
      await http().post('/api/auth/refresh').set('X-Tenant', 'northfield').set('Cookie', cookie).expect(401);
    });

    it('ends a session after 15 idle minutes', async () => {
      const { token, cookie } = await signIn('admin@northfield.school');
      fakeDb.sessions[0].lastActiveAt = new Date(Date.now() - 16 * 60_000);

      const res = await http()
        .get('/api/auth/me')
        .set('X-Tenant', 'northfield')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expect(res.body.error.code).toBe('SESSION_IDLE');
      expect(fakeDb.sessions[0].revokedReason).toBe('idle');

      // The automatic refresh that follows explains the same reason.
      const again = await http().post('/api/auth/refresh').set('X-Tenant', 'northfield').set('Cookie', cookie).expect(401);
      expect(again.body.error.code).toBe('SESSION_IDLE');
    });

    it('forces a password change before anything else, then signs out other devices', async () => {
      const other = await signIn('new@northfield.school');
      const { token, res } = await signIn('new@northfield.school');
      expect(res.body.data.user.mustChangePassword).toBe(true);
      const auth = { 'X-Tenant': 'northfield', Authorization: `Bearer ${token}` };

      const blocked = await http().get('/api/probe').set(auth).expect(403);
      expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      await http().get('/api/auth/me').set(auth).expect(200);

      const wrong = await http()
        .post('/api/auth/change-password')
        .set(auth)
        .send({ currentPassword: 'not-it-123', newPassword: 'BrandNew2026' })
        .expect(400);
      expect(wrong.body.error.code).toBe('WRONG_CURRENT_PASSWORD');

      const weak = await http()
        .post('/api/auth/change-password')
        .set(auth)
        .send({ currentPassword: PASSWORD, newPassword: 'short' })
        .expect(400);
      expect(weak.body.error.code).toBe('WEAK_PASSWORD');

      const done = await http()
        .post('/api/auth/change-password')
        .set(auth)
        .send({ currentPassword: PASSWORD, newPassword: 'BrandNew2026' })
        .expect(200);
      expect(done.body.data.mustChangePassword).toBe(false);

      await http().get('/api/probe').set(auth).expect(200);
      await http()
        .get('/api/auth/me')
        .set({ 'X-Tenant': 'northfield', Authorization: `Bearer ${other.token}` })
        .expect(401);
      expect(fakeDb.actions()).toContain('auth.password.changed');

      await signIn('new@northfield.school', 'northfield', 'BrandNew2026');
    });

    it('blocks sign-in after 5 failed attempts, even with the right password', async () => {
      for (let i = 0; i < 5; i++) {
        await http()
          .post('/api/auth/login')
          .set('X-Tenant', 'northfield')
          .send({ email: 'admin@northfield.school', password: `wrong-${i}-pass` })
          .expect(401);
      }
      const res = await http()
        .post('/api/auth/login')
        .set('X-Tenant', 'northfield')
        .send({ email: 'admin@northfield.school', password: PASSWORD })
        .expect(429);
      expect(res.body.error.code).toBe('TOO_MANY_ATTEMPTS');
    });

    it('refuses disabled accounts', async () => {
      const res = await http()
        .post('/api/auth/login')
        .set('X-Tenant', 'northfield')
        .send({ email: 'gone@northfield.school', password: PASSWORD })
        .expect(403);
      expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
    });

    it('platform Super Admin signs in without a school, and only there', async () => {
      const { res } = await signIn('superadmin@yese.local', null);
      expect(res.body.data.user).toMatchObject({ isSuperAdmin: true, school: null });

      await http()
        .post('/api/auth/login')
        .set('X-Tenant', 'northfield')
        .send({ email: 'superadmin@yese.local', password: PASSWORD })
        .expect(401);
    });

    it('validates the login body', async () => {
      await http()
        .post('/api/auth/login')
        .set('X-Tenant', 'northfield')
        .send({ email: 'not-an-email', password: '' })
        .expect(400);
    });

    describe('permissions and user administration', () => {
      const NF = { 'X-Tenant': 'northfield' };

      async function headersFor(email: string, school = 'northfield', password = PASSWORD) {
        const { token } = await signIn(email, school, password);
        return { 'X-Tenant': school, Authorization: `Bearer ${token}` };
      }
      const userId = (email: string) => fakeDb.users.find((u) => u.email === email)!.id as string;

      it('refuses a route to anyone without the permission (403 PERMISSION_DENIED)', async () => {
        const teacher = await headersFor('teacher@northfield.school');
        const res = await http().get('/api/users').set(teacher).expect(403);
        expect(res.body.error.code).toBe('PERMISSION_DENIED');
        expect(res.body.error.message).toContain('core.user.view');

        // The platform Super Admin holds no school permissions either.
        const { token } = await signIn('superadmin@yese.local', null);
        await http().get('/api/users').set('Authorization', `Bearer ${token}`).expect(403);
      });

      it("lists only the current school's users and roles", async () => {
        const admin = await headersFor('admin@northfield.school');

        const users = await http().get('/api/users').set(admin).expect(200);
        const emails = (users.body.data as { email: string }[]).map((u) => u.email);
        expect(emails).toEqual(
          expect.arrayContaining(['admin@northfield.school', 'teacher@northfield.school']),
        );
        expect(emails).not.toContain('admin@sunrise.school');
        expect(emails).not.toContain('superadmin@yese.local');
        expect(users.body.data[0]).not.toHaveProperty('passwordHash');

        const roles = await http().get('/api/roles').set(admin).expect(200);
        expect((roles.body.data as { name: string }[]).map((r) => r.name)).toEqual([
          'Administrator',
          'Staff / Teacher',
        ]);
      });

      it('custom roles (FR-ID-01): built from active modules only, base roles fixed, no giving away what one does not hold, removal only when nobody holds it', async () => {
        fakeDb.permissions = ['core.user.view', 'core.user.manage', 'core.role.manage', 'core.audit.view', 'student.record.view', 'payroll.run.approve'].map((code, i) => ({
          id: `e0000000-0000-4000-8000-00000000000${i}`,
          code,
          description: `About ${code}`,
        }));
        const admin = await headersFor('admin@northfield.school');
        const teacher = await headersFor('teacher@northfield.school');

        // The catalogue: only modules the school has on (payroll is off here).
        const catalogue = (await http().get('/api/roles/permissions').set(admin).expect(200)).body.data as { module: { code: string }; permissions: { code: string }[] }[];
        const codes = catalogue.flatMap((g) => g.permissions.map((p) => p.code));
        expect(codes).toEqual(expect.arrayContaining(['core.audit.view', 'student.record.view']));
        expect(codes).not.toContain('payroll.run.approve');
        // Each permission says whether the admin holds it (only those can be given).
        const entries = catalogue.flatMap((g) => g.permissions) as { code: string; yours?: boolean }[];
        expect(entries.every((p) => typeof p.yours === 'boolean')).toBe(true);
        expect(entries.find((p) => p.code === 'student.record.view')).toMatchObject({ yours: true });
        await http().get('/api/roles/permissions').set(teacher).expect(403);

        // Create.
        expect((await http().post('/api/roles').set(admin).send({ name: 'Discipline Master', permissions: ['payroll.run.approve'] }).expect(400)).body.error.code).toBe('PERMISSION_UNKNOWN');
        expect((await http().post('/api/roles').set(admin).send({ name: 'Student', permissions: ['core.audit.view'] }).expect(400)).body.error.code).toBe('ROLE_INVALID');
        await http().post('/api/roles').set(teacher).send({ name: 'Discipline Master', permissions: ['core.audit.view'] }).expect(403);
        const created = (await http().post('/api/roles').set(admin).send({ name: 'Discipline Master', description: 'Follows conduct', permissions: ['student.record.view', 'core.audit.view'] }).expect(201)).body.data as {
          id: string;
          name: string;
          isSystem: boolean;
          permissions: string[];
          users: number;
        }[];
        const dm = created.find((r) => r.name === 'Discipline Master')!;
        expect(dm).toMatchObject({ isSystem: false, permissions: ['core.audit.view', 'student.record.view'], users: 0 });
        expect((await http().post('/api/roles').set(admin).send({ name: 'discipline master', permissions: ['core.audit.view'] }).expect(409)).body.error.code).toBe('ROLE_EXISTS');

        // Base roles cannot be changed or removed.
        expect((await http().put(`/api/roles/${ROLE_ADMIN}`).set(admin).send({ name: 'Boss', permissions: ['core.audit.view'] }).expect(409)).body.error.code).toBe('BASE_ROLE');
        expect((await http().delete(`/api/roles/${ROLE_TEACHER}`).set(admin).expect(409)).body.error.code).toBe('BASE_ROLE');

        // Given to the teacher, the new permissions apply at once.
        await http().put(`/api/users/${userId('teacher@northfield.school')}/roles`).set(admin).send({ roleIds: [ROLE_TEACHER, dm.id] }).expect(200);
        const me = (await http().get('/api/auth/me').set(teacher).expect(200)).body.data as { permissions: string[] };
        expect(me.permissions).toContain('core.audit.view');
        expect((await http().delete(`/api/roles/${dm.id}`).set(admin).expect(409)).body.error.code).toBe('ROLE_IN_USE');

        // A role manager cannot hand out what they do not hold.
        const clerk = ((await http().post('/api/roles').set(admin).send({ name: 'Role Clerk', permissions: ['core.role.manage', 'core.user.view'] }).expect(201)).body.data as { id: string; name: string }[]).find(
          (r) => r.name === 'Role Clerk',
        )!;
        await http().put(`/api/users/${userId('teacher@northfield.school')}/roles`).set(admin).send({ roleIds: [ROLE_TEACHER, clerk.id] }).expect(200);
        expect((await http().post('/api/roles').set(teacher).send({ name: 'Auditor', permissions: ['core.audit.view'] }).expect(403)).body.error.code).toBe('NOT_YOURS_TO_GIVE');

        // Change, then remove once nobody holds it.
        const changed = (await http().put(`/api/roles/${dm.id}`).set(admin).send({ name: 'Conduct Officer', permissions: ['student.record.view'] }).expect(200)).body.data as { id: string; name: string; permissions: string[] }[];
        expect(changed.find((r) => r.id === dm.id)).toMatchObject({ name: 'Conduct Officer', permissions: ['student.record.view'] });
        await http().delete(`/api/roles/${dm.id}`).set(admin).expect(200);
        expect(fakeDb.roles.find((r) => r.id === dm.id)).toBeUndefined();
        const updated = fakeDb.audit.find((a) => a.action === 'core.role.updated')!;
        expect(updated.detail).toEqual({ name: 'Conduct Officer', renamedFrom: 'Discipline Master', added: [], removed: ['core.audit.view'] });
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['core.role.created', 'core.role.updated', 'core.role.deleted']));
      });

      it('creates a user with a one-time password that must be changed', async () => {
        const admin = await headersFor('admin@northfield.school');

        const res = await http()
          .post('/api/users')
          .set(admin)
          .send({ email: 'New.Teacher@Northfield.school', firstName: 'Ada', lastName: 'Mbah', roleIds: [ROLE_TEACHER] })
          .expect(201);
        const { user, temporaryPassword } = res.body.data;
        expect(temporaryPassword).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
        expect(user).toMatchObject({
          email: 'new.teacher@northfield.school',
          mustChangePassword: true,
          roles: [{ name: 'Staff / Teacher' }],
        });
        expect(fakeDb.users.find((u) => u.id === user.id)?.tenantId).toBe(NORTHFIELD.id);
        expect(fakeDb.actions()).toContain('user.created');

        const login = await signIn('new.teacher@northfield.school', 'northfield', temporaryPassword);
        expect(login.res.body.data.user.mustChangePassword).toBe(true);

        const again = await http()
          .post('/api/users')
          .set(admin)
          .send({ email: 'new.teacher@northfield.school', firstName: 'Ada', lastName: 'Mbah', roleIds: [] })
          .expect(409);
        expect(again.body.error.code).toBe('EMAIL_TAKEN');
      });

      it("cannot use another school's role or reach another school's user", async () => {
        const admin = await headersFor('admin@northfield.school');

        const role = await http()
          .post('/api/users')
          .set(admin)
          .send({ email: 'x@northfield.school', firstName: 'X', lastName: 'Y', roleIds: [ROLE_SUNRISE_ADMIN] })
          .expect(400);
        expect(role.body.error.code).toBe('UNKNOWN_ROLE');

        const sunriseAdmin = userId('admin@sunrise.school');
        const res = await http()
          .patch(`/api/users/${sunriseAdmin}/status`)
          .set(admin)
          .send({ status: 'disabled' })
          .expect(404);
        expect(res.body.error.code).toBe('USER_NOT_FOUND');
        expect(fakeDb.users.find((u) => u.id === sunriseAdmin)?.status).toBe('active');
      });

      it('disabling a user signs them out at once', async () => {
        const teacher = await headersFor('teacher@northfield.school');
        const admin = await headersFor('admin@northfield.school');
        const id = userId('teacher@northfield.school');

        const res = await http().patch(`/api/users/${id}/status`).set(admin).send({ status: 'disabled' }).expect(200);
        expect(res.body.data.status).toBe('disabled');
        await http().get('/api/auth/me').set(teacher).expect(401);
        expect(fakeDb.actions()).toContain('user.disabled');

        await http().patch(`/api/users/${id}/status`).set(admin).send({ status: 'active' }).expect(200);
      });

      it('a role change applies on the very next request', async () => {
        const teacher = await headersFor('teacher@northfield.school');
        const admin = await headersFor('admin@northfield.school');
        await http().get('/api/users').set(teacher).expect(403);

        const res = await http()
          .put(`/api/users/${userId('teacher@northfield.school')}/roles`)
          .set(admin)
          .send({ roleIds: [ROLE_TEACHER, ROLE_ADMIN] })
          .expect(200);
        expect((res.body.data.roles as { name: string }[]).map((r) => r.name)).toEqual([
          'Administrator',
          'Staff / Teacher',
        ]);
        expect(fakeDb.userRoles.every((ur) => ur.tenantId === NORTHFIELD.id || ur.roleId === ROLE_SUNRISE_ADMIN)).toBe(true);

        await http().get('/api/users').set(teacher).expect(200);
        expect(fakeDb.actions()).toContain('user.roles.updated');
      });

      it('reset password: one-time password, old sessions end, change forced (FR-ID-02)', async () => {
        const teacher = await headersFor('teacher@northfield.school');
        const admin = await headersFor('admin@northfield.school');

        const res = await http()
          .post(`/api/users/${userId('teacher@northfield.school')}/reset-password`)
          .set(admin)
          .expect(200);
        const { temporaryPassword } = res.body.data;
        expect(res.body.data.user.mustChangePassword).toBe(true);

        await http().get('/api/auth/me').set(teacher).expect(401);
        await http()
          .post('/api/auth/login')
          .set(NF)
          .send({ email: 'teacher@northfield.school', password: PASSWORD })
          .expect(401);
        const login = await signIn('teacher@northfield.school', 'northfield', temporaryPassword);
        expect(login.res.body.data.user.mustChangePassword).toBe(true);
        expect(fakeDb.actions()).toContain('user.password.reset');
      });

      it('an administrator cannot disable, demote or reset themselves', async () => {
        const admin = await headersFor('admin@northfield.school');
        const me = userId('admin@northfield.school');

        const status = await http().patch(`/api/users/${me}/status`).set(admin).send({ status: 'disabled' }).expect(400);
        expect(status.body.error.code).toBe('CANNOT_CHANGE_SELF');
        await http().put(`/api/users/${me}/roles`).set(admin).send({ roleIds: [] }).expect(400);
        await http().post(`/api/users/${me}/reset-password`).set(admin).expect(400);
      });

      it('validates ids and bodies', async () => {
        const admin = await headersFor('admin@northfield.school');
        await http().patch('/api/users/not-a-uuid/status').set(admin).send({ status: 'disabled' }).expect(400);
        await http()
          .post('/api/users')
          .set(admin)
          .send({ email: 'y@northfield.school', firstName: 'Y', lastName: 'Z', roleIds: ['x'] })
          .expect(400);
        await http()
          .patch(`/api/users/${userId('teacher@northfield.school')}/status`)
          .set(admin)
          .send({ status: 'deleted' })
          .expect(400);
      });
    });

    describe('audit log', () => {
      async function headersFor(email: string, school = 'northfield', password = PASSWORD) {
        const { token } = await signIn(email, school, password);
        return { 'X-Tenant': school, Authorization: `Bearer ${token}` };
      }
      const userId = (email: string) => fakeDb.users.find((u) => u.email === email)!.id as string;
      type Item = { action: string; actor: { email: string } | null; target: { email: string } | null; id: string };

      it('needs core.audit.view', async () => {
        const teacher = await headersFor('teacher@northfield.school');
        const res = await http().get('/api/audit').set(teacher).expect(403);
        expect(res.body.error.code).toBe('PERMISSION_DENIED');
      });

      it("shows only this school's events, newest first, with names", async () => {
        await headersFor('admin@sunrise.school', 'sunrise'); // a Sunrise event that must stay invisible
        const admin = await headersFor('admin@northfield.school');
        await http()
          .post('/api/users')
          .set(admin)
          .send({ email: 'kofi@northfield.school', firstName: 'Kofi', lastName: 'Asante', roleIds: [ROLE_TEACHER] })
          .expect(201);

        const res = await http().get('/api/audit').set(admin).expect(200);
        const items = res.body.data.items as Item[];
        expect(items[0]).toMatchObject({
          action: 'user.created',
          actor: { email: 'admin@northfield.school' },
          target: { email: 'kofi@northfield.school' },
        });
        expect(items.map((i) => i.action)).toContain('auth.login.success');
        expect(items.every((i) => i.actor?.email !== 'admin@sunrise.school')).toBe(true);
        expect(res.body.data).toMatchObject({ page: 1, pageSize: 25, total: items.length });
      });

      it('filters by category, exact action, person and date, and pages', async () => {
        await headersFor('teacher@northfield.school');
        const admin = await headersFor('admin@northfield.school');
        await http()
          .post(`/api/users/${userId('teacher@northfield.school')}/reset-password`)
          .set(admin)
          .expect(200);
        const get = (query: string) => http().get(`/api/audit${query}`).set(admin).expect(200);

        const users = (await get('?action=user.')).body.data.items as Item[];
        expect(users.map((i) => i.action)).toEqual(['user.password.reset']);

        const logins = (await get('?action=auth.login.success')).body.data;
        expect(logins.total).toBe(2);

        const byTeacher = (await get(`?actorUserId=${userId('teacher@northfield.school')}`)).body.data.items as Item[];
        expect(byTeacher.length).toBeGreaterThan(0);
        expect(byTeacher.every((i) => i.actor?.email === 'teacher@northfield.school')).toBe(true);

        expect((await get('?from=2099-01-01')).body.data.total).toBe(0);
        const today = new Date().toISOString().slice(0, 10);
        expect((await get(`?from=${today}&to=${today}`)).body.data.total).toBe(3);

        const first = (await get('?pageSize=1&page=1')).body.data;
        const second = (await get('?pageSize=1&page=2')).body.data;
        expect(first.items).toHaveLength(1);
        expect(second.items).toHaveLength(1);
        expect(first.items[0].id).not.toBe(second.items[0].id);
      });

      it('rejects bad filters', async () => {
        const admin = await headersFor('admin@northfield.school');
        await http().get('/api/audit?action=Not%20An%20Action').set(admin).expect(400);
        const range = await http().get('/api/audit?from=2026-10-15&to=2026-10-01').set(admin).expect(400);
        expect(range.body.error.code).toBe('INVALID_FILTER');
        await http().get('/api/audit?pageSize=500').set(admin).expect(400);
        await http().get('/api/audit?actorUserId=nope').set(admin).expect(400);
        await http().get('/api/audit?unknown=1').set(admin).expect(400);
      });
    });

    it('Phase 1, end to end: first sign-in, a new teacher, a role, isolation and the audit trail', async () => {
      const admin = fakeDb.users.find((u) => u.email === 'admin@northfield.school')!;
      admin.mustChangePassword = true; // a freshly seeded administrator

      // 1. The administrator signs in and must replace the temporary password first.
      const first = await signIn('admin@northfield.school');
      const adminAuth = { 'X-Tenant': 'northfield', Authorization: `Bearer ${first.token}` };
      expect((await http().get('/api/users').set(adminAuth).expect(403)).body.error.code).toBe(
        'PASSWORD_CHANGE_REQUIRED',
      );
      await http()
        .post('/api/auth/change-password')
        .set(adminAuth)
        .send({ currentPassword: PASSWORD, newPassword: 'AdminNew2026' })
        .expect(200);

      // 2. They create a teacher, who gets a one-time password.
      const created = await http()
        .post('/api/users')
        .set(adminAuth)
        .send({ email: 'kofi@northfield.school', firstName: 'Kofi', lastName: 'Asante', roleIds: [ROLE_TEACHER] })
        .expect(201);
      const { temporaryPassword, user: kofi } = created.body.data;

      // 3. The teacher signs in, chooses a password, and cannot administer users.
      const t = await signIn('kofi@northfield.school', 'northfield', temporaryPassword);
      const teacherAuth = { 'X-Tenant': 'northfield', Authorization: `Bearer ${t.token}` };
      await http()
        .post('/api/auth/change-password')
        .set(teacherAuth)
        .send({ currentPassword: temporaryPassword, newPassword: 'KofiNew2026' })
        .expect(200);
      expect((await http().get('/api/users').set(teacherAuth).expect(403)).body.error.code).toBe('PERMISSION_DENIED');

      // 4. Given the Administrator role, the very next request is allowed.
      await http()
        .put(`/api/users/${kofi.id}/roles`)
        .set(adminAuth)
        .send({ roleIds: [ROLE_TEACHER, ROLE_ADMIN] })
        .expect(200);
      await http().get('/api/users').set(teacherAuth).expect(200);

      // 5. Sunrise sees none of it, and Kofi's token is useless there.
      const sunrise = await signIn('admin@sunrise.school', 'sunrise');
      const sunriseAuth = { 'X-Tenant': 'sunrise', Authorization: `Bearer ${sunrise.token}` };
      const sunriseUsers = (await http().get('/api/users').set(sunriseAuth).expect(200)).body.data as { email: string }[];
      expect(sunriseUsers.map((u) => u.email)).not.toContain('kofi@northfield.school');
      expect((await http().get('/api/audit').set(sunriseAuth).expect(200)).body.data.items).toEqual(
        expect.not.arrayContaining([expect.objectContaining({ action: 'user.created' })]),
      );
      await http().get('/api/users').set({ ...teacherAuth, 'X-Tenant': 'sunrise' }).expect(401);

      // 6. Every step is in Northfield's audit trail.
      const trail = (await http().get('/api/audit?pageSize=100').set(adminAuth).expect(200)).body.data
        .items as { action: string; actor: { email: string } | null; target: { email: string } | null }[];
      const actions = trail.map((i) => i.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'auth.login.success',
          'auth.password.changed',
          'user.created',
          'user.roles.updated',
        ]),
      );
      expect(actions.filter((a) => a === 'auth.password.changed')).toHaveLength(2);
      expect(trail.find((i) => i.action === 'user.roles.updated')).toMatchObject({
        actor: { email: 'admin@northfield.school' },
        target: { email: 'kofi@northfield.school' },
      });

      // 7. Signing out ends the session.
      await http().post('/api/auth/logout').set('X-Tenant', 'northfield').set('Cookie', first.cookie).expect(200);
      await http().get('/api/users').set(adminAuth).expect(401);
    });

    describe('module registry (Phase 1.5)', () => {
      async function superAdmin() {
        const { token } = await signIn('superadmin@yese.local', null);
        return { Authorization: `Bearer ${token}` };
      }
      async function schoolAdmin(school = 'northfield') {
        const email = school === 'northfield' ? 'admin@northfield.school' : 'admin@sunrise.school';
        const { token } = await signIn(email, school);
        return { 'X-Tenant': school, Authorization: `Bearer ${token}` };
      }
      const setModule = (auth: Record<string, string>, tenantId: string, code: string, active: boolean) =>
        http().put(`/api/platform/schools/${tenantId}/modules/${code}`).set(auth).send({ active });

      it('platform routes are for the Super Admin only', async () => {
        await http().get('/api/platform/schools').expect(401);
        const admin = await schoolAdmin();
        const res = await http().get('/api/platform/schools').set(admin).expect(403);
        expect(res.body.error.code).toBe('SUPER_ADMIN_ONLY');
      });

      it('the Super Admin sees every school with its modules, and the catalogue', async () => {
        const sa = await superAdmin();
        const schools = (await http().get('/api/platform/schools').set(sa).expect(200)).body.data;
        expect(schools).toEqual([
          expect.objectContaining({ slug: 'northfield', activeModules: ['academic', 'core', 'student'] }),
          expect.objectContaining({ slug: 'sunrise', activeModules: ['core', 'student'] }),
        ]);
        const modules = (await http().get('/api/platform/modules').set(sa).expect(200)).body.data;
        expect(modules.find((m: { code: string }) => m.code === 'enrollment').dependsOn).toEqual(['student', 'academic']);
      });

      it('activation needs every dependency, in order (FR-PL-03)', async () => {
        const sa = await superAdmin();
        const refused = await setModule(sa, SUNRISE.id, 'assessment', true).expect(409);
        expect(refused.body.error).toMatchObject({ code: 'MODULE_DEPENDENCY_INACTIVE', missing: ['academic', 'enrollment'] });

        await setModule(sa, SUNRISE.id, 'academic', true).expect(200);
        await setModule(sa, SUNRISE.id, 'enrollment', true).expect(200);
        const done = await setModule(sa, SUNRISE.id, 'assessment', true).expect(200);
        expect(done.body.data.activeModules).toEqual(['academic', 'assessment', 'core', 'enrollment', 'student']);

        const entry = fakeDb.audit.find((a) => a.action === 'module.activated' && a.detail?.module === 'assessment');
        expect(entry).toMatchObject({ tenantId: SUNRISE.id, entity: 'module' });
      });

      it('deactivation is refused while another module needs it; core stays on', async () => {
        const sa = await superAdmin();
        await setModule(sa, NORTHFIELD.id, 'enrollment', true).expect(200);

        const needed = await setModule(sa, NORTHFIELD.id, 'academic', false).expect(409);
        expect(needed.body.error).toMatchObject({ code: 'MODULE_REQUIRED_BY', dependents: ['enrollment'] });

        expect((await setModule(sa, NORTHFIELD.id, 'core', false).expect(400)).body.error.code).toBe('MODULE_CORE');
        expect((await setModule(sa, NORTHFIELD.id, 'nope', true).expect(404)).body.error.code).toBe('MODULE_NOT_FOUND');
        await setModule(sa, '99999999-9999-4999-8999-999999999999', 'student', true).expect(404);
        await http().put(`/api/platform/schools/${NORTHFIELD.id}/modules/student`).set(sa).send({ active: 'yes' }).expect(400);
      });

      it("an inactive module closes its routes and its permissions stop counting (FR-ID-06)", async () => {
        const sa = await superAdmin();
        const admin = await schoolAdmin();

        const closed = await http().get('/api/probe/assessment').set(admin).expect(403);
        expect(closed.body.error.code).toBe('MODULE_INACTIVE');
        await http().get('/api/probe/students').set(admin).expect(200);

        await setModule(sa, NORTHFIELD.id, 'student', false).expect(200);

        const denied = await http().get('/api/probe/students').set(admin).expect(403);
        expect(denied.body.error.code).toBe('PERMISSION_DENIED');
        const me = (await http().get('/api/auth/me').set(admin).expect(200)).body.data;
        expect(me.permissions).not.toContain('student.record.view');
        expect(me.permissions).toContain('core.user.view');

        await setModule(sa, NORTHFIELD.id, 'student', true).expect(200);
        await http().get('/api/probe/students').set(admin).expect(200);
      });

      it("GET /api/modules shows the school's own modules", async () => {
        const admin = await schoolAdmin('sunrise');
        const modules = (await http().get('/api/modules').set(admin).expect(200)).body.data as {
          code: string;
          active: boolean;
          core: boolean;
        }[];
        expect(modules.filter((m) => m.active).map((m) => m.code)).toEqual(['core', 'student']);
        expect(modules.find((m) => m.code === 'core')?.core).toBe(true);

        const sa = await superAdmin();
        await http().get('/api/modules').set(sa).expect(400);
      });
    });

    describe('schools: create, suspend, reactivate (FR-PL-01, FR-PL-02)', () => {
      const OTHER_ID = '99999999-9999-4999-8999-999999999999';
      const NEW_SCHOOL = {
        name: '  Hillside   College ',
        slug: ' Hillside ',
        type: 'secondary',
        adminEmail: 'Head@Hillside.school',
        adminFirstName: 'Ama',
        adminLastName: 'Tabi',
      };

      async function superAdmin() {
        const { token } = await signIn('superadmin@yese.local', null);
        return { Authorization: `Bearer ${token}` };
      }

      beforeEach(() => {
        fakeDb.permissions = [
          'core.user.view',
          'core.user.manage',
          'core.role.manage',
          'core.audit.view',
          'student.record.view',
          'staff.record.view',
          'academic.structure.view',
          'student.portal.view',
        ].map((code, i) => ({ id: `f0000000-0000-4000-8000-00000000000${i}`, code }));
      });

      it('only the Super Admin can create or suspend a school', async () => {
        await http().post('/api/platform/schools').send(NEW_SCHOOL).expect(401);
        const { token } = await signIn('admin@northfield.school');
        const admin = { 'X-Tenant': 'northfield', Authorization: `Bearer ${token}` };
        const res = await http().post('/api/platform/schools').set(admin).send(NEW_SCHOOL).expect(403);
        expect(res.body.error.code).toBe('SUPER_ADMIN_ONLY');
        await http().patch(`/api/platform/schools/${SUNRISE.id}/status`).set(admin).send({ status: 'suspended' }).expect(403);
      });

      it('creates the school, its four base roles and a first administrator who must change the password', async () => {
        const sa = await superAdmin();
        // Unknown before, and that answer is cached: creating the school must clear it.
        await http().get('/api/tenant/current').set('X-Tenant', 'hillside').expect(404);

        const res = await http().post('/api/platform/schools').set(sa).send(NEW_SCHOOL).expect(201);
        const { school, admin, temporaryPassword } = res.body.data;
        expect(school).toMatchObject({ slug: 'hillside', name: 'Hillside College', type: 'secondary', status: 'active', activeModules: ['core'] });
        expect(admin).toEqual({ email: 'head@hillside.school', firstName: 'Ama', lastName: 'Tabi' });
        expect(temporaryPassword).toMatch(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/);

        // It starts with 500 message credits, on its ledger (FR-PL-04).
        expect(fakeDb.tenants.find((t) => t.id === school.id)!.messageCredits).toBe(500);
        expect(fakeDb.creditMovements.rows.filter((m) => m.tenantId === school.id).map((m) => [m.kind, m.balanceAfter])).toEqual([['opening', 500]]);

        const roles = fakeDb.roles.filter((r) => r.tenantId === school.id);
        expect(roles.map((r) => r.name).sort()).toEqual(['Administrator', 'Parent', 'Staff / Teacher', 'Student']);
        // Everything but the parent portal, which the Parent role gets.
        expect(roles.find((r) => r.archetype === 'admin')!.permissions).toHaveLength(fakeDb.permissions.length - 1);
        expect(roles.find((r) => r.archetype === 'staff')!.permissions.sort()).toEqual([
          'academic.structure.view',
          'staff.record.view',
          'student.record.view',
        ]);
        expect(roles.find((r) => r.archetype === 'parent')!.permissions).toEqual(['student.portal.view']);

        const audit = fakeDb.audit.find((a) => a.action === 'tenant.created');
        expect(audit).toMatchObject({ tenantId: school.id, entity: 'tenant', entityId: school.id, detail: { slug: 'hillside' } });

        const login = await signIn('head@hillside.school', 'hillside', temporaryPassword);
        expect(login.res.body.data.user).toMatchObject({
          mustChangePassword: true,
          school: { id: school.id, slug: 'hillside', name: 'Hillside College' },
        });
        expect(login.res.body.data.user.roles.map((r: { name: string }) => r.name)).toEqual(['Administrator']);

        const schools = (await http().get('/api/platform/schools').set(sa).expect(200)).body.data;
        expect(schools.map((s: { slug: string }) => s.slug)).toEqual(['hillside', 'northfield', 'sunrise']);
      });

      it('refuses taken, reserved or badly formed school codes', async () => {
        const sa = await superAdmin();
        const send = (body: object) => http().post('/api/platform/schools').set(sa).send({ ...NEW_SCHOOL, ...body });

        expect((await send({ slug: 'Northfield' }).expect(409)).body.error.code).toBe('SLUG_TAKEN');
        expect((await send({ slug: 'admin' }).expect(400)).body.error.code).toBe('SLUG_RESERVED');
        expect((await send({ slug: 'hill side' }).expect(400)).body.error.code).toBe('SLUG_INVALID');
        expect((await send({ slug: 'hi' }).expect(400)).body.error.code).toBe('SLUG_INVALID');
        await send({ type: 'college' }).expect(400);
        await send({ adminEmail: 'not-an-email' }).expect(400);
        await send({ name: '   ' }).expect(400);
        expect(fakeDb.tenants).toHaveLength(2);
      });

      it('suspending closes the school at once and signs everyone out; reactivating opens it again', async () => {
        const sa = await superAdmin();
        const { token } = await signIn('admin@sunrise.school', 'sunrise');
        const sunrise = { 'X-Tenant': 'sunrise', Authorization: `Bearer ${token}` };
        await http().get('/api/auth/me').set(sunrise).expect(200); // the school is now cached as active

        const suspended = await http().patch(`/api/platform/schools/${SUNRISE.id}/status`).set(sa).send({ status: 'suspended' }).expect(200);
        expect(suspended.body.data).toMatchObject({ slug: 'sunrise', status: 'suspended' });

        const blocked = await http().get('/api/auth/me').set(sunrise).expect(403);
        expect(blocked.body.error.code).toBe('SCHOOL_SUSPENDED');
        await http().post('/api/auth/login').set('X-Tenant', 'sunrise').send({ email: 'admin@sunrise.school', password: PASSWORD }).expect(403);
        const sessions = fakeDb.sessions.filter((s) => s.tenantId === SUNRISE.id);
        expect(sessions.length).toBeGreaterThan(0);
        expect(sessions.every((s) => s.revokedReason === 'school_suspended')).toBe(true);

        // Other schools are not affected.
        await signIn('admin@northfield.school');

        await http().patch(`/api/platform/schools/${SUNRISE.id}/status`).set(sa).send({ status: 'active' }).expect(200);
        await signIn('admin@sunrise.school', 'sunrise');
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['tenant.suspended', 'tenant.reactivated']));

        await http().patch(`/api/platform/schools/${OTHER_ID}/status`).set(sa).send({ status: 'active' }).expect(404);
        await http().patch(`/api/platform/schools/${SUNRISE.id}/status`).set(sa).send({ status: 'closed' }).expect(400);
      });

      it('billing cycles: invoices each period once, paid with a reference or voided with a reason (FR-PL-02)', async () => {
        const sa = await superAdmin();
        const north = fakeDb.tenants.find((t) => t.id === NORTHFIELD.id) as unknown as Record<string, unknown>;
        const sun = fakeDb.tenants.find((t) => t.id === SUNRISE.id) as unknown as Record<string, unknown>;
        // Northfield (Standard, 50 000 a month) was last invoiced up to two months ago; Sunrise is on trial.
        const now = new Date();
        const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, Math.min(now.getUTCDate(), 28)));
        Object.assign(north, { plan: 'standard', billingCycle: 'monthly', billedUntil: from });
        Object.assign(sun, { plan: 'trial' });

        const { token } = await signIn('admin@northfield.school');
        const admin = { 'X-Tenant': 'northfield', Authorization: `Bearer ${token}` };
        await http().post('/api/platform/billing/run').set(admin).expect(403);

        const run = (await http().post('/api/platform/billing/run').set(sa).expect(200)).body.data;
        expect(run.issued.map((i: any) => [i.school, i.amount])).toEqual([
          [NORTHFIELD.name, 50000],
          [NORTHFIELD.name, 50000],
          [NORTHFIELD.name, 50000],
        ]);
        expect(run.issued[0].periodStart).toBe(from.toISOString().slice(0, 10));
        expect(run.issued.map((i: any) => i.number)).toEqual([1, 2, 3].map((n) => `YESE-${now.getUTCFullYear()}-0000${n}`));
        // Trial: the period passes without an invoice.
        expect(fakeDb.platformInvoices.rows.filter((r) => r.tenantId === SUNRISE.id)).toHaveLength(0);
        expect(sun.billedUntil).toBeInstanceOf(Date);

        // Running again bills nothing; a run that raced another one is refused by the database, not billed twice.
        expect((await http().post('/api/platform/billing/run').set(sa).expect(200)).body.data.issued).toEqual([]);
        const until = north.billedUntil;
        north.billedUntil = from;
        expect((await http().post('/api/platform/billing/run').set(sa).expect(200)).body.data).toMatchObject({ issued: [], busy: [NORTHFIELD.name] });
        north.billedUntil = until;
        expect(fakeDb.platformInvoices.rows).toHaveLength(3);

        const overview = (await http().get('/api/platform/billing').set(sa).expect(200)).body.data;
        expect(overview.totals.open).toEqual({ count: 3, amount: 150000 });
        expect(overview.totals.overdue.count).toBeGreaterThanOrEqual(1);
        expect(overview.schools.find((x: any) => x.school.id === NORTHFIELD.id)).toMatchObject({ planName: 'Standard', cycle: 'monthly', monthly: 50000, price: null });

        // Billing settings: a known cycle, a whole price.
        await http().put(`/api/platform/schools/${NORTHFIELD.id}/billing`).set(sa).send({ cycle: 'weekly' }).expect(400);
        expect((await http().put(`/api/platform/schools/${NORTHFIELD.id}/billing`).set(sa).send({ cycle: 'quarterly', price: -5 }).expect(400)).body.error.code).toBe('PRICE_INVALID');
        expect((await http().put(`/api/platform/schools/${NORTHFIELD.id}/billing`).set(sa).send({ cycle: 'quarterly', price: 40000 }).expect(200)).body.data).toMatchObject({
          cycle: 'quarterly',
          price: 40000,
          periodAmount: 120000,
        });

        // Paid with the payment's reference; never twice; not in the future.
        const [first, second] = (await http().get('/api/platform/invoices').set(sa).expect(200)).body.data.sort((a: any, b: any) => a.number.localeCompare(b.number));
        expect(first).toMatchObject({ status: 'open', overdue: true, school: { slug: 'northfield' }, issuedByName: expect.any(String) });
        expect((await http().post(`/api/platform/invoices/${first.id}/pay`).set(sa).send({ reference: 'x' }).expect(400)).body.error.code).toBe('REFERENCE_REQUIRED');
        expect((await http().post(`/api/platform/invoices/${first.id}/pay`).set(sa).send({ reference: 'BANK-TRF-0091', paidOn: '2999-01-01' }).expect(400)).body.error.code).toBe('DATE_INVALID');
        expect((await http().post(`/api/platform/invoices/${first.id}/pay`).set(sa).send({ reference: ' BANK-TRF-0091 ' }).expect(200)).body.data).toMatchObject({ status: 'paid', paymentReference: 'BANK-TRF-0091', overdue: false });
        expect((await http().post(`/api/platform/invoices/${first.id}/pay`).set(sa).send({ reference: 'BANK-TRF-0091' }).expect(409)).body.error.code).toBe('INVOICE_NOT_OPEN');

        // Voided with a reason; a paid invoice is never voided.
        expect((await http().post(`/api/platform/invoices/${first.id}/void`).set(sa).send({ reason: 'Charged on the wrong plan' }).expect(409)).body.error.code).toBe('INVOICE_PAID');
        expect((await http().post(`/api/platform/invoices/${second.id}/void`).set(sa).send({ reason: 'wrong' }).expect(400)).body.error.code).toBe('REASON_REQUIRED');
        expect((await http().post(`/api/platform/invoices/${second.id}/void`).set(sa).send({ reason: 'School closed for the strike month' }).expect(200)).body.data).toMatchObject({ status: 'void' });
        expect((await http().get('/api/platform/invoices?status=void').set(sa).expect(200)).body.data.map((i: any) => i.number)).toEqual([second.number]);

        // A custom plan without a price is not invoiced and is reported.
        Object.assign(sun, { plan: 'custom', billingPrice: null, billedUntil: from });
        expect((await http().post('/api/platform/billing/run').set(sa).expect(200)).body.data.noPrice).toEqual([SUNRISE.name]);

        // The school reads its own subscription with the settings permission.
        await http().get('/api/school/subscription').set(admin).expect(403);
        const role = fakeDb.roles.find((r) => r.id === ROLE_ADMIN)!;
        role.permissions = [...role.permissions, 'core.settings.manage'];
        const mine = (await http().get('/api/school/subscription').set(admin).expect(200)).body.data;
        expect(mine).toMatchObject({ planName: 'Standard', cycleName: 'Quarterly', currency: 'XAF', open: { count: 1, amount: 50000 } });
        expect(mine.invoices.map((i: any) => i.status).sort()).toEqual(['open', 'paid', 'void']);
        expect(mine.invoices[0]).not.toHaveProperty('school');
        await http().get('/api/platform/invoices').set(admin).expect(403);

        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['tenant.invoice.issued', 'tenant.billing.changed', 'tenant.invoice.paid', 'tenant.invoice.voided']));

        // Automatic suspension: an invoice unpaid 30 days after its due date suspends the school...
        const day = (n: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + n));
        const late = { id: '99999999-9999-4999-8999-99999999aa01', tenantId: NORTHFIELD.id, number: 'YESE-2020-00001', plan: 'standard', planName: 'Standard', cycle: 'monthly', periodStart: day(-50), periodEnd: day(-20), amount: 50000, status: 'open', dueOn: day(-36), issuedByName: 'YESE billing', createdAt: day(-50), updatedAt: day(-50) };
        fakeDb.platformInvoices.rows.push({ ...late, paidOn: null, paymentReference: null, voidReason: null, settledByName: null });
        Object.assign(north, { autoSuspend: true, autoSuspendPausedUntil: null });
        expect(mine.suspendsOn).toBeNull();
        expect((await http().put(`/api/platform/schools/${SUNRISE.id}/billing`).set(sa).send({ cycle: 'monthly', autoSuspend: false }).expect(200)).body.data).toMatchObject({ autoSuspend: false });
        expect((await http().post('/api/platform/billing/run').set(sa).expect(200)).body.data.suspended).toEqual([NORTHFIELD.name]);
        expect(north).toMatchObject({ status: 'suspended', suspendedReason: 'overdue' });
        expect(fakeDb.audit.find((e) => e.action === 'tenant.suspended')).toMatchObject({ actorUserId: null, detail: expect.objectContaining({ reason: 'overdue', automatic: true, invoices: ['YESE-2020-00001'] }) });
        // (its people are signed out and the school is closed)
        expect([401, 403]).toContain((await http().get('/api/school/subscription').set(admin)).status);
        // ...and paying it reactivates the school.
        await http().post(`/api/platform/invoices/${late.id}/pay`).set(sa).send({ reference: 'BANK-LATE-7' }).expect(200);
        expect(north).toMatchObject({ status: 'active', suspendedReason: null });
        // Reactivated by hand: no new automatic suspension for 14 days.
        fakeDb.platformInvoices.rows.push({ ...late, id: '99999999-9999-4999-8999-99999999aa02', number: 'YESE-2020-00002', periodStart: day(-49), paidOn: null, paymentReference: null, voidReason: null, settledByName: null });
        expect((await http().post('/api/platform/billing/run').set(sa).expect(200)).body.data.suspended).toEqual([NORTHFIELD.name]);
        await http().patch(`/api/platform/schools/${NORTHFIELD.id}/status`).set(sa).send({ status: 'active' }).expect(200);
        expect(north.autoSuspendPausedUntil).toBeInstanceOf(Date);
        expect((await http().post('/api/platform/billing/run').set(sa).expect(200)).body.data.suspended).toEqual([]);
        expect(north.status).toBe('active');
      });

      it('school data export: everything the school owns, never secrets; confidential data only for the school', async () => {
        const sa = await superAdmin();
        const now = new Date();
        fakeDb.studentHealth.rows.push({ id: '99999999-9999-4999-8999-99999999bb01', tenantId: NORTHFIELD.id, studentId: '99999999-9999-4999-8999-99999999bb02', allergies: 'Peanuts', updatedByName: 'M. Ndzana', createdAt: now, updatedAt: now });
        fakeDb.studentHealth.rows.push({ id: '99999999-9999-4999-8999-99999999bb03', tenantId: SUNRISE.id, studentId: '99999999-9999-4999-8999-99999999bb04', allergies: 'Penicillin', updatedByName: 'X', createdAt: now, updatedAt: now });

        // The Super Admin's package: no secrets, no confidential data, only this school's rows.
        const res = await http().get(`/api/platform/schools/${NORTHFIELD.id}/export`).set(sa).expect(200);
        expect(res.headers['content-disposition']).toContain(`yese-northfield-${now.toISOString().slice(0, 10)}.json`);
        const pkg = res.body;
        expect(pkg).toMatchObject({ format: 'yese-school-export', version: 1, confidentialIncluded: false, school: { slug: 'northfield' } });
        expect(pkg.data.User.length).toBeGreaterThan(0);
        expect(pkg.data.User.every((u: any) => u.tenantId === NORTHFIELD.id)).toBe(true);
        expect(pkg.data.Session).toBeUndefined();
        expect(res.text).not.toContain('passwordHash');
        expect(res.text).not.toContain(passwordHash);
        expect(pkg.data.StudentHealth).toEqual([]);
        expect(pkg.withheld.join(' ')).toContain('Health records');
        await http().get('/api/platform/schools/99999999-9999-4999-8999-99999999bb09/export').set(sa).expect(404);

        // The school's own package, by its management: confidential data included (they may see health records)...
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'student.health.view', 'core.settings.manage'];
        }
        const { token } = await signIn('admin@northfield.school');
        const admin = { 'X-Tenant': 'northfield', Authorization: `Bearer ${token}` };
        await http().get(`/api/platform/schools/${NORTHFIELD.id}/export`).set(admin).expect(403);
        const own = (await http().get('/api/school/export').set(admin).expect(200)).body;
        expect(own).toMatchObject({ confidentialIncluded: true });
        expect(own.data.StudentHealth.map((h: any) => h.allergies)).toEqual(['Peanuts']);
        // ...not by a teacher.
        const teacherToken = (await signIn('teacher@northfield.school')).token;
        await http().get('/api/school/export').set({ 'X-Tenant': 'northfield', Authorization: `Bearer ${teacherToken}` }).expect(403);
        expect(fakeDb.audit.filter((e) => e.action === 'tenant.exported').map((e) => (e.detail as any).by)).toEqual(['platform', 'school']);
      });
    });

    describe('staff (Phase 2)', () => {
      const STAFF = ['staff.record.edit', 'staff.record.view'];
      const OTHER_ID = '99999999-9999-4999-8999-999999999999';

      async function as(email: string, school = 'northfield') {
        const { token } = await signIn(email, school);
        return { 'X-Tenant': school, Authorization: `Bearer ${token}` };
      }
      const admin = () => as('admin@northfield.school');
      const post = (auth: Record<string, string>, body: object) => http().post('/api/staff').set(auth).send(body);
      const patch = (auth: Record<string, string>, url: string, body: object) =>
        http().patch(`/api/staff${url}`).set(auth).send(body);
      const get = (auth: Record<string, string>, url = '') => http().get(`/api/staff${url}`).set(auth);
      const BRENDA = {
        firstName: ' Brenda ',
        lastName: 'Ngwa',
        position: 'Mathematics   teacher',
        email: 'B.Ngwa@Northfield.school',
        phone: ' +237 677 12 34 56',
        hireDate: '2019-09-02',
      };

      beforeEach(() => {
        fakeDb.modules.push({ code: 'staff', name: 'Staff', category: 'business', dependsOn: [] });
        fakeDb.activate(NORTHFIELD.id, ['staff']);
        app.get(ModuleRegistryService).invalidateAll();
        // Northfield's administrator manages staff; the teacher may only read the list.
        for (const role of fakeDb.roles) {
          if (role.id === ROLE_ADMIN) role.permissions = [...ADMIN_PERMISSIONS, ...STAFF];
          if (role.id === ROLE_SUNRISE_ADMIN) role.permissions = [...ADMIN_PERMISSIONS, ...STAFF];
          if (role.id === ROLE_TEACHER) role.permissions = [...role.permissions, 'staff.record.view'];
        }
      });

      it('needs the Staff module and the staff permissions', async () => {
        await http().get('/api/staff').set('X-Tenant', 'northfield').expect(401);

        const sunrise = await as('admin@sunrise.school', 'sunrise');
        expect((await get(sunrise).expect(403)).body.error.code).toBe('MODULE_INACTIVE');

        const teacher = await as('teacher@northfield.school');
        await get(teacher).expect(200);
        expect((await post(teacher, BRENDA).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        await get(teacher, '/accounts').expect(403);
      });

      it('creates staff with a generated number, cleaned fields and an audit entry', async () => {
        const auth = await admin();
        const first = (await post(auth, BRENDA).expect(201)).body.data;
        expect(first).toMatchObject({
          staffNumber: 'STF-0001',
          firstName: 'Brenda',
          lastName: 'Ngwa',
          fullName: 'Ngwa Brenda',
          position: 'Mathematics teacher',
          email: 'b.ngwa@northfield.school',
          phone: '+237 677 12 34 56',
          category: 'teaching',
          status: 'active',
          hireDate: '2019-09-02',
          account: null,
        });

        const own = (await post(auth, { firstName: 'Peter', lastName: 'Achu', position: 'Bursar', category: 'non_teaching', staffNumber: ' nf/2017/01 ' }).expect(201)).body.data;
        expect(own).toMatchObject({ staffNumber: 'NF/2017/01', category: 'non_teaching', email: null, phone: null, hireDate: null });

        const next = (await post(auth, { firstName: 'Grace', lastName: 'Mbah', position: 'English teacher' }).expect(201)).body.data;
        expect(next.staffNumber).toBe('STF-0002');

        const taken = await post(auth, { ...BRENDA, staffNumber: 'stf-0001' }).expect(409);
        expect(taken.body.error.code).toBe('STAFF_NUMBER_TAKEN');
        expect((await post(auth, { ...BRENDA, staffNumber: 'a' }).expect(400)).body.error.code).toBe('STAFF_NUMBER_INVALID');
        expect((await post(auth, { ...BRENDA, phone: '123' }).expect(400)).body.error.code).toBe('PHONE_INVALID');
        expect((await post(auth, { ...BRENDA, hireDate: '2019-02-30' }).expect(400)).body.error.code).toBe('DATE_INVALID');
        await post(auth, { ...BRENDA, category: 'cleaner' }).expect(400);
        await post(auth, { ...BRENDA, position: '  ' }).expect(400);
        await post(auth, { ...BRENDA, salary: 100000 }).expect(400);

        const entry = fakeDb.audit.find((a) => a.action === 'staff.created' && a.entityId === first.id);
        expect(entry).toMatchObject({ tenantId: NORTHFIELD.id, entity: 'staff', detail: { staffNumber: 'STF-0001' } });
      });

      it('lists by name, searches and filters', async () => {
        const auth = await admin();
        await post(auth, BRENDA).expect(201);
        await post(auth, { firstName: 'Éric', lastName: 'Abena', position: 'Bursar', category: 'non_teaching' }).expect(201);
        const paul = (await post(auth, { firstName: 'Paul', lastName: 'Zama', position: 'History teacher' }).expect(201)).body.data;
        await patch(auth, `/${paul.id}/status`, { status: 'inactive' }).expect(200);

        const names = (res: { body: { data: { lastName: string }[] } }) => res.body.data.map((s) => s.lastName);
        expect(names(await get(auth).expect(200))).toEqual(['Abena', 'Ngwa', 'Zama']);
        expect(names(await get(auth, '?status=active').expect(200))).toEqual(['Abena', 'Ngwa']);
        expect(names(await get(auth, '?category=teaching').expect(200))).toEqual(['Ngwa', 'Zama']);
        expect(names(await get(auth, '?search=eric').expect(200))).toEqual(['Abena']);
        expect(names(await get(auth, '?search=brenda%20math').expect(200))).toEqual(['Ngwa']);
        await get(auth, '?status=gone').expect(400);
      });

      it('edits a record, clears optional fields and keeps numbers unique', async () => {
        const auth = await admin();
        const brenda = (await post(auth, BRENDA).expect(201)).body.data;
        const grace = (await post(auth, { firstName: 'Grace', lastName: 'Mbah', position: 'English teacher' }).expect(201)).body.data;

        const edited = (await patch(auth, `/${brenda.id}`, { position: 'Head of Mathematics', phone: null, hireDate: null }).expect(200)).body.data;
        expect(edited).toMatchObject({ position: 'Head of Mathematics', phone: null, hireDate: null, email: 'b.ngwa@northfield.school' });
        const entry = fakeDb.audit.filter((a) => a.action === 'staff.updated').pop();
        expect(entry?.detail).toEqual({ changed: ['hireDate', 'phone', 'position'] });

        const before = fakeDb.audit.length;
        await patch(auth, `/${brenda.id}`, { position: 'Head of Mathematics' }).expect(200);
        expect(fakeDb.audit.length).toBe(before); // nothing changed, nothing recorded

        const clash = await patch(auth, `/${grace.id}`, { staffNumber: 'STF-0001' }).expect(409);
        expect(clash.body.error.code).toBe('STAFF_NUMBER_TAKEN');
        await patch(auth, `/${grace.id}`, { staffNumber: 'STF-0100' }).expect(200);
        expect((await get(auth, `/${OTHER_ID}`).expect(404)).body.error.code).toBe('STAFF_NOT_FOUND');
        await get(auth, '/not-a-uuid').expect(400);
      });

      it('links a staff record to one user account of the same school', async () => {
        const auth = await admin();
        const brenda = (await post(auth, BRENDA).expect(201)).body.data;
        const grace = (await post(auth, { firstName: 'Grace', lastName: 'Mbah', position: 'English teacher' }).expect(201)).body.data;
        const teacher = fakeDb.users.find((u) => u.email === 'teacher@northfield.school')!;
        const sunriseAdmin = fakeDb.users.find((u) => u.email === 'admin@sunrise.school')!;

        const accounts = (await get(auth, '/accounts').expect(200)).body.data as { email: string }[];
        expect(accounts.map((a) => a.email)).toContain('teacher@northfield.school');
        expect(accounts.map((a) => a.email)).not.toContain('gone@northfield.school'); // disabled
        expect(accounts.map((a) => a.email)).not.toContain('admin@sunrise.school'); // other school

        const linked = (await http().put(`/api/staff/${brenda.id}/account`).set(auth).send({ userId: teacher.id }).expect(200)).body.data;
        expect(linked.account).toEqual({ id: teacher.id, email: 'teacher@northfield.school', status: 'active' });
        expect(((await get(auth, '/accounts')).body.data as { id: string }[]).map((a) => a.id)).not.toContain(teacher.id);

        const twice = await http().put(`/api/staff/${grace.id}/account`).set(auth).send({ userId: teacher.id }).expect(409);
        expect(twice.body.error.code).toBe('ACCOUNT_ALREADY_LINKED');
        const foreign = await http().put(`/api/staff/${grace.id}/account`).set(auth).send({ userId: sunriseAdmin.id }).expect(400);
        expect(foreign.body.error.code).toBe('USER_NOT_FOUND');

        const unlinked = (await http().put(`/api/staff/${brenda.id}/account`).set(auth).send({ userId: null }).expect(200)).body.data;
        expect(unlinked.account).toBeNull();
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['staff.account.linked', 'staff.account.unlinked']));
      });

      it("a school never sees another school's staff", async () => {
        const auth = await admin();
        const brenda = (await post(auth, BRENDA).expect(201)).body.data;

        fakeDb.activate(SUNRISE.id, ['staff']);
        app.get(ModuleRegistryService).invalidateAll();
        const sunrise = await as('admin@sunrise.school', 'sunrise');
        expect((await get(sunrise).expect(200)).body.data).toEqual([]);
        await get(sunrise, `/${brenda.id}`).expect(404);
        await patch(sunrise, `/${brenda.id}`, { position: 'Hacked' }).expect(404);
        await patch(sunrise, `/${brenda.id}/status`, { status: 'inactive' }).expect(404);

        // Sunrise numbers its own staff from STF-0001 too.
        const own = (await post(sunrise, { firstName: 'Ada', lastName: 'Ebot', position: 'Biology teacher' }).expect(201)).body.data;
        expect(own.staffNumber).toBe('STF-0001');
        expect(fakeDb.staffMembers.rows.find((r) => r.id === brenda.id)).toMatchObject({ tenantId: NORTHFIELD.id, position: 'Mathematics teacher' });
      });
    });

    describe('academic structure (Phase 2)', () => {
      const ACADEMIC = ['academic.structure.manage', 'academic.structure.view'];
      const OTHER_ID = '99999999-9999-4999-8999-999999999999';

      async function as(email: string, school = 'northfield') {
        const { token } = await signIn(email, school);
        return { 'X-Tenant': school, Authorization: `Bearer ${token}` };
      }
      const admin = () => as('admin@northfield.school');
      const post = (auth: Record<string, string>, url: string, body: object) =>
        http().post(`/api/academic${url}`).set(auth).send(body);
      const patch = (auth: Record<string, string>, url: string, body: object) =>
        http().patch(`/api/academic${url}`).set(auth).send(body);
      const del = (auth: Record<string, string>, url: string) => http().delete(`/api/academic${url}`).set(auth);
      const get = (auth: Record<string, string>, url: string) => http().get(`/api/academic${url}`).set(auth);

      beforeEach(() => {
        // Northfield's administrator manages the structure; the teacher may only read it.
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...ADMIN_PERMISSIONS, ...ACADEMIC];
          if (role.id === ROLE_TEACHER) role.permissions = [...role.permissions, 'academic.structure.view'];
        }
      });

      it('needs the Academic module and the academic permissions', async () => {
        await http().get('/api/academic/years').set('X-Tenant', 'northfield').expect(401);

        const sunrise = await as('admin@sunrise.school', 'sunrise');
        expect((await get(sunrise, '/years').expect(403)).body.error.code).toBe('MODULE_INACTIVE');

        const teacher = await as('teacher@northfield.school');
        await get(teacher, '/years').expect(200);
        await get(teacher, '/classes').expect(200);
        const denied = await post(teacher, '/classes', { name: 'Form 1', level: 1 }).expect(403);
        expect(denied.body.error.code).toBe('PERMISSION_DENIED');

        const me = (await http().get('/api/auth/me').set(teacher).expect(200)).body.data;
        expect(me.permissions).toContain('academic.structure.view');
      });

      it('academic years: the first becomes current, names and dates are checked, one current year', async () => {
        const auth = await admin();
        const first = await post(auth, '/years', { name: '2026-2027', startDate: '2026-09-07', endDate: '2027-06-30' }).expect(201);
        expect(first.body.data).toMatchObject({ name: '2026-2027', isCurrent: true, startDate: '2026-09-07', terms: [] });

        const older = await post(auth, '/years', { name: '2025-2026', startDate: '2025-09-08', endDate: '2026-06-30' }).expect(201);
        expect(older.body.data.isCurrent).toBe(false);

        const taken = await post(auth, '/years', { name: ' 2026-2027 ', startDate: '2027-09-06', endDate: '2028-06-30' }).expect(409);
        expect(taken.body.error.code).toBe('NAME_TAKEN');
        const overlap = await post(auth, '/years', { name: 'Calendar 2026', startDate: '2026-01-01', endDate: '2026-12-31' }).expect(409);
        expect(overlap.body.error.code).toBe('YEARS_OVERLAP');

        const backwards = await post(auth, '/years', { name: 'X', startDate: '2028-06-30', endDate: '2027-09-06' }).expect(400);
        expect(backwards.body.error.code).toBe('DATES_INVALID');
        const impossible = await post(auth, '/years', { name: 'X', startDate: '2027-02-30', endDate: '2027-06-30' }).expect(400);
        expect(impossible.body.error.code).toBe('DATE_INVALID');
        const tooLong = await post(auth, '/years', { name: 'X', startDate: '2027-09-06', endDate: '2029-06-30' }).expect(400);
        expect(tooLong.body.error.code).toBe('YEAR_TOO_LONG');
        await post(auth, '/years', { name: 'X', startDate: '06/09/2027', endDate: '2028-06-30' }).expect(400);

        await http().post(`/api/academic/years/${older.body.data.id}/current`).set(auth).expect(200);
        const years = (await get(auth, '/years').expect(200)).body.data as { name: string; isCurrent: boolean }[];
        expect(years.map((y) => [y.name, y.isCurrent])).toEqual([
          ['2026-2027', false],
          ['2025-2026', true],
        ]);
        expect((await get(auth, '/current').expect(200)).body.data.year).toMatchObject({ name: '2025-2026' });

        const current = await del(auth, `/years/${older.body.data.id}`).expect(409);
        expect(current.body.error.code).toBe('YEAR_IS_CURRENT');
        await del(auth, `/years/${first.body.data.id}`).expect(200);
        expect((await get(auth, '/years')).body.data).toHaveLength(1);
      });

      it('terms stay inside their year and never overlap', async () => {
        const auth = await admin();
        const current = (await post(auth, '/years', { name: '2026-2027', startDate: '2026-09-07', endDate: '2027-06-30' })).body.data;
        const next = (await post(auth, '/years', { name: '2027-2028', startDate: '2027-09-06', endDate: '2028-06-30' })).body.data;

        await post(auth, `/years/${current.id}/terms`, { name: 'Second Term', startDate: '2027-01-04', endDate: '2027-03-26' }).expect(201);
        const year = (await post(auth, `/years/${current.id}/terms`, { name: 'First Term', startDate: '2026-09-07', endDate: '2026-12-11' }).expect(201)).body.data;
        expect(year.terms.map((t: { name: string }) => t.name)).toEqual(['First Term', 'Second Term']);

        const overlap = await post(auth, `/years/${current.id}/terms`, { name: 'Mock exams', startDate: '2026-12-11', endDate: '2026-12-18' }).expect(409);
        expect(overlap.body.error).toMatchObject({ code: 'TERMS_OVERLAP', with: 'First Term' });
        const outside = await post(auth, `/years/${current.id}/terms`, { name: 'Summer', startDate: '2027-07-01', endDate: '2027-08-15' }).expect(400);
        expect(outside.body.error.code).toBe('TERM_OUTSIDE_YEAR');
        const sameName = await post(auth, `/years/${current.id}/terms`, { name: 'first term', startDate: '2027-04-12', endDate: '2027-06-30' }).expect(409);
        expect(sameName.body.error.code).toBe('NAME_TAKEN');

        const shrink = await patch(auth, `/years/${current.id}`, { endDate: '2027-02-28' }).expect(409);
        expect(shrink.body.error).toMatchObject({ code: 'YEAR_TERMS_OUTSIDE', terms: ['Second Term'] });

        const third = await post(auth, `/years/${next.id}/terms`, { name: 'First Term', startDate: '2027-09-06', endDate: '2027-12-10' }).expect(201);
        expect((await del(auth, `/years/${next.id}`).expect(409)).body.error.code).toBe('YEAR_NOT_EMPTY');
        const termId = third.body.data.terms[0].id;
        const renamed = await patch(auth, `/terms/${termId}`, { name: 'Term 1' }).expect(200);
        expect(renamed.body.data.terms[0]).toMatchObject({ name: 'Term 1', startDate: '2027-09-06' });
        await del(auth, `/terms/${termId}`).expect(200);
        await del(auth, `/years/${next.id}`).expect(200);
        await patch(auth, `/terms/${OTHER_ID}`, { name: 'Ghost' }).expect(404);
      });

      it('classes, sections and subjects with coefficients', async () => {
        const auth = await admin();
        const math = (await post(auth, '/subjects', { code: ' math ', name: 'Mathematics' }).expect(201)).body.data;
        expect(math).toMatchObject({ code: 'MATH', name: 'Mathematics', classCount: 0 });
        const eng = (await post(auth, '/subjects', { code: 'ENG', name: 'English Language' }).expect(201)).body.data;
        expect((await post(auth, '/subjects', { code: 'Math', name: 'Maths' }).expect(409)).body.error.code).toBe('CODE_TAKEN');
        await post(auth, '/subjects', { code: 'MATHS AND MORE', name: 'X' }).expect(400);

        const form1 = (await post(auth, '/classes', { name: 'Form 1', level: 1 }).expect(201)).body.data;
        await post(auth, '/classes', { name: 'Form 2', level: 2 }).expect(201);
        expect((await post(auth, '/classes', { name: 'form  1', level: 3 }).expect(409)).body.error.code).toBe('NAME_TAKEN');

        await post(auth, `/classes/${form1.id}/sections`, { name: 'B' }).expect(201);
        const withA = (await post(auth, `/classes/${form1.id}/sections`, { name: 'A', capacity: 45 }).expect(201)).body.data;
        expect(withA.sections.map((s: { label: string }) => s.label)).toEqual(['Form 1 A', 'Form 1 B']);
        expect((await post(auth, `/classes/${form1.id}/sections`, { name: 'a' }).expect(409)).body.error.code).toBe('NAME_TAKEN');

        const put = (subjects: object[]) => http().put(`/api/academic/classes/${form1.id}/subjects`).set(auth).send({ subjects });
        const set = await put([
          { subjectId: math.id, coefficient: 4 },
          { subjectId: eng.id, coefficient: 3 },
        ]).expect(200);
        expect(set.body.data.subjects.map((s: { code: string }) => s.code)).toEqual(['ENG', 'MATH']);
        expect(set.body.data.totalCoefficient).toBe(7);
        expect((await put([{ subjectId: math.id, coefficient: 4 }, { subjectId: math.id, coefficient: 2 }]).expect(400)).body.error.code).toBe(
          'DUPLICATE_SUBJECT',
        );
        expect((await put([{ subjectId: OTHER_ID, coefficient: 2 }]).expect(400)).body.error.code).toBe('UNKNOWN_SUBJECT');
        await put([{ subjectId: math.id, coefficient: 0 }]).expect(400);

        const classes = (await get(auth, '/classes').expect(200)).body.data;
        expect(classes.map((c: { name: string }) => c.name)).toEqual(['Form 1', 'Form 2']);
        expect(classes[0].sections[0]).toMatchObject({ name: 'A', capacity: 45 });
        const sections = (await get(auth, '/sections').expect(200)).body.data;
        expect(sections.map((s: { label: string }) => s.label)).toEqual(['Form 1 A', 'Form 1 B']);
        const subjects = (await get(auth, '/subjects').expect(200)).body.data;
        expect(subjects.map((s: { code: string; classCount: number }) => [s.code, s.classCount])).toEqual([
          ['ENG', 1],
          ['MATH', 1],
        ]);

        const inUse = await del(auth, `/subjects/${math.id}`).expect(409);
        expect(inUse.body.error).toMatchObject({ code: 'SUBJECT_IN_USE', classes: ['Form 1'] });
        expect((await del(auth, `/classes/${form1.id}`).expect(409)).body.error.code).toBe('CLASS_NOT_EMPTY');
        for (const s of withA.sections) await del(auth, `/sections/${s.id}`).expect(200);
        await del(auth, `/classes/${form1.id}`).expect(200);
        await del(auth, `/subjects/${math.id}`).expect(200);

        const renamed = await patch(auth, `/subjects/${eng.id}`, { name: 'English' }).expect(200);
        expect(renamed.body.data).toMatchObject({ code: 'ENG', name: 'English', classCount: 0 });
      });

      it("a school never sees or changes another school's structure", async () => {
        fakeDb.activate(SUNRISE.id, ['academic']);
        app.get(ModuleRegistryService).invalidateAll();
        const north = await admin();
        const sunrise = await as('admin@sunrise.school', 'sunrise');

        const form1 = (await post(north, '/classes', { name: 'Form 1', level: 1 }).expect(201)).body.data;
        expect((await get(sunrise, '/classes').expect(200)).body.data).toEqual([]);
        const foreign = await patch(sunrise, `/classes/${form1.id}`, { name: 'Taken over' }).expect(404);
        expect(foreign.body.error.code).toBe('CLASS_NOT_FOUND');
        await post(sunrise, `/classes/${form1.id}/sections`, { name: 'A' }).expect(404);
        await del(sunrise, `/classes/${form1.id}`).expect(404);

        // Names are unique per school only.
        await post(sunrise, '/classes', { name: 'Form 1', level: 1 }).expect(201);
        const byId = (x: unknown, y: unknown) => String(x).localeCompare(String(y));
        expect(fakeDb.classes.rows.map((c) => c.tenantId).sort(byId)).toEqual([NORTHFIELD.id, SUNRISE.id].sort(byId));
      });

      it('every change is written to the audit log of the school', async () => {
        const auth = await admin();
        const year = (await post(auth, '/years', { name: '2026-2027', startDate: '2026-09-07', endDate: '2027-06-30' })).body.data;
        await post(auth, `/years/${year.id}/terms`, { name: 'First Term', startDate: '2026-09-07', endDate: '2026-12-11' });
        const math = (await post(auth, '/subjects', { code: 'MATH', name: 'Mathematics' })).body.data;
        const form1 = (await post(auth, '/classes', { name: 'Form 1', level: 1 })).body.data;
        await post(auth, `/classes/${form1.id}/sections`, { name: 'A' });
        await http()
          .put(`/api/academic/classes/${form1.id}/subjects`)
          .set(auth)
          .send({ subjects: [{ subjectId: math.id, coefficient: 4 }] })
          .expect(200);

        const academic = fakeDb.audit.filter((a) => a.action.startsWith('academic.'));
        expect(academic.map((a) => a.action)).toEqual([
          'academic.year.created',
          'academic.term.created',
          'academic.subject.created',
          'academic.class.created',
          'academic.section.created',
          'academic.class.subjects_updated',
        ]);
        expect(academic.every((a) => a.tenantId === NORTHFIELD.id)).toBe(true);
        expect(academic.find((a) => a.action === 'academic.section.created')?.detail).toEqual({ name: 'Form 1 A' });

        const page = (await http().get('/api/audit?action=academic.').set(auth).expect(200)).body.data;
        expect(page.items).toHaveLength(6);
      });

      it('validates ids and bodies', async () => {
        const auth = await admin();
        await patch(auth, '/classes/not-an-id', { name: 'X' }).expect(400);
        await post(auth, '/classes', { name: 'Form 1', level: 0 }).expect(400);
        await post(auth, '/classes', { name: 'Form 1', level: 1, tenantId: SUNRISE.id }).expect(400);
        await post(auth, '/classes', { name: '   ', level: 1 }).expect(400);
        await post(auth, '/years', { name: '2026-2027' }).expect(400);
      });
    });

    describe('teacher assignment (Phase 2)', () => {
      const ASSIGN = [
        'academic.structure.manage',
        'academic.structure.view',
        'academic.teacher.assign',
        'staff.record.edit',
        'staff.record.view',
      ];
      const OTHER_ID = '99999999-9999-4999-8999-999999999999';

      async function as(email: string, school = 'northfield') {
        const { token } = await signIn(email, school);
        return { 'X-Tenant': school, Authorization: `Bearer ${token}` };
      }
      const admin = () => as('admin@northfield.school');
      const api = (auth: Record<string, string>) => ({
        get: (url: string) => http().get(`/api${url}`).set(auth),
        post: (url: string, body: object) => http().post(`/api${url}`).set(auth).send(body),
        put: (url: string, body: object) => http().put(`/api${url}`).set(auth).send(body),
        patch: (url: string, body: object) => http().patch(`/api${url}`).set(auth).send(body),
        del: (url: string) => http().delete(`/api${url}`).set(auth),
      });
      const assign = (auth: Record<string, string>, body: object) => api(auth).put('/teaching/assignments', body);

      /** Northfield: 2026-2027 (current), Form 1 A/B with MATH and ENG, Form 2 A with MATH; three staff. */
      async function school(auth: Record<string, string>) {
        const a = api(auth);
        const year = (await a.post('/academic/years', { name: '2026-2027', startDate: '2026-09-07', endDate: '2027-06-30' }).expect(201)).body.data;
        const math = (await a.post('/academic/subjects', { code: 'MATH', name: 'Mathematics' }).expect(201)).body.data;
        const eng = (await a.post('/academic/subjects', { code: 'ENG', name: 'English' }).expect(201)).body.data;
        const form1 = (await a.post('/academic/classes', { name: 'Form 1', level: 1 }).expect(201)).body.data;
        await a.post(`/academic/classes/${form1.id}/sections`, { name: 'A' }).expect(201);
        const f1 = (await a.post(`/academic/classes/${form1.id}/sections`, { name: 'B' }).expect(201)).body.data;
        await a
          .put(`/academic/classes/${form1.id}/subjects`, {
            subjects: [
              { subjectId: math.id, coefficient: 5 },
              { subjectId: eng.id, coefficient: 4 },
            ],
          })
          .expect(200);
        const form2 = (await a.post('/academic/classes', { name: 'Form 2', level: 2 }).expect(201)).body.data;
        const f2 = (await a.post(`/academic/classes/${form2.id}/sections`, { name: 'A' }).expect(201)).body.data;
        await a.put(`/academic/classes/${form2.id}/subjects`, { subjects: [{ subjectId: math.id, coefficient: 5 }] }).expect(200);

        const brenda = (await a.post('/staff', { firstName: 'Brenda', lastName: 'Ngwa', position: 'Mathematics teacher' }).expect(201)).body.data;
        const grace = (await a.post('/staff', { firstName: 'Grace', lastName: 'Mbah', position: 'English teacher' }).expect(201)).body.data;
        const peter = (await a.post('/staff', { firstName: 'Peter', lastName: 'Achu', position: 'Bursar', category: 'non_teaching' }).expect(201)).body.data;
        const [f1a, f1b] = f1.sections;
        return { year, math, eng, form1, form2, f1a, f1b, f2a: f2.sections[0], brenda, grace, peter };
      }

      beforeEach(() => {
        fakeDb.modules.push({ code: 'staff', name: 'Staff', category: 'business', dependsOn: [] });
        fakeDb.activate(NORTHFIELD.id, ['staff']);
        app.get(ModuleRegistryService).invalidateAll();
        // The administrator sets up the school and assigns teachers; the teacher reads.
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...ADMIN_PERMISSIONS, ...ASSIGN];
          if (role.id === ROLE_TEACHER) role.permissions = [...role.permissions, 'academic.structure.view'];
        }
      });

      it('needs the Academic and Staff modules and the assign permission', async () => {
        await http().get('/api/teaching/assignments').set('X-Tenant', 'northfield').expect(401);

        const sunrise = await as('admin@sunrise.school', 'sunrise');
        expect((await api(sunrise).get('/teaching/assignments').expect(403)).body.error.code).toBe('MODULE_INACTIVE');

        const teacher = api(await as('teacher@northfield.school'));
        const empty = (await teacher.get('/teaching/assignments').expect(200)).body.data;
        expect(empty).toEqual({ year: null, sections: [], total: 0, assigned: 0 });
        expect((await teacher.get('/teaching/teachers').expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        const body = { sectionId: OTHER_ID, subjectId: OTHER_ID, staffMemberId: null };
        expect((await assign(await as('teacher@northfield.school'), body).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
      });

      it('assigns, changes and removes a teacher, with an audit entry each time', async () => {
        const auth = await admin();
        const s = await school(auth);

        const set = await assign(auth, { sectionId: s.f1a.id, subjectId: s.math.id, staffMemberId: s.brenda.id }).expect(200);
        expect(set.body.data).toEqual({
          yearId: s.year.id,
          sectionId: s.f1a.id,
          subjectId: s.math.id,
          teacher: { id: s.brenda.id, staffNumber: s.brenda.staffNumber, fullName: 'Ngwa Brenda', active: true },
        });
        await assign(auth, { sectionId: s.f2a.id, subjectId: s.math.id, staffMemberId: s.brenda.id }).expect(200);
        await assign(auth, { sectionId: s.f1a.id, subjectId: s.eng.id, staffMemberId: s.brenda.id }).expect(200);
        // Same teacher again: nothing changes, nothing logged.
        await assign(auth, { sectionId: s.f1a.id, subjectId: s.eng.id, staffMemberId: s.brenda.id }).expect(200);
        await assign(auth, { sectionId: s.f1a.id, subjectId: s.eng.id, staffMemberId: s.grace.id }).expect(200);
        expect(fakeDb.teacherAssignments.rows).toHaveLength(3);

        const grid = (await api(auth).get('/teaching/assignments').expect(200)).body.data;
        expect(grid.year).toEqual({ id: s.year.id, name: '2026-2027' });
        expect(grid.sections.map((x: { label: string }) => x.label)).toEqual(['Form 1 A', 'Form 1 B', 'Form 2 A']);
        expect(grid.sections[0].cells.map((c: any) => [c.code, c.teacher?.fullName ?? null])).toEqual([
          ['ENG', 'Mbah Grace'],
          ['MATH', 'Ngwa Brenda'],
        ]);
        expect(grid).toMatchObject({ total: 5, assigned: 3 });

        const teachers = (await api(auth).get('/teaching/teachers').expect(200)).body.data;
        expect(teachers.map((t: any) => [t.fullName, t.load])).toEqual([
          ['Mbah Grace', 1],
          ['Ngwa Brenda', 2],
        ]);

        await assign(auth, { sectionId: s.f1a.id, subjectId: s.eng.id, staffMemberId: null }).expect(200);
        await assign(auth, { sectionId: s.f1b.id, subjectId: s.eng.id, staffMemberId: null }).expect(200);
        expect(fakeDb.teacherAssignments.rows).toHaveLength(2);

        const log = fakeDb.audit.filter((a) => a.action.startsWith('teaching.'));
        expect(log.map((a) => a.action)).toEqual([
          'teaching.assignment.created',
          'teaching.assignment.created',
          'teaching.assignment.created',
          'teaching.assignment.changed',
          'teaching.assignment.removed',
        ]);
        expect(log[0]).toMatchObject({
          tenantId: NORTHFIELD.id,
          entity: 'teacher_assignment',
          detail: { year: '2026-2027', section: 'Form 1 A', subject: 'MATH', teacher: 'Ngwa Brenda' },
        });
        expect(log[3].detail).toMatchObject({ previousStaffMemberId: s.brenda.id, staffMemberId: s.grace.id });
      });

      it('refuses staff who cannot teach and subjects the class does not have', async () => {
        const auth = await admin();
        const s = await school(auth);
        const cell = { sectionId: s.f2a.id, subjectId: s.math.id };

        expect((await assign(auth, { ...cell, staffMemberId: s.peter.id }).expect(400)).body.error.code).toBe('STAFF_NOT_TEACHING');
        await api(auth).patch(`/staff/${s.grace.id}/status`, { status: 'inactive' }).expect(200);
        expect((await assign(auth, { ...cell, staffMemberId: s.grace.id }).expect(400)).body.error.code).toBe('STAFF_INACTIVE');
        const notTaught = await assign(auth, { sectionId: s.f2a.id, subjectId: s.eng.id, staffMemberId: s.brenda.id }).expect(400);
        expect(notTaught.body.error.code).toBe('SUBJECT_NOT_IN_CLASS');

        expect((await assign(auth, { ...cell, staffMemberId: OTHER_ID }).expect(404)).body.error.code).toBe('STAFF_NOT_FOUND');
        expect((await assign(auth, { ...cell, sectionId: OTHER_ID, staffMemberId: s.brenda.id }).expect(404)).body.error.code).toBe('SECTION_NOT_FOUND');
        expect((await assign(auth, { ...cell, yearId: OTHER_ID, staffMemberId: s.brenda.id }).expect(404)).body.error.code).toBe('YEAR_NOT_FOUND');
        expect((await api(auth).get(`/teaching/assignments?yearId=${OTHER_ID}`).expect(404)).body.error.code).toBe('YEAR_NOT_FOUND');

        await assign(auth, { ...cell }).expect(400);
        await assign(auth, { ...cell, staffMemberId: 'not-an-id' }).expect(400);
        await assign(auth, { ...cell, staffMemberId: s.brenda.id, tenantId: SUNRISE.id }).expect(400);
        expect(fakeDb.teacherAssignments.rows).toHaveLength(0);

        // Only active teaching staff are offered.
        const teachers = (await api(auth).get('/teaching/teachers').expect(200)).body.data;
        expect(teachers.map((t: any) => t.fullName)).toEqual(['Ngwa Brenda']);
      });

      it('needs a year: the current one, or one chosen', async () => {
        const auth = await admin();
        const s = await school(auth);
        const next = (await api(auth).post('/academic/years', { name: '2027-2028', startDate: '2027-09-06', endDate: '2028-06-30' }).expect(201)).body.data;
        await assign(auth, { yearId: next.id, sectionId: s.f1a.id, subjectId: s.math.id, staffMemberId: s.brenda.id }).expect(200);

        const current = (await api(auth).get('/teaching/assignments').expect(200)).body.data;
        expect(current.assigned).toBe(0);
        const planned = (await api(auth).get(`/teaching/assignments?yearId=${next.id}`).expect(200)).body.data;
        expect(planned).toMatchObject({ year: { name: '2027-2028' }, assigned: 1 });

        // No current year: a write without a year is refused.
        for (const y of fakeDb.academicYears.rows) y.isCurrent = false;
        const none = await assign(auth, { sectionId: s.f1a.id, subjectId: s.math.id, staffMemberId: s.brenda.id }).expect(400);
        expect(none.body.error.code).toBe('YEAR_REQUIRED');
      });

      it('keeps the academic structure from losing assigned classes', async () => {
        const auth = await admin();
        const a = api(auth);
        const s = await school(auth);
        await assign(auth, { sectionId: s.f1b.id, subjectId: s.eng.id, staffMemberId: s.grace.id }).expect(200);

        expect((await a.del(`/academic/sections/${s.f1b.id}`).expect(409)).body.error.code).toBe('SECTION_HAS_ASSIGNMENTS');
        const dropEng = await a.put(`/academic/classes/${s.form1.id}/subjects`, { subjects: [{ subjectId: s.math.id, coefficient: 5 }] }).expect(409);
        expect(dropEng.body.error).toMatchObject({ code: 'SUBJECT_HAS_TEACHERS', message: expect.stringContaining('English') });
        // Changing a coefficient while keeping the subject is fine.
        await a
          .put(`/academic/classes/${s.form1.id}/subjects`, {
            subjects: [
              { subjectId: s.math.id, coefficient: 6 },
              { subjectId: s.eng.id, coefficient: 3 },
            ],
          })
          .expect(200);

        const next = (await a.post('/academic/years', { name: '2027-2028', startDate: '2027-09-06', endDate: '2028-06-30' }).expect(201)).body.data;
        await assign(auth, { yearId: next.id, sectionId: s.f2a.id, subjectId: s.math.id, staffMemberId: s.brenda.id }).expect(200);
        expect((await a.del(`/academic/years/${next.id}`).expect(409)).body.error.code).toBe('YEAR_HAS_ASSIGNMENTS');

        await assign(auth, { yearId: next.id, sectionId: s.f2a.id, subjectId: s.math.id, staffMemberId: null }).expect(200);
        await a.del(`/academic/years/${next.id}`).expect(200);
        await assign(auth, { sectionId: s.f1b.id, subjectId: s.eng.id, staffMemberId: null }).expect(200);
        await a.del(`/academic/sections/${s.f1b.id}`).expect(200);
      });

      it('shows a teacher their own classes through their linked staff record', async () => {
        const auth = await admin();
        const s = await school(auth);
        await assign(auth, { sectionId: s.f2a.id, subjectId: s.math.id, staffMemberId: s.brenda.id }).expect(200);
        await assign(auth, { sectionId: s.f1a.id, subjectId: s.math.id, staffMemberId: s.brenda.id }).expect(200);
        await assign(auth, { sectionId: s.f1a.id, subjectId: s.eng.id, staffMemberId: s.grace.id }).expect(200);

        const teacher = api(await as('teacher@northfield.school'));
        const unlinked = (await teacher.get('/teaching/mine').expect(200)).body.data;
        expect(unlinked).toMatchObject({ year: { name: '2026-2027' }, staff: null, classes: [] });

        const userId = fakeDb.users.find((u) => u.email === 'teacher@northfield.school')!.id;
        await api(auth).put(`/staff/${s.brenda.id}/account`, { userId }).expect(200);
        const mine = (await teacher.get('/teaching/mine').expect(200)).body.data;
        expect(mine.staff).toMatchObject({ fullName: 'Ngwa Brenda' });
        expect(mine.classes.map((c: any) => `${c.label} ${c.code}`)).toEqual(['Form 1 A MATH', 'Form 2 A MATH']);
      });

      it('keeps assignments inside their school', async () => {
        const north = await admin();
        const s = await school(north);
        await assign(north, { sectionId: s.f1a.id, subjectId: s.math.id, staffMemberId: s.brenda.id }).expect(200);

        fakeDb.activate(SUNRISE.id, ['academic', 'staff']);
        app.get(ModuleRegistryService).invalidateAll();
        const sunrise = await as('admin@sunrise.school', 'sunrise');
        expect((await api(sunrise).get('/teaching/assignments').expect(200)).body.data.sections).toEqual([]);
        const foreign = await assign(sunrise, { sectionId: s.f1a.id, subjectId: s.math.id, staffMemberId: null }).expect(400);
        expect(foreign.body.error.code).toBe('YEAR_REQUIRED');
        const sy = (await api(sunrise).post('/academic/years', { name: '2026-2027', startDate: '2026-09-07', endDate: '2027-06-30' }).expect(201)).body.data;
        const away = await assign(sunrise, { yearId: sy.id, sectionId: s.f1a.id, subjectId: s.math.id, staffMemberId: null }).expect(404);
        expect(away.body.error.code).toBe('SECTION_NOT_FOUND');
        expect(fakeDb.teacherAssignments.rows.every((r) => r.tenantId === NORTHFIELD.id)).toBe(true);
      });
    });

    describe('assessments (Phase 3)', () => {
      const ADMIN_EXTRA = [
        'academic.structure.manage',
        'academic.structure.view',
        'academic.teacher.assign',
        'staff.record.edit',
        'staff.record.view',
        'assessment.create',
        'assessment.marks.enter',
        'assessment.marks.validate',
        'assessment.marks.lock',
      ];
      const ROLE_EXAM_OFFICER = 'a0000000-0000-4000-8000-000000000004';
      const OTHER_ID = '99999999-9999-4999-8999-999999999999';

      async function as(email: string, school = 'northfield') {
        const { token } = await signIn(email, school);
        return { 'X-Tenant': school, Authorization: `Bearer ${token}` };
      }
      const admin = () => as('admin@northfield.school');
      const api = (auth: Record<string, string>) => ({
        get: (url: string) => http().get(`/api${url}`).set(auth),
        post: (url: string, body: object = {}) => http().post(`/api${url}`).set(auth).send(body),
        put: (url: string, body: object) => http().put(`/api${url}`).set(auth).send(body),
        patch: (url: string, body: object) => http().patch(`/api${url}`).set(auth).send(body),
        del: (url: string) => http().delete(`/api${url}`).set(auth),
      });

      /**
       * Northfield 2026-2027 with two terms; Form 1 A and B study MATH and ENG.
       * The teacher's account is linked to Ngwa Brenda, who teaches MATH in Form 1 A.
       */
      async function school() {
        const a = api(await admin());
        const year = (await a.post('/academic/years', { name: '2026-2027', startDate: '2026-09-07', endDate: '2027-06-30' }).expect(201)).body.data;
        const first = (await a.post(`/academic/years/${year.id}/terms`, { name: 'First Term', startDate: '2026-09-07', endDate: '2026-12-11' }).expect(201)).body.data;
        const second = (await a.post(`/academic/years/${year.id}/terms`, { name: 'Second Term', startDate: '2027-01-04', endDate: '2027-03-26' }).expect(201)).body.data;
        const term1 = first.terms.find((t: any) => t.name === 'First Term');
        const term2 = second.terms.find((t: any) => t.name === 'Second Term');
        const math = (await a.post('/academic/subjects', { code: 'MATH', name: 'Mathematics' }).expect(201)).body.data;
        const eng = (await a.post('/academic/subjects', { code: 'ENG', name: 'English' }).expect(201)).body.data;
        const form1 = (await a.post('/academic/classes', { name: 'Form 1', level: 1 }).expect(201)).body.data;
        await a.post(`/academic/classes/${form1.id}/sections`, { name: 'A' }).expect(201);
        const withB = (await a.post(`/academic/classes/${form1.id}/sections`, { name: 'B' }).expect(201)).body.data;
        await a
          .put(`/academic/classes/${form1.id}/subjects`, {
            subjects: [
              { subjectId: math.id, coefficient: 5 },
              { subjectId: eng.id, coefficient: 4 },
            ],
          })
          .expect(200);
        const other = (await a.post('/academic/subjects', { code: 'HIST', name: 'History' }).expect(201)).body.data;
        const brenda = (await a.post('/staff', { firstName: 'Brenda', lastName: 'Ngwa', position: 'Mathematics teacher' }).expect(201)).body.data;
        const userId = fakeDb.users.find((u) => u.email === 'teacher@northfield.school')!.id;
        await a.put(`/staff/${brenda.id}/account`, { userId }).expect(200);
        const [f1a, f1b] = withB.sections;
        await a.put('/teaching/assignments', { sectionId: f1a.id, subjectId: math.id, staffMemberId: brenda.id }).expect(200);
        return { year, term1, term2, math, eng, other, form1, f1a, f1b };
      }

      const seq1 = (s: Awaited<ReturnType<typeof school>>, over: object = {}) => ({
        termId: s.term1.id,
        sectionId: s.f1a.id,
        subjectId: s.math.id,
        name: ' Sequence   1 ',
        heldOn: '2026-10-12',
        ...over,
      });

      beforeEach(() => {
        fakeDb.modules.push({ code: 'staff', name: 'Staff', category: 'business', dependsOn: [] });
        fakeDb.activate(NORTHFIELD.id, ['staff', 'enrollment', 'assessment']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...ADMIN_PERMISSIONS, ...ADMIN_EXTRA];
          if (role.id === ROLE_TEACHER) {
            role.permissions = [...role.permissions, 'academic.structure.view', 'assessment.create', 'assessment.marks.enter'];
          }
        }
        fakeDb.roles.push({
          id: ROLE_EXAM_OFFICER,
          tenantId: NORTHFIELD.id,
          name: 'Exam Officer',
          archetype: null,
          permissions: ['academic.structure.view', 'assessment.marks.validate', 'assessment.marks.lock'],
        });
        fakeDb.addUser(
          { tenantId: NORTHFIELD.id, email: 'exams@northfield.school', firstName: 'E.', lastName: 'Officer', passwordHash },
          [ROLE_EXAM_OFFICER],
        );
      });

      it('needs the Assessment module and the assessment permissions', async () => {
        const s = await school();
        await http().get('/api/assessments').set('X-Tenant', 'northfield').expect(401);
        const sunrise = await as('admin@sunrise.school', 'sunrise');
        expect((await api(sunrise).get('/assessments').expect(403)).body.error.code).toBe('MODULE_INACTIVE');

        const exams = api(await as('exams@northfield.school'));
        await exams.get('/assessments').expect(200);
        expect((await exams.post('/assessments', seq1(s)).expect(403)).body.error.code).toBe('PERMISSION_DENIED');

        const teacher = api(await as('teacher@northfield.school'));
        const created = (await teacher.post('/assessments', seq1(s)).expect(201)).body.data;
        expect((await teacher.post(`/assessments/${created.id}/validate`).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        await teacher.post(`/assessments/${created.id}/lock`).expect(403);
      });

      it('a teacher creates assessments for their own class only', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));

        const created = (await teacher.post('/assessments', seq1(s)).expect(201)).body.data;
        expect(created).toMatchObject({
          yearId: s.year.id,
          term: { id: s.term1.id, name: 'First Term' },
          section: { id: s.f1a.id, label: 'Form 1 A' },
          subject: { id: s.math.id, code: 'MATH', name: 'Mathematics' },
          name: 'Sequence 1',
          maxScore: 20,
          weight: 1,
          heldOn: '2026-10-12',
          status: 'open',
          submittedAt: null,
        });
        const exam = (await teacher.post('/assessments', seq1(s, { name: 'Term exam', maxScore: 40, weight: 2, heldOn: null })).expect(201)).body.data;
        expect(exam).toMatchObject({ maxScore: 40, weight: 2, heldOn: null });

        expect((await teacher.post('/assessments', seq1(s, { name: 'sequence 1' })).expect(409)).body.error.code).toBe('NAME_TAKEN');
        // The same name is fine in another term.
        await teacher.post('/assessments', seq1(s, { termId: s.term2.id, heldOn: '2027-01-25' })).expect(201);

        const notMine = await teacher.post('/assessments', seq1(s, { sectionId: s.f1b.id })).expect(403);
        expect(notMine.body.error.code).toBe('NOT_YOUR_CLASS');
        await teacher.post('/assessments', seq1(s, { subjectId: s.eng.id })).expect(403);

        const a = api(await admin());
        expect((await a.post('/assessments', seq1(s, { heldOn: '2026-12-14' })).expect(400)).body.error.code).toBe('DATE_OUTSIDE_TERM');
        expect((await a.post('/assessments', seq1(s, { heldOn: '2026-02-30' })).expect(400)).body.error.code).toBe('DATE_INVALID');
        expect((await a.post('/assessments', seq1(s, { subjectId: s.other.id })).expect(400)).body.error.code).toBe('SUBJECT_NOT_IN_CLASS');
        expect((await a.post('/assessments', seq1(s, { termId: OTHER_ID })).expect(404)).body.error.code).toBe('TERM_NOT_FOUND');
        expect((await a.post('/assessments', seq1(s, { sectionId: OTHER_ID })).expect(404)).body.error.code).toBe('SECTION_NOT_FOUND');
        await a.post('/assessments', seq1(s, { maxScore: 0 })).expect(400);
        await a.post('/assessments', seq1(s, { weight: 11 })).expect(400);
        await a.post('/assessments', seq1(s, { name: '  ' })).expect(400);
        await a.post('/assessments', seq1(s, { status: 'locked' })).expect(400);
        expect(fakeDb.assessments.rows).toHaveLength(3);
      });

      it('lists the caller\'s classes: a teacher sees only theirs, the exam officer sees all', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const a = api(await admin());
        await teacher.post('/assessments', seq1(s)).expect(201);
        await teacher.post('/assessments', seq1(s, { name: 'Sequence 2', heldOn: '2026-11-16' })).expect(201);
        await teacher.post('/assessments', seq1(s, { termId: s.term2.id, name: 'Sequence 3', heldOn: '2027-01-25' })).expect(201);
        await a.post('/assessments', seq1(s, { sectionId: s.f1b.id, subjectId: s.eng.id })).expect(201);

        const mine = (await teacher.get('/assessments').expect(200)).body.data;
        expect(mine.map((x: any) => `${x.section.label} ${x.subject.code} ${x.name}`)).toEqual([
          'Form 1 A MATH Sequence 1',
          'Form 1 A MATH Sequence 2',
          'Form 1 A MATH Sequence 3',
        ]);
        const all = (await api(await as('exams@northfield.school')).get('/assessments').expect(200)).body.data;
        expect(all).toHaveLength(4);
        const firstTerm = (await a.get(`/assessments?termId=${s.term1.id}`).expect(200)).body.data;
        expect(firstTerm).toHaveLength(3);
        expect((await a.get(`/assessments?sectionId=${s.f1b.id}`).expect(200)).body.data).toHaveLength(1);
        expect((await a.get('/assessments?status=locked').expect(200)).body.data).toEqual([]);
        await a.get('/assessments?status=done').expect(400);

        const english = all.find((x: any) => x.subject.code === 'ENG');
        expect((await teacher.get(`/assessments/${english.id}`).expect(403)).body.error.code).toBe('NOT_YOUR_CLASS');
        await teacher.get(`/assessments/${mine[0].id}`).expect(200);
      });

      it('goes open, submitted, validated, locked, with every step audited', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const exams = api(await as('exams@northfield.school'));
        const id = (await teacher.post('/assessments', seq1(s)).expect(201)).body.data.id;

        await teacher.patch(`/assessments/${id}`, { maxScore: 30, heldOn: '2026-10-13' }).expect(200);
        expect((await exams.post(`/assessments/${id}/validate`).expect(409)).body.error.code).toBe('STATUS_INVALID');

        const submitted = (await teacher.post(`/assessments/${id}/submit`).expect(201)).body.data;
        expect(submitted.status).toBe('submitted');
        expect(submitted.submittedAt).toEqual(expect.any(String));
        expect((await teacher.patch(`/assessments/${id}`, { name: 'Changed' }).expect(409)).body.error.code).toBe('ASSESSMENT_NOT_OPEN');
        expect((await teacher.del(`/assessments/${id}`).expect(409)).body.error.code).toBe('ASSESSMENT_NOT_OPEN');

        // Sent back to the teacher, then submitted again.
        const reopened = (await exams.post(`/assessments/${id}/reopen`).expect(201)).body.data;
        expect(reopened).toMatchObject({ status: 'open', submittedAt: null });
        await teacher.post(`/assessments/${id}/submit`).expect(201);

        await exams.post(`/assessments/${id}/validate`).expect(201);
        const locked = (await exams.post(`/assessments/${id}/lock`).expect(201)).body.data;
        expect(locked.status).toBe('locked');
        expect(locked.lockedAt).toEqual(expect.any(String));
        for (const step of ['submit', 'validate', 'reopen', 'lock']) {
          const who = step === 'submit' ? teacher : exams;
          expect((await who.post(`/assessments/${id}/${step}`).expect(409)).body.error.code).toBe('STATUS_INVALID');
        }
        await api(await admin()).del(`/assessments/${id}`).expect(409);

        const log = fakeDb.audit.filter((x) => x.entity === 'assessment');
        expect(log.map((x) => x.action)).toEqual([
          'assessment.created',
          'assessment.updated',
          'assessment.submitted',
          'assessment.reopened',
          'assessment.submitted',
          'assessment.validated',
          'assessment.locked',
        ]);
        expect(log[1].detail).toMatchObject({ changed: ['maxScore', 'heldOn'] });
        expect(log[6]).toMatchObject({ tenantId: NORTHFIELD.id, detail: { section: 'Form 1 A', subject: 'MATH', from: 'validated', to: 'locked' } });
      });

      it('an open assessment can be deleted; the academic structure keeps the ones that exist', async () => {
        const s = await school();
        const a = api(await admin());
        const english = (await a.post('/assessments', seq1(s, { sectionId: s.f1b.id, subjectId: s.eng.id })).expect(201)).body.data;
        const spare = (await a.post('/assessments', seq1(s, { name: 'Spare' })).expect(201)).body.data;
        expect((await a.del(`/assessments/${spare.id}`).expect(200)).body.data).toEqual({ id: spare.id, deleted: true });
        await a.get(`/assessments/${spare.id}`).expect(404);

        expect((await a.del(`/academic/terms/${s.term1.id}`).expect(409)).body.error.code).toBe('TERM_HAS_ASSESSMENTS');
        expect((await a.del(`/academic/sections/${s.f1b.id}`).expect(409)).body.error.code).toBe('SECTION_HAS_ASSESSMENTS');
        const drop = await a.put(`/academic/classes/${s.form1.id}/subjects`, { subjects: [{ subjectId: s.math.id, coefficient: 5 }] }).expect(409);
        expect(drop.body.error.code).toBe('SUBJECT_HAS_ASSESSMENTS');

        await a.del(`/assessments/${english.id}`).expect(200);
        await a.del(`/academic/terms/${s.term2.id}`).expect(200);
      });

      it('keeps assessments inside their school', async () => {
        const s = await school();
        const id = (await api(await admin()).post('/assessments', seq1(s)).expect(201)).body.data.id;
        fakeDb.activate(SUNRISE.id, ['academic', 'assessment']);
        for (const role of fakeDb.roles) {
          if (role.id === ROLE_SUNRISE_ADMIN) role.permissions = [...ADMIN_PERMISSIONS, ...ADMIN_EXTRA];
        }
        app.get(ModuleRegistryService).invalidateAll();
        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/assessments').expect(200)).body.data).toEqual([]);
        expect((await sunrise.get(`/assessments/${id}`).expect(404)).body.error.code).toBe('ASSESSMENT_NOT_FOUND');
        await sunrise.post(`/assessments/${id}/validate`).expect(404);
        await sunrise.post('/assessments', seq1(s)).expect(404);
      });
    });

    describe('students and enrollment (Phase 2)', () => {
      const EXTRA = [
        'academic.structure.manage',
        'academic.structure.view',
        'student.record.edit',
        'student.record.view',
        'enrollment.enroll',
        'enrollment.withdraw',
      ];
      const OTHER_ID = '99999999-9999-4999-8999-999999999999';

      async function as(email: string, school = 'northfield') {
        const { token } = await signIn(email, school);
        return { 'X-Tenant': school, Authorization: `Bearer ${token}` };
      }
      const api = (auth: Record<string, string>) => ({
        get: (url: string) => http().get(`/api${url}`).set(auth),
        post: (url: string, body: object = {}) => http().post(`/api${url}`).set(auth).send(body),
        patch: (url: string, body: object) => http().patch(`/api${url}`).set(auth).send(body),
        del: (url: string) => http().delete(`/api${url}`).set(auth),
      });
      const admin = async () => api(await as('admin@northfield.school'));
      const ADA = {
        firstName: ' Ada ',
        lastName: 'Abena',
        gender: 'female',
        dateOfBirth: '2014-03-02',
        placeOfBirth: ' Buea ',
        guardianName: 'Abena  Paul',
        guardianPhone: '+237 677 00 11 22',
        guardianRelationship: 'Father',
      };

      /** 2026-2027 (current); Form 1 A (capacity 3) and Form 1 B; four students. */
      async function school() {
        const a = await admin();
        const year = (await a.post('/academic/years', { name: '2026-2027', startDate: '2026-09-07', endDate: '2027-06-30' }).expect(201)).body.data;
        const form1 = (await a.post('/academic/classes', { name: 'Form 1', level: 1 }).expect(201)).body.data;
        await a.post(`/academic/classes/${form1.id}/sections`, { name: 'A', capacity: 3 }).expect(201);
        const both = (await a.post(`/academic/classes/${form1.id}/sections`, { name: 'B' }).expect(201)).body.data;
        const [f1a, f1b] = both.sections;
        const ada = (await a.post('/students', ADA).expect(201)).body.data;
        const bih = (await a.post('/students', { firstName: 'Clarisse', lastName: 'Bih', gender: 'female' }).expect(201)).body.data;
        const che = (await a.post('/students', { firstName: 'Daniel', lastName: 'Che', gender: 'male' }).expect(201)).body.data;
        const eto = (await a.post('/students', { firstName: 'Samuel', lastName: 'Eto', gender: 'male' }).expect(201)).body.data;
        return { a, year, form1, f1a, f1b, ada, bih, che, eto };
      }

      beforeEach(() => {
        fakeDb.activate(NORTHFIELD.id, ['enrollment']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...new Set([...ADMIN_PERMISSIONS, ...EXTRA])];
        }
      });

      it('needs the modules and the permissions', async () => {
        await http().get('/api/students').set('X-Tenant', 'northfield').expect(401);
        const teacher = api(await as('teacher@northfield.school'));
        await teacher.get('/students').expect(200);
        await teacher.get('/enrollment').expect(200);
        expect((await teacher.post('/students', ADA).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        expect((await teacher.post('/enrollment', { sectionId: OTHER_ID, studentIds: [OTHER_ID] }).expect(403)).body.error.code).toBe('PERMISSION_DENIED');

        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        await sunrise.get('/students').expect(200);
        expect((await sunrise.get('/enrollment').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('creates students with a generated matricule, cleaned fields and an audit entry', async () => {
        const a = await admin();
        const ada = (await a.post('/students', ADA).expect(201)).body.data;
        expect(ada).toMatchObject({
          matricule: 'STU-0001',
          fullName: 'Abena Ada',
          gender: 'female',
          dateOfBirth: '2014-03-02',
          placeOfBirth: 'Buea',
          guardian: { name: 'Abena Paul', phone: '+237 677 00 11 22', relationship: 'Father' },
          status: 'active',
          current: null,
          enrollments: [],
        });
        const own = (await a.post('/students', { firstName: 'Clarisse', lastName: 'Bih', gender: 'female', matricule: ' nf/2026/ 014 ' }).expect(201)).body.data;
        expect(own).toMatchObject({ matricule: 'NF/2026/014', guardian: null, dateOfBirth: null });
        expect((await a.post('/students', { ...ADA, firstName: 'Second' }).expect(201)).body.data.matricule).toBe('STU-0002');

        expect((await a.post('/students', { ...ADA, matricule: 'stu-0001' }).expect(409)).body.error.code).toBe('MATRICULE_TAKEN');
        expect((await a.post('/students', { ...ADA, matricule: 'x' }).expect(400)).body.error.code).toBe('MATRICULE_INVALID');
        expect((await a.post('/students', { ...ADA, dateOfBirth: '2062-03-02' }).expect(400)).body.error.code).toBe('DATE_OF_BIRTH_INVALID');
        expect((await a.post('/students', { ...ADA, dateOfBirth: '2014-02-30' }).expect(400)).body.error.code).toBe('DATE_INVALID');
        expect((await a.post('/students', { ...ADA, guardianPhone: '12' }).expect(400)).body.error.code).toBe('PHONE_INVALID');
        await a.post('/students', { ...ADA, gender: 'other' }).expect(400);
        await a.post('/students', { ...ADA, firstName: ' ' }).expect(400);
        await a.post('/students', { ...ADA, fees: 50000 }).expect(400);

        const entry = fakeDb.audit.find((x) => x.action === 'student.created' && x.entityId === ada.id);
        expect(entry).toMatchObject({ tenantId: NORTHFIELD.id, entity: 'student', detail: { matricule: 'STU-0001', name: 'Abena Ada' } });
      });

      it('edits students, searches them, and keeps the changes in the audit log', async () => {
        const s = await school();
        const updated = (await s.a.patch(`/students/${s.ada.id}`, { guardianPhone: '677 99 88 77', placeOfBirth: null }).expect(200)).body.data;
        expect(updated).toMatchObject({ placeOfBirth: null, guardian: { phone: '677 99 88 77' } });
        await s.a.patch(`/students/${s.ada.id}`, { guardianPhone: '677 99 88 77' }).expect(200);
        const edits = fakeDb.audit.filter((x) => x.action === 'student.updated');
        expect(edits).toHaveLength(1);
        expect(edits[0].detail).toEqual({ matricule: 'STU-0001', changed: ['guardianPhone', 'placeOfBirth'] });
        expect((await s.a.patch(`/students/${s.bih.id}`, { matricule: 'STU-0001' }).expect(409)).body.error.code).toBe('MATRICULE_TAKEN');
        await s.a.get(`/students/${OTHER_ID}`).expect(404);

        const found = (await s.a.get('/students?search=abena%20paul').expect(200)).body.data;
        expect(found.map((x: any) => x.fullName)).toEqual(['Abena Ada']);
        const all = (await s.a.get('/students').expect(200)).body.data;
        expect(all.map((x: any) => x.fullName)).toEqual(['Abena Ada', 'Bih Clarisse', 'Che Daniel', 'Eto Samuel']);
      });

      it('enrolls students in a section, within its capacity, once per year', async () => {
        const s = await school();
        const added = (await s.a.post('/enrollment', { sectionId: s.f1a.id, studentIds: [s.che.id, s.ada.id], enrolledOn: '2026-09-07' }).expect(201)).body.data;
        expect(added.map((e: any) => [e.student.fullName, e.section.label, e.status, e.enrolledOn])).toEqual([
          ['Abena Ada', 'Form 1 A', 'active', '2026-09-07'],
          ['Che Daniel', 'Form 1 A', 'active', '2026-09-07'],
        ]);

        const again = await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [s.ada.id, s.bih.id] }).expect(409);
        expect(again.body.error).toMatchObject({ code: 'ALREADY_ENROLLED', students: [s.ada.id] });
        expect(again.body.error.message).toContain('Abena Ada');
        const full = await s.a.post('/enrollment', { sectionId: s.f1a.id, studentIds: [s.bih.id, s.eto.id] }).expect(409);
        expect(full.body.error).toMatchObject({ code: 'SECTION_FULL', free: 1 });
        expect((await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [s.bih.id, s.bih.id] }).expect(400)).body.error.code).toBe('DUPLICATE_STUDENT');
        expect((await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [OTHER_ID] }).expect(404)).body.error.code).toBe('STUDENT_NOT_FOUND');
        expect((await s.a.post('/enrollment', { sectionId: OTHER_ID, studentIds: [s.bih.id] }).expect(404)).body.error.code).toBe('SECTION_NOT_FOUND');
        const outside = await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [s.bih.id], enrolledOn: '2027-07-01' }).expect(400);
        expect(outside.body.error.code).toBe('DATE_OUTSIDE_YEAR');
        await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [] }).expect(400);
        await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: ['nope'] }).expect(400);

        await s.a.patch(`/students/${s.eto.id}/status`, { status: 'inactive' }).expect(200);
        expect((await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [s.eto.id] }).expect(400)).body.error.code).toBe('STUDENT_INACTIVE');

        const counts = (await s.a.get('/enrollment/sections').expect(200)).body.data;
        expect(counts.year).toEqual({ id: s.year.id, name: '2026-2027' });
        expect(counts.sections.map((c: any) => [c.label, c.enrolled, c.boys, c.girls, c.capacity])).toEqual([
          ['Form 1 A', 2, 1, 1, 3],
          ['Form 1 B', 0, 0, 0, null],
        ]);
        expect((await s.a.get(`/students?sectionId=${s.f1a.id}`).expect(200)).body.data.map((x: any) => x.fullName)).toEqual(['Abena Ada', 'Che Daniel']);
        expect((await s.a.get('/students?unplaced=true').expect(200)).body.data.map((x: any) => x.fullName)).toEqual(['Bih Clarisse']);
        expect(fakeDb.audit.filter((x) => x.action === 'enrollment.created')).toHaveLength(2);
      });

      it('transfers a student: the old enrollment is kept as history', async () => {
        const s = await school();
        const [ada] = (await s.a.post('/enrollment', { sectionId: s.f1a.id, studentIds: [s.ada.id], enrolledOn: '2026-09-07' }).expect(201)).body.data;

        expect((await s.a.post(`/enrollment/${ada.id}/transfer`, { sectionId: s.f1a.id }).expect(400)).body.error.code).toBe('SAME_SECTION');
        const early = await s.a.post(`/enrollment/${ada.id}/transfer`, { sectionId: s.f1b.id, on: '2026-09-06' }).expect(400);
        expect(early.body.error.code).toBe('DATE_OUTSIDE_YEAR');
        const moved = (await s.a.post(`/enrollment/${ada.id}/transfer`, { sectionId: s.f1b.id, on: '2026-10-05' }).expect(201)).body.data;
        expect(moved).toMatchObject({ section: { label: 'Form 1 B' }, status: 'active', enrolledOn: '2026-10-05' });
        expect((await s.a.post(`/enrollment/${ada.id}/transfer`, { sectionId: s.f1b.id }).expect(409)).body.error.code).toBe('ENROLLMENT_CLOSED');

        const detail = (await s.a.get(`/students/${s.ada.id}`).expect(200)).body.data;
        expect(detail.current).toMatchObject({ enrollmentId: moved.id, label: 'Form 1 B' });
        expect(detail.enrollments.map((e: any) => [e.section.label, e.status, e.enrolledOn, e.leftOn])).toEqual([
          ['Form 1 B', 'active', '2026-10-05', null],
          ['Form 1 A', 'transferred', '2026-09-07', '2026-10-05'],
        ]);
        const log = fakeDb.audit.find((x) => x.action === 'enrollment.transferred');
        expect(log?.detail).toMatchObject({ student: 'Abena Ada', from: 'Form 1 A', to: 'Form 1 B', previousEnrollmentId: ada.id });
        const history = (await s.a.get(`/enrollment?sectionId=${s.f1a.id}`).expect(200)).body.data;
        expect(history.map((e: any) => e.status)).toEqual(['transferred']);
      });

      it('withdraws a student, who can then leave the school', async () => {
        const s = await school();
        const [che] = (await s.a.post('/enrollment', { sectionId: s.f1a.id, studentIds: [s.che.id], enrolledOn: '2026-09-07' }).expect(201)).body.data;
        expect((await s.a.patch(`/students/${s.che.id}/status`, { status: 'inactive' }).expect(409)).body.error.code).toBe('STUDENT_ENROLLED');

        const left = (await s.a.post(`/enrollment/${che.id}/withdraw`, { on: '2026-11-02', reason: ' Moved  to Douala ' }).expect(201)).body.data;
        expect(left).toMatchObject({ status: 'withdrawn', leftOn: '2026-11-02', reason: 'Moved to Douala' });
        await s.a.post(`/enrollment/${che.id}/withdraw`, {}).expect(409);
        const gone = (await s.a.patch(`/students/${s.che.id}/status`, { status: 'inactive' }).expect(200)).body.data;
        expect(gone).toMatchObject({ status: 'inactive', current: null });
        expect((await s.a.get('/enrollment/sections').expect(200)).body.data.sections[0].enrolled).toBe(0);

        // Teachers can read but not withdraw.
        const [ada] = (await s.a.post('/enrollment', { sectionId: s.f1a.id, studentIds: [s.ada.id] }).expect(201)).body.data;
        await api(await as('teacher@northfield.school')).post(`/enrollment/${ada.id}/withdraw`, {}).expect(403);
      });

      it('keeps sections and years with students, and needs a current year to enroll', async () => {
        const s = await school();
        await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [s.bih.id], enrolledOn: '2026-09-07' }).expect(201);
        expect((await s.a.del(`/academic/sections/${s.f1b.id}`).expect(409)).body.error.code).toBe('SECTION_HAS_STUDENTS');
        await s.a.del(`/academic/sections/${s.f1a.id}`).expect(200);

        const next = (await s.a.post('/academic/years', { name: '2027-2028', startDate: '2027-09-06', endDate: '2028-06-30' }).expect(201)).body.data;
        await s.a.post('/enrollment', { yearId: next.id, sectionId: s.f1b.id, studentIds: [s.bih.id], enrolledOn: '2027-09-06' }).expect(201);
        expect((await s.a.del(`/academic/years/${next.id}`).expect(409)).body.error.code).toBe('YEAR_HAS_ENROLLMENTS');

        for (const y of fakeDb.academicYears.rows) y.isCurrent = false;
        expect((await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [s.ada.id] }).expect(400)).body.error.code).toBe('YEAR_REQUIRED');
        expect((await s.a.get('/enrollment').expect(200)).body.data).toEqual([]);
      });

      it('keeps students and enrollments inside their school', async () => {
        const s = await school();
        const [ada] = (await s.a.post('/enrollment', { sectionId: s.f1a.id, studentIds: [s.ada.id] }).expect(201)).body.data;
        fakeDb.activate(SUNRISE.id, ['academic', 'enrollment']);
        app.get(ModuleRegistryService).invalidateAll();
        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/students').expect(200)).body.data).toEqual([]);
        expect((await sunrise.get(`/students/${s.ada.id}`).expect(404)).body.error.code).toBe('STUDENT_NOT_FOUND');
        expect((await sunrise.post(`/enrollment/${ada.id}/withdraw`, {}).expect(404)).body.error.code).toBe('ENROLLMENT_NOT_FOUND');
        expect(fakeDb.students.rows.every((r) => r.tenantId === NORTHFIELD.id)).toBe(true);
      });
    });

    describe('marks and results (Phase 3)', () => {
      const ADMIN_EXTRA = [
        'academic.structure.manage',
        'academic.structure.view',
        'academic.teacher.assign',
        'staff.record.edit',
        'staff.record.view',
        'student.record.edit',
        'enrollment.enroll',
        'enrollment.withdraw',
        'assessment.create',
        'assessment.marks.enter',
        'assessment.marks.validate',
        'assessment.marks.lock',
        'assessment.marks.override',
        'results.compute',
        'results.reportcard.generate',
        'results.publish',
      ];
      const ROLE_EXAM_OFFICER = 'a0000000-0000-4000-8000-000000000005';

      async function as(email: string, school = 'northfield') {
        const { token } = await signIn(email, school);
        return { 'X-Tenant': school, Authorization: `Bearer ${token}` };
      }
      const api = (auth: Record<string, string>) => ({
        get: (url: string) => http().get(`/api${url}`).set(auth),
        post: (url: string, body: object = {}) => http().post(`/api${url}`).set(auth).send(body),
        put: (url: string, body: object) => http().put(`/api${url}`).set(auth).send(body),
        patch: (url: string, body: object) => http().patch(`/api${url}`).set(auth).send(body),
        del: (url: string) => http().delete(`/api${url}`).set(auth),
      });

      /**
       * Form 1 A (MATH coef 4, ENG coef 3) with Abena Ada, Bih Clarisse, Che Daniel;
       * Eto Samuel in Form 1 B. The teacher account is Ngwa Brenda, MATH in Form 1 A.
       */
      async function school() {
        const a = api(await as('admin@northfield.school'));
        const year = (await a.post('/academic/years', { name: '2026-2027', startDate: '2026-09-07', endDate: '2027-06-30' }).expect(201)).body.data;
        const withTerm = (await a.post(`/academic/years/${year.id}/terms`, { name: 'First Term', startDate: '2026-09-07', endDate: '2026-12-11' }).expect(201)).body.data;
        const term = withTerm.terms[0];
        const math = (await a.post('/academic/subjects', { code: 'MATH', name: 'Mathematics' }).expect(201)).body.data;
        const eng = (await a.post('/academic/subjects', { code: 'ENG', name: 'English' }).expect(201)).body.data;
        const form1 = (await a.post('/academic/classes', { name: 'Form 1', level: 1 }).expect(201)).body.data;
        await a.post(`/academic/classes/${form1.id}/sections`, { name: 'A' }).expect(201);
        const both = (await a.post(`/academic/classes/${form1.id}/sections`, { name: 'B' }).expect(201)).body.data;
        const [f1a, f1b] = both.sections;
        await a
          .put(`/academic/classes/${form1.id}/subjects`, {
            subjects: [
              { subjectId: math.id, coefficient: 4 },
              { subjectId: eng.id, coefficient: 3 },
            ],
          })
          .expect(200);
        const brenda = (await a.post('/staff', { firstName: 'Brenda', lastName: 'Ngwa', position: 'Mathematics teacher' }).expect(201)).body.data;
        const userId = fakeDb.users.find((u) => u.email === 'teacher@northfield.school')!.id;
        await a.put(`/staff/${brenda.id}/account`, { userId }).expect(200);
        await a.put('/teaching/assignments', { sectionId: f1a.id, subjectId: math.id, staffMemberId: brenda.id }).expect(200);

        const student = async (firstName: string, lastName: string, gender: string) =>
          (await a.post('/students', { firstName, lastName, gender }).expect(201)).body.data;
        const ada = await student('Ada', 'Abena', 'female');
        const bih = await student('Clarisse', 'Bih', 'female');
        const che = await student('Daniel', 'Che', 'male');
        const eto = await student('Samuel', 'Eto', 'male');
        await a.post('/enrollment', { sectionId: f1a.id, studentIds: [ada.id, bih.id, che.id], enrolledOn: '2026-09-07' }).expect(201);
        await a.post('/enrollment', { sectionId: f1b.id, studentIds: [eto.id], enrolledOn: '2026-09-07' }).expect(201);
        return { a, year, term, math, eng, f1a, f1b, ada, bih, che, eto };
      }
      type School = Awaited<ReturnType<typeof school>>;
      const create = async (who: ReturnType<typeof api>, s: School, over: object = {}) =>
        (await who.post('/assessments', { termId: s.term.id, sectionId: s.f1a.id, subjectId: s.math.id, name: 'Sequence 1', ...over }).expect(201)).body.data;
      const save = (who: ReturnType<typeof api>, id: string, marks: [string, unknown][], reason?: string) =>
        who.put(`/assessments/${id}/marks`, { marks: marks.map(([studentId, value]) => ({ studentId, value })), ...(reason ? { reason } : {}) });

      beforeEach(() => {
        fakeDb.modules.push(
          { code: 'staff', name: 'Staff', category: 'business', dependsOn: [] },
          { code: 'results', name: 'Results', category: 'business', dependsOn: ['assessment'] },
        );
        fakeDb.activate(NORTHFIELD.id, ['staff', 'enrollment', 'assessment', 'results']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...new Set([...ADMIN_PERMISSIONS, ...ADMIN_EXTRA])];
          if (role.id === ROLE_TEACHER) {
            role.permissions = [...role.permissions, 'academic.structure.view', 'assessment.create', 'assessment.marks.enter'];
          }
        }
        fakeDb.roles.push({
          id: ROLE_EXAM_OFFICER,
          tenantId: NORTHFIELD.id,
          name: 'Exam Officer',
          archetype: null,
          permissions: [
            'academic.structure.view',
            'assessment.marks.validate',
            'assessment.marks.lock',
            'assessment.marks.override',
            'results.compute',
            'results.reportcard.generate',
            'results.publish',
          ],
        });
        fakeDb.addUser(
          { tenantId: NORTHFIELD.id, email: 'exams@northfield.school', firstName: 'E.', lastName: 'Officer', passwordHash },
          [ROLE_EXAM_OFFICER],
        );
      });

      it("attendance: the teacher takes today's register; past days only by the administrator; absences add up", async () => {
        fakeDb.modules.push({ code: 'attendance', name: 'Attendance', category: 'business', dependsOn: ['enrollment'] });
        fakeDb.activate(NORTHFIELD.id, ['staff', 'enrollment', 'assessment', 'results', 'attendance']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') {
            role.permissions = [...role.permissions, 'attendance.register.take', 'attendance.register.edit_late', 'attendance.report.view'];
          }
          if (role.id === ROLE_TEACHER) role.permissions = [...role.permissions, 'attendance.register.take', 'attendance.report.view'];
        }
        // A school year around today, so "today" is inside it whatever the date of the run.
        const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
        const a = api(await as('admin@northfield.school'));
        await a.post('/academic/years', { name: 'This year', startDate: day(-120), endDate: day(120) }).expect(201);
        const math = (await a.post('/academic/subjects', { code: 'MATH', name: 'Mathematics' }).expect(201)).body.data;
        const form1 = (await a.post('/academic/classes', { name: 'Form 1', level: 1 }).expect(201)).body.data;
        await a.post(`/academic/classes/${form1.id}/sections`, { name: 'A' }).expect(201);
        const [f1a, f1b] = (await a.post(`/academic/classes/${form1.id}/sections`, { name: 'B' }).expect(201)).body.data.sections;
        await a.put(`/academic/classes/${form1.id}/subjects`, { subjects: [{ subjectId: math.id, coefficient: 4 }] }).expect(200);
        const brenda = (await a.post('/staff', { firstName: 'Brenda', lastName: 'Ngwa', position: 'Mathematics teacher' }).expect(201)).body.data;
        const userId = fakeDb.users.find((u) => u.email === 'teacher@northfield.school')!.id;
        await a.put(`/staff/${brenda.id}/account`, { userId }).expect(200);
        await a.put('/teaching/assignments', { sectionId: f1a.id, subjectId: math.id, staffMemberId: brenda.id }).expect(200);
        const student = async (firstName: string, lastName: string) =>
          (await a.post('/students', { firstName, lastName, gender: 'female' }).expect(201)).body.data;
        const ada = await student('Ada', 'Abena');
        const bih = await student('Clarisse', 'Bih');
        const che = await student('Daniel', 'Che');
        const eto = await student('Samuel', 'Eto');
        await a.post('/enrollment', { sectionId: f1a.id, studentIds: [ada.id, bih.id, che.id], enrolledOn: day(-100) }).expect(201);
        await a.post('/enrollment', { sectionId: f1b.id, studentIds: [eto.id], enrolledOn: day(-100) }).expect(201);
        const teacher = api(await as('teacher@northfield.school'));

        // Not taken yet: everyone is shown present, and the teacher may take it.
        const fresh = (await teacher.get(`/attendance/register?sectionId=${f1a.id}`).expect(200)).body.data;
        expect(fresh).toMatchObject({ section: { label: 'Form 1 A' }, day: day(0), taken: null, editable: true, counts: { present: 3, absent: 0 } });
        expect(fresh.lines.map((l: any) => [l.fullName, l.status])).toEqual([
          ['Abena Ada', 'present'],
          ['Bih Clarisse', 'present'],
          ['Che Daniel', 'present'],
        ]);

        // Only the students who are not present are sent.
        const taken = (
          await teacher
            .put('/attendance/register', { sectionId: f1a.id, lines: [{ studentId: bih.id, status: 'absent', note: 'sick' }, { studentId: che.id, status: 'late' }] })
            .expect(200)
        ).body.data;
        // The register keeps the name of the signed-in account that took it.
        const account = fakeDb.users.find((u) => u.id === userId)!;
        expect(taken.taken.by).toBe(`${account.firstName} ${account.lastName}`);
        expect(taken.counts).toEqual({ present: 1, absent: 1, late: 1, excused: 0 });
        expect(taken.lines.find((l: any) => l.studentId === bih.id)).toMatchObject({ status: 'absent', note: 'sick' });
        expect(fakeDb.audit.some((e) => e.action === 'attendance.register.taken' && e.detail.absent === 1)).toBe(true);

        // Taken again the same day: corrected, not duplicated.
        await teacher.put('/attendance/register', { sectionId: f1a.id, lines: [{ studentId: bih.id, status: 'excused' }] }).expect(200);
        expect(fakeDb.attendanceRegisters.rows).toHaveLength(1);
        expect(fakeDb.attendanceRecords.rows.filter((r) => r.status === 'excused')).toHaveLength(1);
        expect(fakeDb.audit.some((e) => e.action === 'attendance.register.corrected')).toBe(true);

        // The teacher cannot touch yesterday, nor another class, nor tomorrow.
        const past = await teacher.put('/attendance/register', { sectionId: f1a.id, day: day(-1), lines: [] }).expect(403);
        expect(past.body.error.code).toBe('PAST_REGISTER');
        const other = await teacher.get(`/attendance/register?sectionId=${f1b.id}`).expect(403);
        expect(other.body.error.code).toBe('NOT_YOUR_CLASS');
        expect((await a.put('/attendance/register', { sectionId: f1a.id, day: day(1), lines: [] }).expect(400)).body.error.code).toBe('FUTURE_DAY');
        const stranger = await teacher.put('/attendance/register', { sectionId: f1a.id, lines: [{ studentId: eto.id, status: 'absent' }] }).expect(400);
        expect(stranger.body.error.code).toBe('NOT_IN_SECTION');

        // The administrator corrects a past day.
        await a.put('/attendance/register', { sectionId: f1a.id, day: day(-1), lines: [{ studentId: bih.id, status: 'absent' }] }).expect(200);

        // The day: the teacher sees her class, the administrator every class.
        const mine = (await teacher.get('/attendance/day').expect(200)).body.data;
        expect(mine.sections.map((x: any) => [x.label, x.size, x.taken !== null])).toEqual([['Form 1 A', 3, true]]);
        const all = (await a.get('/attendance/day').expect(200)).body.data;
        expect(all.sections.map((x: any) => [x.label, x.taken !== null])).toEqual([
          ['Form 1 A', true],
          ['Form 1 B', false],
        ]);
        // Today's register as last saved: only Bih (excused) was sent, so Ada and Che are present.
        expect(all.totals).toEqual({ present: 2, absent: 0, late: 0, excused: 1 });

        // Bih over the two days: one absence, one excused.
        const bihDays = (await a.get(`/attendance/student?studentId=${bih.id}`).expect(200)).body.data;
        expect(bihDays.totals).toEqual({ present: 0, absent: 1, late: 0, excused: 1, days: 2 });
        expect(bihDays.rate).toBe(0);
        expect(bihDays.days.map((d: any) => [d.day, d.status])).toEqual([
          [day(0), 'excused'],
          [day(-1), 'absent'],
        ]);
        const fromToday = (await a.get(`/attendance/student?studentId=${bih.id}&from=${day(0)}`).expect(200)).body.data;
        expect(fromToday.totals.days).toBe(1);

        // Absence alerts: Bih misses two more days (3 absences), Eto (Form 1 B) three days.
        for (const offset of [-2, -3]) {
          await a.put('/attendance/register', { sectionId: f1a.id, day: day(offset), lines: [{ studentId: bih.id, status: 'absent' }] }).expect(200);
        }
        for (const offset of [-1, -2, -3]) {
          await a.put('/attendance/register', { sectionId: f1b.id, day: day(offset), lines: [{ studentId: eto.id, status: 'absent' }] }).expect(200);
        }
        const school = (await a.get(`/attendance/alerts?from=${day(-10)}`).expect(200)).body.data;
        expect(school).toMatchObject({ from: day(-10), to: day(0), period: null });
        // Bih: 3 absences out of 4 days (the excused one does not count); Eto: 3 out of 3.
        expect(school.alerts.map((x: any) => [x.student.fullName, x.section, x.absent, x.excused, x.days, x.level])).toEqual([
          ['Eto Samuel', 'Form 1 B', 3, 0, 3, 'warning'],
          ['Bih Clarisse', 'Form 1 A', 3, 1, 4, 'warning'],
        ]);
        // The teacher sees only her class; with no term, the default period is the last 30 days.
        const hers = (await teacher.get('/attendance/alerts').expect(200)).body.data;
        expect(hers.from).toBe(day(-30));
        expect(hers.alerts.map((x: any) => x.student.fullName)).toEqual(['Bih Clarisse']);
        expect((await a.get(`/attendance/alerts?from=${day(0)}&to=${day(-5)}`).expect(400)).body.error.code).toBe('INVALID_PERIOD');
      });

      it('the teacher fills the mark sheet of their class, then submits it complete', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const seq = await create(teacher, s);

        const empty = (await teacher.get(`/assessments/${seq.id}/marks`).expect(200)).body.data;
        expect(empty.students.map((l: any) => [l.fullName, l.score, l.absent, l.inSection])).toEqual([
          ['Abena Ada', null, false, true],
          ['Bih Clarisse', null, false, true],
          ['Che Daniel', null, false, true],
        ]);
        expect(empty).toMatchObject({ editing: 'open', summary: { students: 3, missing: 3, average: null } });

        const bad = await save(teacher, seq.id, [[s.ada.id, '21'], [s.bih.id, 'twelve'], [s.che.id, '10']]).expect(400);
        expect(bad.body.error.code).toBe('MARKS_INVALID');
        expect(bad.body.error.errors.map((e: any) => [e.studentId, e.code])).toEqual([
          [s.ada.id, 'MARK_OUT_OF_RANGE'],
          [s.bih.id, 'MARK_INVALID'],
        ]);
        expect(fakeDb.marks.rows).toHaveLength(0);
        expect((await save(teacher, seq.id, [[s.eto.id, 10]]).expect(400)).body.error.code).toBe('STUDENT_NOT_IN_SECTION');
        expect((await save(teacher, seq.id, [[s.ada.id, 10], [s.ada.id, 11]]).expect(400)).body.error.code).toBe('DUPLICATE_STUDENT');

        const sheet = (await save(teacher, seq.id, [[s.ada.id, '12,5'], [s.bih.id, 'abs']]).expect(200)).body.data;
        expect(sheet.students.map((l: any) => [l.score, l.absent])).toEqual([[12.5, false], [null, true], [null, false]]);
        expect(sheet.summary).toMatchObject({ marked: 1, absent: 1, missing: 1, average: 12.5 });

        const incomplete = await teacher.post(`/assessments/${seq.id}/submit`).expect(409);
        expect(incomplete.body.error).toMatchObject({ code: 'MARKS_INCOMPLETE', missing: [s.che.id] });
        await save(teacher, seq.id, [[s.che.id, 9]]).expect(200);
        // Clearing a cell removes the mark.
        await save(teacher, seq.id, [[s.che.id, '']]).expect(200);
        expect(fakeDb.marks.rows).toHaveLength(2);
        await save(teacher, seq.id, [[s.che.id, 9]]).expect(200);
        await teacher.post(`/assessments/${seq.id}/submit`).expect(201);

        const closed = await save(teacher, seq.id, [[s.che.id, 10]]).expect(409);
        expect(closed.body.error.code).toBe('ASSESSMENT_NOT_OPEN');
        expect((await teacher.get(`/assessments/${seq.id}/marks`).expect(200)).body.data.editing).toBe('closed');

        // Another class: not the teacher's.
        const english = await create(s.a, s, { subjectId: s.eng.id });
        expect((await teacher.get(`/assessments/${english.id}/marks`).expect(403)).body.error.code).toBe('NOT_YOUR_CLASS');
        expect((await save(teacher, english.id, [[s.ada.id, 10]]).expect(403)).body.error.code).toBe('NOT_YOUR_CLASS');

        // Four saves changed something: the first two marks, Che 9, Che cleared, Che 9 again.
        const saved = fakeDb.audit.filter((x) => x.action === 'assessment.marks.saved');
        expect(saved).toHaveLength(4);
        expect(saved[0].detail).toMatchObject({ name: 'Sequence 1', section: 'Form 1 A', subject: 'MATH', changed: 2 });
      });

      it('a locked mark changes only by override, with a reason, and is audited', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const exams = api(await as('exams@northfield.school'));
        const seq = await create(teacher, s);
        await save(teacher, seq.id, [[s.ada.id, 14], [s.bih.id, 11], [s.che.id, 'ABS']]).expect(200);
        await teacher.post(`/assessments/${seq.id}/submit`).expect(201);
        await exams.post(`/assessments/${seq.id}/validate`).expect(201);
        await exams.post(`/assessments/${seq.id}/lock`).expect(201);

        expect((await exams.get(`/assessments/${seq.id}/marks`).expect(200)).body.data.editing).toBe('override');
        expect((await save(teacher, seq.id, [[s.ada.id, 15]]).expect(403)).body.error.code).toBe('MARKS_LOCKED');
        expect((await save(exams, seq.id, [[s.ada.id, 15]]).expect(400)).body.error.code).toBe('OVERRIDE_REASON_REQUIRED');
        expect((await save(exams, seq.id, [[s.ada.id, 15]], 'short').expect(400)).body.error.code).toBe('OVERRIDE_REASON_REQUIRED');

        const fixed = (await save(exams, seq.id, [[s.ada.id, 15], [s.che.id, 7]], 'Script re-marked after appeal').expect(200)).body.data;
        expect(fixed.students.map((l: any) => l.score)).toEqual([15, 11, 7]);
        expect(fixed.assessment.status).toBe('locked');
        const overrides = fakeDb.audit.filter((x) => x.action === 'assessment.mark.overridden');
        expect(overrides.map((x) => x.detail)).toEqual([
          expect.objectContaining({ student: 'Abena Ada', before: 14, after: 15, reason: 'Script re-marked after appeal' }),
          expect.objectContaining({ student: 'Che Daniel', before: 'ABS', after: 7 }),
        ]);
      });

      it('a student who changes section keeps their mark on the sheet; only the current class must be complete', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const seq = await create(teacher, s);
        await save(teacher, seq.id, [[s.che.id, 13]]).expect(200);
        const enrollment = fakeDb.enrollments.rows.find((e) => e.studentId === s.che.id)!;
        await s.a.post(`/enrollment/${enrollment.id}/transfer`, { sectionId: s.f1b.id, on: '2026-10-05' }).expect(201);

        const sheet = (await teacher.get(`/assessments/${seq.id}/marks`).expect(200)).body.data;
        expect(sheet.students.map((l: any) => [l.fullName, l.inSection, l.score])).toEqual([
          ['Abena Ada', true, null],
          ['Bih Clarisse', true, null],
          ['Che Daniel', false, 13],
        ]);
        expect(sheet.summary).toMatchObject({ students: 2, missing: 2, marked: 1 });
        await save(teacher, seq.id, [[s.ada.id, 10], [s.bih.id, 12]]).expect(200);
        await teacher.post(`/assessments/${seq.id}/submit`).expect(201);
      });

      it('computes results from locked assessments, or a provisional preview', async () => {
        const s = await school();
        const exams = api(await as('exams@northfield.school'));
        const teacher = api(await as('teacher@northfield.school'));
        const lockWith = async (over: object, marks: [string, unknown][], who = teacher, lock = true) => {
          const x = await create(who, s, over);
          await save(who, x.id, marks).expect(200);
          await who.post(`/assessments/${x.id}/submit`).expect(201);
          if (lock) {
            await exams.post(`/assessments/${x.id}/validate`).expect(201);
            await exams.post(`/assessments/${x.id}/lock`).expect(201);
          }
          return x;
        };
        await lockWith({}, [[s.ada.id, 16], [s.bih.id, 'ABS'], [s.che.id, 8]]);
        await lockWith({ name: 'Sequence 2', maxScore: 40, weight: 2 }, [[s.ada.id, 30], [s.bih.id, 36], [s.che.id, 12]]);
        await lockWith({ subjectId: s.eng.id }, [[s.ada.id, 12], [s.bih.id, 9], [s.che.id, 14]], s.a, false);
        await create(teacher, s, { name: 'Sequence 3' });

        const url = `/results?termId=${s.term.id}&sectionId=${s.f1a.id}`;
        const official = (await exams.get(url).expect(200)).body.data;
        expect(official).toMatchObject({
          year: { name: '2026-2027' },
          term: { name: 'First Term' },
          section: { label: 'Form 1 A' },
          provisional: false,
          pending: 2,
        });
        expect(official.counted).toHaveLength(2);
        expect(official.results.students.map((x: any) => [x.student.fullName, x.average, x.rank])).toEqual([
          ['Bih Clarisse', 18, 1],
          ['Abena Ada', 15.33, 2],
          ['Che Daniel', 6.67, 3],
        ]);
        expect(official.results.stats).toMatchObject({ size: 3, classAverage: 13.33, passRate: 66.7 });
        const mathLine = official.results.students[1].subjects.find((l: any) => l.code === 'MATH');
        expect(mathLine).toMatchObject({ coefficient: 4, teacher: 'Ngwa Brenda', average: 15.33, rank: 2 });
        expect(official.results.students[1].subjects.find((l: any) => l.code === 'ENG')).toMatchObject({ average: null, teacher: null });

        const preview = (await exams.get(`${url}&provisional=true`).expect(200)).body.data;
        expect(preview).toMatchObject({ provisional: true, pending: 1 });
        expect(preview.results.students.map((x: any) => [x.student.fullName, x.average, x.rank])).toEqual([
          ['Bih Clarisse', 14.14, 1],
          ['Abena Ada', 13.9, 2],
          ['Che Daniel', 9.81, 3],
        ]);

        const cards = (await exams.get(`/results/report-cards?termId=${s.term.id}&sectionId=${s.f1a.id}`).expect(200)).body.data;
        expect(cards).toHaveLength(3);
        expect(cards[0]).toMatchObject({
          school: { name: NORTHFIELD.name },
          section: { label: 'Form 1 A' },
          result: { student: { fullName: 'Bih Clarisse' }, rank: 1 },
          stats: { classified: 3 },
        });

        expect((await teacher.get(url).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        await exams.get(`/results?termId=${s.term.id}`).expect(400);
        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get(url).expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('grades by the school tier: a university gets letters, GPA and credits; the admin can change the profile', async () => {
        const s = await school();
        const exams = api(await as('exams@northfield.school'));
        const teacher = api(await as('teacher@northfield.school'));
        expect((await exams.get('/results/grading').expect(200)).body.data).toMatchObject({
          tier: 'secondary',
          scale: 20,
          passMark: 10,
          weighting: 'coefficient',
          ranking: true,
          gpa: false,
        });
        // Teachers can read it (academic.structure.view), to label their pages.
        expect((await teacher.get('/results/grading').expect(200)).body.data.tier).toBe('secondary');

        // Northfield becomes a university: MATH's coefficient 4 is now its credits.
        fakeDb.tenants.find((t) => t.id === NORTHFIELD.id)!.type = 'university';
        app.get(TenantDirectory).invalidateAll();
        const seq = await create(teacher, s, { name: 'Final exam' });
        await save(teacher, seq.id, [[s.ada.id, 16], [s.bih.id, 'ABS'], [s.che.id, 8]]).expect(200);
        await teacher.post(`/assessments/${seq.id}/submit`).expect(201);
        await exams.post(`/assessments/${seq.id}/validate`).expect(201);
        await exams.post(`/assessments/${seq.id}/lock`).expect(201);

        const url = `/results?termId=${s.term.id}&sectionId=${s.f1a.id}`;
        const uni = (await exams.get(url).expect(200)).body.data.results;
        expect(uni.grading).toMatchObject({ tier: 'university', weighting: 'credits', ranking: false, gpa: true });
        expect(uni.grading).toMatchObject({ scale: 100, passMark: 50 });
        // Marks out of 100 (Buea, Bamenda); no ranks: name order. 16/20 is 80, an A (4.00); 8/20 is 40, a D (1.00), below 50: no credits.
        expect(uni.students.map((x: any) => [x.student.fullName, x.average, x.rank, x.gpa, x.credits])).toEqual([
          ['Abena Ada', 80, null, 4, { attempted: 4, earned: 4 }],
          ['Bih Clarisse', null, null, null, { attempted: 0, earned: 0 }],
          ['Che Daniel', 40, null, 1, { attempted: 4, earned: 0 }],
        ]);
        expect(uni.students[0].subjects.find((l: any) => l.code === 'MATH')).toMatchObject({ letter: 'A', gradePoints: 4, passed: true, rank: null });

        // Changing the profile: only with academic.structure.manage, and only sensible values.
        expect((await teacher.put('/results/grading', { passMark: 12 }).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        expect((await s.a.put('/results/grading', { passMark: 130 }).expect(400)).body.error.code).toBe('GRADING_INVALID');
        expect((await s.a.put('/results/grading', { bands: [{ min: 10, remark: 'Pass' }, { min: 0, remark: 'Fail' }] }).expect(400)).body.error.message).toMatch(
          /letter grade/,
        );
        await s.a.put('/results/grading', { weird: 1 }).expect(400);
        const saved = (await s.a.put('/results/grading', { passMark: 60, ranking: true }).expect(200)).body.data;
        expect(saved).toMatchObject({ tier: 'university', scale: 100, passMark: 60, ranking: true, gpa: true });
        // Stored with its scale, so a later change of the default cannot move it.
        expect((fakeDb.tenants.find((t) => t.id === NORTHFIELD.id) as any).grading).toMatchObject({ scale: 100, passMark: 60, ranking: true });
        const ranked = (await exams.get(url).expect(200)).body.data.results;
        expect(ranked.students.map((x: any) => [x.student.fullName, x.rank, x.passed])).toEqual([
          ['Abena Ada', 1, true],
          ['Che Daniel', 2, false],
          ['Bih Clarisse', null, false],
        ]);
        expect(fakeDb.audit.filter((x) => x.action === 'results.grading.changed').map((x) => x.detail)).toEqual([
          expect.objectContaining({ reset: false, before: expect.objectContaining({ passMark: 50 }), after: expect.objectContaining({ passMark: 60 }) }),
        ]);

        // An empty body goes back to the tier's default.
        expect((await s.a.put('/results/grading', {}).expect(200)).body.data).toMatchObject({ scale: 100, passMark: 50, ranking: false });
      });

      it('a primary school: every subject weighs the same', async () => {
        const s = await school();
        const exams = api(await as('exams@northfield.school'));
        const teacher = api(await as('teacher@northfield.school'));
        fakeDb.tenants.find((t) => t.id === NORTHFIELD.id)!.type = 'primary';
        app.get(TenantDirectory).invalidateAll();
        const lock = async (who: ReturnType<typeof api>, over: object, marks: [string, unknown][]) => {
          const x = await create(who, s, over);
          await save(who, x.id, marks).expect(200);
          await who.post(`/assessments/${x.id}/submit`).expect(201);
          await exams.post(`/assessments/${x.id}/validate`).expect(201);
          await exams.post(`/assessments/${x.id}/lock`).expect(201);
        };
        await lock(teacher, { name: 'Test 1' }, [[s.ada.id, 16], [s.bih.id, 10], [s.che.id, 8]]);
        await lock(s.a, { name: 'Test 1', subjectId: s.eng.id }, [[s.ada.id, 10], [s.bih.id, 16], [s.che.id, 9]]);
        const r = (await exams.get(`/results?termId=${s.term.id}&sectionId=${s.f1a.id}`).expect(200)).body.data.results;
        // MATH (coefficient 4) and ENG (3) count the same: (16 + 10) / 2 = 13 for both Ada and Bih.
        expect(r.students.map((x: any) => [x.student.fullName, x.average, x.rank, x.appreciation])).toEqual([
          ['Abena Ada', 13, 1, 'Fairly good'],
          ['Bih Clarisse', 13, 1, 'Fairly good'],
          ['Che Daniel', 8.5, 3, 'Needs improvement'],
        ]);
        expect(r.students[0].subjects.map((l: any) => l.coefficient)).toEqual([1, 1]);
      });

      it('mobile money (FR-FN-03): a parent pays fees from the portal; one receipt per approval; the callback only says "look again"', async () => {
        fakeDb.modules.push({ code: 'finance', name: 'Finance', category: 'business', dependsOn: ['student'] });
        fakeDb.activate(NORTHFIELD.id, ['finance']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') {
            role.permissions = [...role.permissions, 'finance.fees.manage', 'finance.payment.record', 'finance.report.view', 'finance.mobile_money.manage'];
          }
        }
        const ROLE_PARENT = 'a0000000-0000-4000-8000-000000000071';
        fakeDb.roles.push({ id: ROLE_PARENT, tenantId: NORTHFIELD.id, name: 'Parent', archetype: 'parent', permissions: ['student.portal.view'] });
        const mother = fakeDb.addUser({ tenantId: NORTHFIELD.id, email: 'mother@northfield.school', firstName: 'Grace', lastName: 'Abena', passwordHash }, [ROLE_PARENT]);
        const s = await school();
        const a = s.a;
        fakeDb.guardianLinks.rows.push({ id: '88888888-8888-4888-8888-888888888871', tenantId: NORTHFIELD.id, userId: mother.id, studentId: s.ada.id, relationship: 'Mother' });
        const mum = api(await as('mother@northfield.school'));
        const teacher = api(await as('teacher@northfield.school'));
        await a.post('/finance/fees', { name: 'Tuition', amount: 50000 }).expect(201);
        const ask = (body: object) => mum.post('/mobile-money/requests', { studentId: s.ada.id, operator: 'mtn', ...body });
        // Approved by the simulated payer: as if time had passed.
        const later = (id: string, seconds: number) => {
          const row = fakeDb.mobileMoneyRequests.rows.find((r) => r.id === id)!;
          row.createdAt = new Date(row.createdAt.getTime() - seconds * 1000);
          row.checkedAt = null;
        };

        // Off until the school sets it up; keys never come back.
        expect((await ask({ amount: 20000, phone: '677123456' }).expect(409)).body.error.code).toBe('MOMO_OFF');
        await teacher.put('/mobile-money/account', { provider: 'simulator', environment: 'sandbox', enabled: true, portal: true }).expect(403);
        expect((await a.put('/mobile-money/account', { provider: 'mtn_momo', environment: 'sandbox', enabled: true, portal: true }).expect(400)).body.error.code).toBe('KEYS_REQUIRED');
        const keys = { apiUser: 'c72025f5-5cd1-4630-99e4-8ba4722fad56', apiKey: 'b0b8f9a3c2e74b5d9e01', subscriptionKey: 'f1e2d3c4b5a69788' };
        const saved = (await a.put('/mobile-money/account', { provider: 'mtn_momo', environment: 'sandbox', enabled: false, portal: true, ...keys }).expect(200)).body.data;
        expect(saved).toMatchObject({ provider: 'mtn_momo', keysSet: true, keyHint: '…ad56', enabled: false });
        expect(JSON.stringify(saved)).not.toContain(keys.apiKey);
        expect(JSON.stringify(fakeDb.mobileMoneyAccounts.rows)).not.toContain(keys.apiKey);
        expect(JSON.stringify(fakeDb.audit)).not.toContain(keys.apiKey);
        await a.put('/mobile-money/account', { provider: 'simulator', environment: 'sandbox', enabled: true, portal: true }).expect(200);

        // The mother sees what she owes and pays part of it.
        const options = (await mum.get(`/mobile-money/options?studentId=${s.ada.id}`).expect(200)).body.data;
        expect(options).toMatchObject({ open: true, balance: 50000, max: 50000, simulated: true, pending: null });
        expect((await teacher.get(`/mobile-money/options?studentId=${s.ada.id}`).expect(403)).body.error.code).toBe('NOT_YOUR_STUDENT');
        expect((await ask({ amount: 60000, phone: '677123456' }).expect(409)).body.error.code).toBe('OVERPAYMENT');
        expect((await ask({ amount: 20000, phone: '222 23 45 67' }).expect(400)).body.error.code).toBe('MOMO_NUMBER');
        const started = (await ask({ amount: 20000, phone: '+237 677 12 34 56' }).expect(201)).body.data;
        expect(started).toMatchObject({ status: 'pending', amount: 20000, payer: '677 •• •• 56', requestedVia: 'portal', operatorLabel: 'MTN Mobile Money', receipt: null });
        expect((await ask({ amount: 5000, phone: '677123456' }).expect(409)).body.error.code).toBe('MOMO_PENDING');
        await teacher.get(`/mobile-money/requests/${started.id}`).expect(403);

        later(started.id, 10);
        const paid = (await mum.get(`/mobile-money/requests/${started.id}`).expect(200)).body.data;
        expect(paid).toMatchObject({ status: 'successful', receipt: { receiptNumber: 'RC-2026-00001' } });
        expect((await a.get(`/finance/statement?studentId=${s.ada.id}`).expect(200)).body.data.balance).toBe(30000);
        const payment = fakeDb.payments.rows[0];
        expect(payment).toMatchObject({ method: 'mobile_money', amount: 20000, recordedByName: 'MTN Mobile Money (677 •• •• 56)' });

        // The provider calls back (no sign-in, no school header): nothing is paid twice.
        expect((await http().post(`/api/public/mobile-money/callback/northfield/${started.id}`).send({ status: 'SUCCESSFUL', amount: '999999' }).expect(200)).body.data).toEqual({ received: true });
        await http().put(`/api/public/mobile-money/callback/nowhere/${started.id}`).expect(200);
        await mum.get(`/mobile-money/requests/${started.id}`).expect(200);
        expect(fakeDb.payments.rows).toHaveLength(1);

        // Declined on the phone: no receipt; the bursar starts one at the desk.
        const declined = (await ask({ amount: 5000, phone: '677123400' }).expect(201)).body.data;
        later(declined.id, 1);
        expect((await mum.get(`/mobile-money/requests/${declined.id}`).expect(200)).body.data).toMatchObject({ status: 'failed', failureReason: 'The payer declined.', receipt: null });
        const desk = (await a.post('/mobile-money/requests', { studentId: s.ada.id, amount: 30000, phone: '699112233', operator: 'orange' }).expect(201)).body.data;
        expect(desk).toMatchObject({ requestedVia: 'desk', operatorLabel: 'Orange Money' });
        later(desk.id, 10);
        expect((await a.post('/mobile-money/requests/check').expect(200)).body.data).toEqual({ checked: 1, changed: 1 });
        const list = (await a.get('/mobile-money/requests').expect(200)).body.data;
        expect(list.totals).toEqual({ received: 50000, pending: 0, count: { successful: 2, pending: 0, failed: 1, expired: 0 } });
        expect((await a.get(`/finance/statement?studentId=${s.ada.id}`).expect(200)).body.data.balance).toBe(0);
        await mum.get('/mobile-money/requests').expect(403);

        // The parent follows the child's own payments: received (with the receipt), not completed (with the reason).
        const history = (await mum.get(`/mobile-money/students/${s.ada.id}/requests`).expect(200)).body.data;
        expect(history.map((r: any) => [r.amount, r.status])).toEqual(expect.arrayContaining([[20000, 'successful'], [5000, 'failed'], [30000, 'successful']]));
        expect(history.find((r: any) => r.amount === 20000).receipt).toMatchObject({ receiptNumber: 'RC-2026-00001' });
        expect((await teacher.get(`/mobile-money/students/${s.ada.id}/requests`).expect(403)).body.error.code).toBe('NOT_YOUR_STUDENT');

        // Whoever started a payment is told in the bell how it ended (in-app only: no message credit used).
        const notices = (userId: string) => fakeDb.notifications.rows.filter((n) => n.userId === userId && n.category === 'payment').map((n) => n.title);
        expect(notices(mother.id).sort()).toEqual(['Payment did not go through', 'Payment received: 20 000 XAF']);
        expect(fakeDb.notifications.rows.find((n) => n.userId === mother.id && n.title === 'Payment received: 20 000 XAF')!.body).toContain('Receipt RC-2026-00001');
        expect(notices(fakeDb.users.find((u) => u.email === 'admin@northfield.school')!.id)).toEqual(['Payment received: 30 000 XAF']);

        // A bank card online (FR-FN-02), simulator: portal only, no phone number; the simulated card page answers.
        await a.post('/finance/fees', { name: 'Uniform', amount: 8000 }).expect(201);
        expect((await mum.get(`/mobile-money/options?studentId=${s.ada.id}`).expect(200)).body.data.operators.map((o: any) => o.code)).toEqual(['mtn', 'orange', 'card']);
        expect((await a.get(`/mobile-money/options?studentId=${s.ada.id}`).expect(200)).body.data.operators.map((o: any) => o.code)).toEqual(['mtn', 'orange']);
        expect((await a.post('/mobile-money/requests', { studentId: s.ada.id, amount: 8000, operator: 'card' }).expect(400)).body.error.code).toBe('CARD_PORTAL_ONLY');
        const card = (await ask({ amount: 8000, operator: 'card' }).expect(201)).body.data;
        expect(card).toMatchObject({ status: 'pending', payer: 'Bank card', operatorLabel: 'Bank card', checkoutUrl: null, simulated: true });
        await mum.post(`/mobile-money/requests/${card.id}/card`, { outcome: 'paid' }).expect(400);
        expect((await a.post(`/mobile-money/requests/${card.id}/card`, { outcome: 'approved' }).expect(403)).body.error.code).toBe('NOT_YOUR_PAYMENT');
        const cardPaid = (await mum.post(`/mobile-money/requests/${card.id}/card`, { outcome: 'approved' }).expect(200)).body.data;
        expect(cardPaid).toMatchObject({ status: 'successful', receipt: { receiptNumber: 'RC-2026-00003' } });
        expect(fakeDb.payments.rows.at(-1)).toMatchObject({ method: 'card', amount: 8000, recordedByName: 'Bank card (online)' });
        expect((await mum.post(`/mobile-money/requests/${card.id}/card`, { outcome: 'declined' }).expect(409)).body.error.code).toBe('CARD_ANSWERED');
        expect(JSON.stringify(fakeDb.mobileMoneyRequests.rows.find((r) => r.id === card.id))).not.toMatch(/\d{13,19}/);

        await a.put('/mobile-money/account', { provider: 'simulator', environment: 'sandbox', enabled: true, portal: false }).expect(200);
        expect((await mum.get(`/mobile-money/options?studentId=${s.ada.id}`).expect(200)).body.data.open).toBe(false);
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['finance.momo.account', 'finance.momo.requested', 'finance.momo.successful', 'finance.momo.failed', 'finance.payment.recorded']));
      });

      it('finance: fee items per class, payments with numbered receipts, voids (never deletes), balances, collections', async () => {
        fakeDb.modules.push({ code: 'finance', name: 'Finance', category: 'business', dependsOn: ['student'] });
        fakeDb.activate(NORTHFIELD.id, ['finance']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') {
            role.permissions = [...role.permissions, 'finance.fees.manage', 'finance.payment.record', 'finance.payment.void', 'finance.report.view'];
          }
        }
        const s = await school();
        const a = s.a;
        const teacher = api(await as('teacher@northfield.school'));
        const form1 = fakeDb.classes.rows.find((c) => c.name === 'Form 1')!.id;

        // Fee items: two instalments for Form 1, a levy for every class.
        await a.post('/finance/fees', { classId: form1, name: 'Tuition, 1st instalment', amount: 50000, dueDate: '2026-09-07' }).expect(201);
        await a.post('/finance/fees', { classId: form1, name: 'Tuition, 2nd instalment', amount: 40000, dueDate: '2027-01-15' }).expect(201);
        const levy = (await a.post('/finance/fees', { name: 'PTA levy', amount: 10000 }).expect(201)).body.data;
        expect(levy).toMatchObject({ className: 'Every class', classId: null, amount: 10000 });
        expect((await a.post('/finance/fees', { name: 'PTA levy', amount: 5000 }).expect(409)).body.error.code).toBe('FEE_EXISTS');
        await a.post('/finance/fees', { name: 'Free', amount: 0 }).expect(400);
        expect((await teacher.post('/finance/fees', { name: 'Sports', amount: 2000 }).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        const fees = (await a.get('/finance/fees').expect(200)).body.data;
        expect(fees.fees.map((f: any) => [f.className, f.name, f.amount])).toEqual([
          ['Every class', 'PTA levy', 10000],
          ['Form 1', 'Tuition, 1st instalment', 50000],
          ['Form 1', 'Tuition, 2nd instalment', 40000],
        ]);

        // Payments: numbered receipts, never more than what is owed.
        const first = (await a.post('/finance/payments', { studentId: s.ada.id, amount: 30000, method: 'cash' }).expect(201)).body.data;
        expect(first.payment).toMatchObject({ receiptNumber: 'RC-2026-00001', amount: 30000, method: 'cash', voided: null });
        expect(first.balance).toMatchObject({ due: 100000, paid: 30000, balance: 70000, status: 'partial' });
        expect(first).toMatchObject({ student: { fullName: 'Abena Ada' }, section: { label: 'Form 1 A' }, school: { name: NORTHFIELD.name } });
        const over = await a.post('/finance/payments', { studentId: s.ada.id, amount: 80000, method: 'cash' }).expect(409);
        expect(over.body.error).toMatchObject({ code: 'OVERPAYMENT', balance: 70000 });
        const second = (
          await a.post('/finance/payments', { studentId: s.ada.id, amount: 70000, method: 'mobile_money', reference: ' MOMO-7781 ' }).expect(201)
        ).body.data;
        expect(second.payment).toMatchObject({ receiptNumber: 'RC-2026-00002', reference: 'MOMO-7781' });
        expect(second.balance).toMatchObject({ balance: 0, status: 'paid' });
        expect((await a.post('/finance/payments', { studentId: s.ada.id, amount: 1, method: 'cash' }).expect(409)).body.error.code).toBe('NOTHING_OWED');
        expect((await a.post('/finance/payments', { studentId: s.bih.id, amount: 1000, method: 'cash', paidOn: '2099-01-01' }).expect(400)).body.error.code).toBe(
          'FUTURE_DAY',
        );
        await a.post('/finance/payments', { studentId: s.bih.id, amount: 1000, method: 'cheque' }).expect(400);
        expect((await teacher.post('/finance/payments', { studentId: s.bih.id, amount: 1000, method: 'cash' }).expect(403)).body.error.code).toBe(
          'PERMISSION_DENIED',
        );

        // A wrong payment is voided with a reason; it stays on record and no longer counts.
        const url = `/finance/payments/${second.payment.id}/void`;
        expect((await a.post(url, { reason: 'typo' }).expect(400)).body.error.code).toBe('REASON_REQUIRED');
        const voided = (await a.post(url, { reason: 'Mobile money transfer was reversed by the operator' }).expect(201)).body.data;
        expect(voided.payment.voided).toMatchObject({ reason: 'Mobile money transfer was reversed by the operator' });
        expect(voided.balance).toMatchObject({ paid: 30000, balance: 70000, status: 'partial' });
        expect((await a.post(url, { reason: 'Mobile money transfer was reversed by the operator' }).expect(409)).body.error.code).toBe('ALREADY_VOIDED');
        expect(fakeDb.payments.rows).toHaveLength(2);
        expect(fakeDb.audit.filter((x) => x.action.startsWith('finance.payment.')).map((x) => x.action)).toEqual([
          'finance.payment.recorded',
          'finance.payment.recorded',
          'finance.payment.voided',
        ]);
        // The next receipt keeps counting up.
        const third = (await a.post('/finance/payments', { studentId: s.eto.id, amount: 25000, method: 'bank_transfer' }).expect(201)).body.data;
        expect(third.payment.receiptNumber).toBe('RC-2026-00003');

        // Balances: Form 1 owes 100 000 per student (both sections).
        const all = (await a.get('/finance/balances').expect(200)).body.data;
        expect(all.totals).toMatchObject({ students: 4, due: 400000, paid: 55000, balance: 345000, paidUp: 0, partial: 2, unpaid: 2 });
        expect(all.students.map((x: any) => [x.section.label, x.student.fullName, x.paid, x.status])).toEqual([
          ['Form 1 A', 'Abena Ada', 30000, 'partial'],
          ['Form 1 A', 'Bih Clarisse', 0, 'unpaid'],
          ['Form 1 A', 'Che Daniel', 0, 'unpaid'],
          ['Form 1 B', 'Eto Samuel', 25000, 'partial'],
        ]);
        expect((await a.get(`/finance/balances?sectionId=${s.f1b.id}`).expect(200)).body.data.totals.students).toBe(1);

        const statement = (await a.get(`/finance/statement?studentId=${s.ada.id}`).expect(200)).body.data;
        expect(statement.fees).toHaveLength(3);
        expect(statement.payments.map((p: any) => [p.receiptNumber, p.voided !== null])).toEqual([
          ['RC-2026-00002', true],
          ['RC-2026-00001', false],
        ]);

        // Today's collections leave the voided payment out.
        const today = (await a.get('/finance/collections').expect(200)).body.data;
        expect(today).toMatchObject({ total: 55000, count: 2, voided: 1, byMethod: { cash: 30000, bank_transfer: 25000, mobile_money: 0 } });
        expect(today.payments).toHaveLength(3);

        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/finance/fees').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('lesson registers (FR-AC-07, period level): the teacher of the lesson takes it; lessons skipped while at school show up', async () => {
        fakeDb.modules.push({ code: 'attendance', name: 'Attendance', category: 'business', dependsOn: ['enrollment'] });
        fakeDb.activate(NORTHFIELD.id, ['staff', 'enrollment', 'assessment', 'results', 'attendance']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'attendance.register.take', 'attendance.register.edit_late', 'attendance.report.view'];
          if (role.id === ROLE_TEACHER) role.permissions = [...role.permissions, 'attendance.register.take', 'attendance.report.view'];
        }
        const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
        const weekdayOf = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() || 7;
        const a = api(await as('admin@northfield.school'));
        const year = (await a.post('/academic/years', { name: 'This year', startDate: day(-120), endDate: day(120) }).expect(201)).body.data;
        const math = (await a.post('/academic/subjects', { code: 'MATH', name: 'Mathematics' }).expect(201)).body.data;
        const eng = (await a.post('/academic/subjects', { code: 'ENG', name: 'English' }).expect(201)).body.data;
        const form1 = (await a.post('/academic/classes', { name: 'Form 1', level: 1 }).expect(201)).body.data;
        await a.post(`/academic/classes/${form1.id}/sections`, { name: 'A' }).expect(201);
        const [f1a, f1b] = (await a.post(`/academic/classes/${form1.id}/sections`, { name: 'B' }).expect(201)).body.data.sections;
        await a.put(`/academic/classes/${form1.id}/subjects`, { subjects: [{ subjectId: math.id, coefficient: 4 }, { subjectId: eng.id, coefficient: 3 }] }).expect(200);
        const brenda = (await a.post('/staff', { firstName: 'Brenda', lastName: 'Ngwa', position: 'Mathematics teacher' }).expect(201)).body.data;
        await a.put(`/staff/${brenda.id}/account`, { userId: fakeDb.users.find((u) => u.email === 'teacher@northfield.school')!.id }).expect(200);
        await a.put('/teaching/assignments', { sectionId: f1a.id, subjectId: math.id, staffMemberId: brenda.id }).expect(200);
        const student = async (firstName: string, lastName: string) => (await a.post('/students', { firstName, lastName, gender: 'female' }).expect(201)).body.data;
        const ada = await student('Ada', 'Abena');
        const bih = await student('Clarisse', 'Bih');
        const eto = await student('Samuel', 'Eto');
        await a.post('/enrollment', { sectionId: f1a.id, studentIds: [ada.id, bih.id], enrolledOn: day(-100) }).expect(201);
        await a.post('/enrollment', { sectionId: f1b.id, studentIds: [eto.id], enrolledOn: day(-100) }).expect(201);
        // Today's timetable: Form 1 A has Mathematics (Brenda) at period 1 and English (no teacher) at period 2; Form 1 B has Mathematics at period 1.
        const slot = (sectionId: string, period: number, subjectId: string, staffMemberId: string | null) =>
          fakeDb.timetableSlots.rows.push({ id: `slot-${period}-${sectionId}`, tenantId: NORTHFIELD.id, academicYearId: year.id, sectionId, day: weekdayOf(day(0)), period, subjectId, staffMemberId, room: null });
        slot(f1a.id, 1, math.id, brenda.id);
        slot(f1a.id, 2, eng.id, null);
        slot(f1b.id, 1, math.id, null);
        const teacher = api(await as('teacher@northfield.school'));

        // The teacher sees only her lesson; the administrator sees all three.
        expect((await teacher.get('/attendance/lessons').expect(200)).body.data.lessons.map((l: any) => [l.section.label, l.period, l.subject.name, l.teacher, l.start])).toEqual([
          ['Form 1 A', 1, 'Mathematics', 'Brenda Ngwa', '07:30'],
        ]);
        expect((await a.get('/attendance/lessons').expect(200)).body.data.lessons).toHaveLength(3);

        // The daily register has everyone at school; then Bih misses Mathematics.
        await a.put('/attendance/register', { sectionId: f1a.id, lines: [] }).expect(200);
        const fresh = (await teacher.get(`/attendance/lesson?sectionId=${f1a.id}&period=1`).expect(200)).body.data;
        expect(fresh).toMatchObject({ subject: { name: 'Mathematics' }, period: 1, taken: null, editable: true, counts: { present: 2 } });
        expect(fresh.lines.map((l: any) => [l.fullName, l.status, l.daily])).toEqual([
          ['Abena Ada', 'present', 'present'],
          ['Bih Clarisse', 'present', 'present'],
        ]);
        const taken = (await teacher.put('/attendance/lesson', { sectionId: f1a.id, period: 1, lines: [{ studentId: bih.id, status: 'absent' }] }).expect(200)).body.data;
        expect(taken.counts).toEqual({ present: 1, absent: 1, late: 0, excused: 0 });
        await teacher.put('/attendance/lesson', { sectionId: f1a.id, period: 1, lines: [{ studentId: bih.id, status: 'absent', note: 'not in class' }] }).expect(200);
        expect(fakeDb.lessonRegisters.rows).toHaveLength(1);
        expect((await teacher.get('/attendance/lessons').expect(200)).body.data.lessons[0].taken).toMatchObject({ by: expect.any(String), counts: { absent: 1 } });

        // Not her lessons, no such lesson, other days, other classes.
        expect((await teacher.get(`/attendance/lesson?sectionId=${f1a.id}&period=2`).expect(403)).body.error.code).toBe('NOT_YOUR_LESSON');
        expect((await teacher.get(`/attendance/lesson?sectionId=${f1b.id}&period=1`).expect(403)).body.error.code).toBe('NOT_YOUR_LESSON');
        expect((await a.get(`/attendance/lesson?sectionId=${f1a.id}&period=5`).expect(404)).body.error.code).toBe('NO_LESSON');
        expect((await teacher.put('/attendance/lesson', { sectionId: f1a.id, period: 1, lines: [{ studentId: eto.id, status: 'absent' }] }).expect(400)).body.error.code).toBe('NOT_IN_SECTION');
        await a.put('/attendance/lesson', { sectionId: f1a.id, period: 2, lines: [{ studentId: ada.id, status: 'late' }] }).expect(200);

        // The report: lessons by subject; Bih skipped Mathematics on a day she was at school.
        const report = (await a.get(`/attendance/lessons/student?studentId=${bih.id}`).expect(200)).body.data;
        expect(report.subjects.map((x: any) => [x.name, x.lessons, x.absent, x.absenceRate])).toEqual([
          ['Mathematics', 1, 1, 100],
          ['English', 1, 0, 0],
        ]);
        expect(report.skipped).toEqual([{ day: day(0), period: 1, subject: 'Mathematics' }]);
        await teacher.get(`/attendance/lessons/student?studentId=${bih.id}`).expect(200);
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['attendance.lesson.taken', 'attendance.lesson.corrected']));
      });

      it('transcripts (FR-AC-05): published results only; issued, numbered, checked publicly, voided; prerequisites (FR-AC-01)', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const exams = api(await as('exams@northfield.school'));
        for (const role of fakeDb.roles) if (role.permissions.includes('results.publish')) role.permissions = [...role.permissions, 'results.transcript.issue'];

        expect((await exams.get(`/results/transcript?studentId=${s.ada.id}`).expect(200)).body.data.years).toEqual([]);
        expect((await exams.post('/results/transcripts', { studentId: s.ada.id }).expect(409)).body.error.code).toBe('NOTHING_PUBLISHED');
        const seq = await create(teacher, s);
        await save(teacher, seq.id, [[s.ada.id, 16], [s.bih.id, 'ABS'], [s.che.id, 8]]).expect(200);
        await teacher.post(`/assessments/${seq.id}/submit`).expect(201);
        await exams.post(`/assessments/${seq.id}/validate`).expect(201);
        await exams.post(`/assessments/${seq.id}/lock`).expect(201);
        // Locked but not published: still nothing on the transcript.
        expect((await exams.get(`/results/transcript?studentId=${s.ada.id}`).expect(200)).body.data.years).toEqual([]);
        await exams.post('/results/publish', { termId: s.term.id, sectionId: s.f1a.id }).expect(201);

        const live = (await exams.get(`/results/transcript?studentId=${s.ada.id}`).expect(200)).body.data;
        expect(live).toMatchObject({
          student: { fullName: 'Abena Ada' },
          grading: { scale: 20, passMark: 10, gpa: false },
          years: [{ year: { name: '2026-2027' }, section: 'Form 1 A', terms: [{ name: 'First Term', average: 16, rank: 1 }], average: 16, rank: 1, decision: 'promoted' }],
          totals: { average: 16, cgpa: null },
        });
        expect(live.years[0].subjects.find((x: any) => x.code === 'MATH')).toMatchObject({ average: 16, passed: true });

        await teacher.post('/results/transcripts', { studentId: s.ada.id }).expect(403);
        const issued = (await exams.post('/results/transcripts', { studentId: s.ada.id }).expect(201)).body.data;
        expect(issued).toMatchObject({ number: expect.stringMatching(/^TR-\d{4}-00001$/), transcript: { student: { fullName: 'Abena Ada' } }, voided: null, verification: { school: 'northfield' } });
        expect((await exams.post('/results/transcripts', { studentId: s.ada.id }).expect(201)).body.data.number).toMatch(/-00002$/);

        const check = (n: string, c: string) => http().get(`/api/public/transcripts/check?number=${n}&code=${c}`).set('X-Tenant', 'northfield');
        expect((await check(issued.number, issued.verification.code).expect(200)).body.data).toMatchObject({ valid: true, student: { fullName: 'Abena Ada' }, years: ['2026-2027'], average: 16, voided: false });
        expect((await check(issued.number, 'AAAAA-AAAAA').expect(200)).body.data).toEqual({ valid: false });
        expect((await exams.post(`/results/transcripts/${issued.id}/void`, { reason: 'no' }).expect(400)).body.error.code).toBe('REASON_REQUIRED');
        expect((await exams.post(`/results/transcripts/${issued.id}/void`, { reason: 'Issued with the wrong date of birth' }).expect(200)).body.data.voided).toMatchObject({ reason: 'Issued with the wrong date of birth' });
        await exams.post(`/results/transcripts/${issued.id}/void`, { reason: 'Issued with the wrong date of birth' }).expect(409);
        expect((await check(issued.number, issued.verification.code).expect(200)).body.data).toMatchObject({ valid: true, voided: true });
        expect((await exams.get(`/results/transcripts?studentId=${s.ada.id}`).expect(200)).body.data.map((t: any) => t.voided)).toEqual([false, true]);

        // Prerequisites: English requires Mathematics. Nobody in Form 1 A passed Mathematics in an earlier year.
        expect((await s.a.put(`/academic/subjects/${s.eng.id}/prerequisites`, { requires: [s.eng.id] }).expect(400)).body.error.code).toBe('PREREQUISITES_INVALID');
        await s.a.put(`/academic/subjects/${s.eng.id}/prerequisites`, { requires: [s.math.id] }).expect(200);
        expect((await s.a.put(`/academic/subjects/${s.math.id}/prerequisites`, { requires: [s.eng.id] }).expect(400)).body.error.code).toBe('PREREQUISITE_LOOP');
        await teacher.put(`/academic/subjects/${s.math.id}/prerequisites`, { requires: [] }).expect(403);
        expect((await s.a.get('/academic/prerequisites').expect(200)).body.data).toEqual([
          { subject: { id: s.eng.id, code: 'ENG', name: 'English' }, requires: [{ id: s.math.id, code: 'MATH', name: 'Mathematics' }] },
        ]);
        const gaps = (await exams.get(`/results/prerequisites?sectionId=${s.f1a.id}`).expect(200)).body.data;
        expect(gaps.rules).toBe(1);
        expect(gaps.students.map((x: any) => [x.student.fullName, x.missing])).toEqual([
          ['Abena Ada', [{ subject: 'English', requires: 'Mathematics' }]],
          ['Bih Clarisse', [{ subject: 'English', requires: 'Mathematics' }]],
          ['Che Daniel', [{ subject: 'English', requires: 'Mathematics' }]],
        ]);
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['results.transcript.issued', 'results.transcript.voided', 'academic.subject.prerequisites']));
      });

      it('student file (FR-ST-01): background and emergency contacts for the school; the health record only with its permission, readings audited without content', async () => {
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'student.health.view', 'student.health.edit', 'core.settings.manage'];
          if (role.id === ROLE_TEACHER) role.permissions = [...role.permissions, 'student.record.view'];
        }
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const file = (await s.a.get(`/students/${s.ada.id}/file`).expect(200)).body.data;
        expect(file).toEqual({
          student: { id: s.ada.id, fullName: 'Abena Ada', matricule: expect.any(String) },
          background: { nationality: null, homeAddress: null, previousSchool: null },
          contacts: [],
          health: null,
        });
        await s.a.put(`/students/${s.ada.id}/background`, { nationality: ' Cameroonian ', homeAddress: 'Molyko, Buea', previousSchool: '' }).expect(200);
        expect((await s.a.put(`/students/${s.ada.id}/contacts`, { contacts: [{ name: 'Grace', phone: 'none' }] }).expect(400)).body.error.code).toBe('CONTACTS_INVALID');
        const withContacts = (
          await s.a
            .put(`/students/${s.ada.id}/contacts`, {
              contacts: [
                { name: 'Grace Abena', relationship: 'Mother', phone: '677 12 34 56' },
                { name: 'Paul Abena', phone: '699 11 22 33' },
              ],
            })
            .expect(200)
        ).body.data;
        expect(withContacts.background).toEqual({ nationality: 'Cameroonian', homeAddress: 'Molyko, Buea', previousSchool: null });
        expect(withContacts.contacts.map((c: any) => [c.priority, c.name])).toEqual([
          [1, 'Grace Abena'],
          [2, 'Paul Abena'],
        ]);

        // Health: refused without the permission; changes audited by field name only.
        await teacher.put(`/students/${s.ada.id}/health`, { allergies: 'Peanuts' }).expect(403);
        expect((await s.a.put(`/students/${s.ada.id}/health`, { bloodGroup: 'C' }).expect(400)).body.error.code).toBe('HEALTH_INVALID');
        const healthy = (await s.a.put(`/students/${s.ada.id}/health`, { bloodGroup: 'o+', allergies: 'Peanuts' }).expect(200)).body.data;
        expect(healthy.health).toMatchObject({ bloodGroup: 'O+', allergies: 'Peanuts', conditions: null, updatedBy: 'M. Ndzana' });
        // Sealed at rest (NFR 7.8.2): the database row holds no readable medical detail.
        const stored = fakeDb.studentHealth.rows.find((r: any) => r.studentId === s.ada.id)!;
        expect(String(stored.allergies)).toMatch(/^v1\./);
        expect(JSON.stringify(stored)).not.toContain('Peanuts');
        expect(stored.conditions).toBeNull();
        // Matricule template (FR-ID-03): new students follow the school's pattern; the old matricules stay.
        expect((await s.a.get('/school/matricule-template').expect(200)).body.data.template).toBe('STU-####');
        expect((await s.a.put('/school/matricule-template', { template: 'NBC/{MM}/##' }).expect(400)).body.error.code).toBe('TEMPLATE_INVALID');
        await teacher.put('/school/matricule-template', { template: 'NBC/{YYYY}/####' }).expect(403);
        expect((await s.a.put('/school/matricule-template', { template: 'nbc/{yyyy}/####' }).expect(200)).body.data).toEqual({ template: 'NBC/{YYYY}/####', next: 'NBC/2026/0001' });
        const fresh = (await s.a.post('/students', { firstName: 'Nina', lastName: 'Fon', gender: 'female' }).expect(201)).body.data;
        expect(fresh.matricule).toBe('NBC/2026/0001');

        const changed = fakeDb.audit.find((x) => x.action === 'student.health.updated')!;
        expect(changed.detail).toEqual({ fields: ['bloodGroup', 'allergies'] });
        expect(JSON.stringify(fakeDb.audit)).not.toContain('Peanuts');

        // A teacher sees the contacts but not the health record.
        const seen = (await teacher.get(`/students/${s.ada.id}/file`).expect(200)).body.data;
        expect(seen.health).toBe('hidden');
        expect(seen.contacts).toHaveLength(2);
        const readings = fakeDb.audit.filter((x) => x.action === 'student.health.viewed');
        await s.a.get(`/students/${s.ada.id}/file`).expect(200);
        expect(fakeDb.audit.filter((x) => x.action === 'student.health.viewed').length).toBe(readings.length + 1);
      });

      it('student documents (FR-ID-03): PDF/PNG/JPEG checked by their bytes, medical ones private, counted against the plan storage (FR-PL-02)', async () => {
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'student.health.view', 'student.health.edit'];
        }
        const s = await school();
        const tokenOf = async (email: string) => (await signIn(email, 'northfield')).token;
        const admin = { 'X-Tenant': 'northfield', Authorization: `Bearer ${await tokenOf('admin@northfield.school')}` };
        const teacherH = { 'X-Tenant': 'northfield', Authorization: `Bearer ${await tokenOf('teacher@northfield.school')}` };
        const url = (q = '') => `/api/students/${s.ada.id}/documents${q}`;
        const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1500, 32)]);
        const upload = (h: object, kind: string, name: string, type: string, body: Buffer) =>
          http().post(url(`?kind=${kind}&name=${encodeURIComponent(name)}`)).set(h).set('Content-Type', type).send(body);

        expect((await upload(admin, 'birth_certificate', 'cert.pdf', 'application/pdf', Buffer.from('<html><script>x</script>')).expect(415)).body.error.code).toBe('DOCUMENT_TYPE');
        expect((await upload(admin, 'selfie', 'a.pdf', 'application/pdf', pdf).expect(400)).body.error.code).toBe('DOCUMENT_KIND');
        await upload(teacherH, 'birth_certificate', 'cert.pdf', 'application/pdf', pdf).expect(403);
        const added = (await upload(admin, 'birth_certificate', '..\\scans\\Birth Certificate.PDF', 'application/pdf', pdf).expect(201)).body.data;
        expect(added.documents[0]).toMatchObject({ kind: 'birth_certificate', fileName: 'Birth Certificate.pdf', contentType: 'application/pdf', sizeBytes: pdf.length });
        expect(added.storage).toEqual({ used: pdf.length, quota: 5 * 1024 ** 3 });
        await upload(admin, 'medical', 'Asthma plan.pdf', 'application/pdf', pdf).expect(201);

        // The teacher sees the birth certificate, not the medical document.
        const seen = (await http().get(url()).set(teacherH).expect(200)).body.data;
        expect(seen.documents.map((d: any) => d.kind)).toEqual(['birth_certificate']);
        expect(seen.hiddenMedical).toBe(1);
        const medical = fakeDb.studentDocuments.rows.find((r) => r.kind === 'medical')!;
        await http().get(url(`/${medical.id}`)).set(teacherH).expect(404);

        // Download: the same bytes, as an attachment.
        const file = await http().get(url(`/${medical.id}`)).set(admin).buffer(true).parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        }).expect(200);
        expect(file.headers['content-type']).toBe('application/pdf');
        expect(file.headers['content-disposition']).toContain('attachment;');
        expect(Buffer.compare(file.body as Buffer, pdf)).toBe(0);

        await http().delete(url(`/${medical.id}`)).set(teacherH).expect(403);
        await http().delete(url(`/${medical.id}`)).set(admin).expect(200);
        const audit = fakeDb.audit.filter((a) => a.action.startsWith('student.document.'));
        expect(audit.map((a) => a.action)).toEqual(['student.document.added', 'student.document.added', 'student.document.viewed', 'student.document.removed']);
        expect(JSON.stringify(audit.filter((a) => a.detail?.kind === 'medical'))).not.toContain('Asthma');
      });

      it('discipline (FR-AC-08): teachers log, the discipline officer sanctions and suspends, families see their own, records are voided never deleted', async () => {
        fakeDb.modules.push({ code: 'discipline', name: 'Discipline', category: 'business', dependsOn: ['student'] });
        fakeDb.activate(NORTHFIELD.id, ['discipline']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'discipline.record.view', 'discipline.incident.log', 'discipline.sanction.manage'];
          if (role.id === ROLE_TEACHER) role.permissions = [...role.permissions, 'discipline.incident.log'];
        }
        const ROLE_PARENT = 'a0000000-0000-4000-8000-000000000072';
        fakeDb.roles.push({ id: ROLE_PARENT, tenantId: NORTHFIELD.id, name: 'Parent', archetype: 'parent', permissions: ['student.portal.view'] });
        const mother = fakeDb.addUser({ tenantId: NORTHFIELD.id, email: 'mother@northfield.school', firstName: 'Grace', lastName: 'Abena', passwordHash }, [ROLE_PARENT]);
        const s = await school();
        fakeDb.guardianLinks.rows.push({ id: '88888888-8888-4888-8888-888888888872', tenantId: NORTHFIELD.id, userId: mother.id, studentId: s.ada.id, relationship: 'Mother' });
        const teacher = api(await as('teacher@northfield.school'));
        const mum = api(await as('mother@northfield.school'));
        const today = new Date().toISOString().slice(0, 10);
        const rec = (body: object) => ({ studentId: s.ada.id, description: 'Something that happened today in class.', occurredOn: today, ...body });

        // The teacher logs a commendation and infractions (one kept from the family), not sanctions.
        const praise = (await teacher.post('/discipline/records', rec({ kind: 'commendation', category: 'Helping others' })).expect(201)).body.data;
        expect(praise).toMatchObject({ kindLabel: 'Commendation', points: 1, recordedBy: 'R. Fon', canVoid: true });
        const fight = (await teacher.post('/discipline/records', rec({ kind: 'infraction', category: 'Fighting', severity: 'major' })).expect(201)).body.data;
        expect(fight.points).toBe(-3);
        await teacher.post('/discipline/records', rec({ kind: 'infraction', category: 'Suspected cheating', severity: 'serious', staffOnly: true })).expect(201);
        expect((await teacher.post('/discipline/records', rec({ kind: 'infraction', category: 'Fighting' })).expect(400)).body.error.code).toBe('DISCIPLINE_SEVERITY');
        expect((await teacher.post('/discipline/records', rec({ kind: 'sanction', category: 'Detention' })).expect(403)).body.error.code).toBe('PERMISSION_DENIED');

        // The discipline officer (here the administrator) answers the fight with a suspension.
        const susp = (await s.a.post('/discipline/records', rec({ kind: 'suspension', category: 'Suspension', startsOn: today, endsOn: today, infractionId: fight.id })).expect(201)).body.data;
        expect(susp.infraction).toMatchObject({ id: fight.id, category: 'Fighting' });
        expect((await s.a.post('/discipline/records', rec({ kind: 'expulsion', category: 'Expulsion' })).expect(400)).body.error.code).toBe('INFRACTION_REQUIRED');

        // Views: the school sees all with the summary; the teacher their own; the mother what is meant for the family.
        const officer = (await s.a.get(`/discipline/students/${s.ada.id}`).expect(200)).body.data;
        expect(officer).toMatchObject({ view: 'school', canManage: true, summary: { commendations: 1, infractions: 2, suspensions: 1, merits: 1, demerits: 8, suspendedUntil: today } });
        const mine = (await teacher.get(`/discipline/students/${s.ada.id}`).expect(200)).body.data;
        expect(mine).toMatchObject({ view: 'mine', summary: null, canManage: false });
        expect(mine.records).toHaveLength(3);
        const family = (await mum.get(`/discipline/students/${s.ada.id}`).expect(200)).body.data;
        expect(family.view).toBe('family');
        expect(family.records.map((r: any) => r.category).sort()).toEqual(['Fighting', 'Helping others', 'Suspension']);
        expect(JSON.stringify(family)).not.toContain('Suspected cheating');
        expect((await mum.get(`/discipline/students/${s.bih.id}`).expect(403)).body.error.code).toBe('NOT_YOUR_STUDENT');
        expect((await s.a.get('/discipline').expect(200)).body.data.suspended).toHaveLength(1);
        await mum.get('/discipline').expect(403);

        // The mother is told in the bell (in-app only), not about the staff-only record.
        const titles = fakeDb.notifications.rows.filter((n) => n.userId === mother.id && n.category === 'discipline').map((n) => n.title);
        expect(titles).toEqual(['Commendation: Helping others', 'Infraction: Fighting', `Suspension: from ${today} to ${today}`]);

        // Voided with a reason, never deleted; an infraction still answered is voided after its sanction.
        expect((await s.a.post(`/discipline/records/${fight.id}/void`, { reason: 'Wrong student entirely.' }).expect(409)).body.error.code).toBe('INFRACTION_ANSWERED');
        await teacher.post(`/discipline/records/${susp.id}/void`, { reason: 'Not the teacher to decide.' }).expect(403);
        const voided = (await teacher.post(`/discipline/records/${praise.id}/void`, { reason: 'Recorded for the wrong student.' }).expect(200)).body.data;
        expect(voided.voided).toMatchObject({ by: 'R. Fon', reason: 'Recorded for the wrong student.' });
        expect(fakeDb.disciplineRecords.rows).toHaveLength(4);
        expect((await mum.get(`/discipline/students/${s.ada.id}`).expect(200)).body.data.records).toHaveLength(2);
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['discipline.commendation.recorded', 'discipline.infraction.recorded', 'discipline.suspension.recorded', 'discipline.commendation.voided']));
      });

      it('clubs and teams (FR-ST-04): capacity, one captain at a time, the patron runs their club, leaving keeps the history', async () => {
        fakeDb.modules.push({ code: 'clubs', name: 'Clubs', category: 'business', dependsOn: ['student'] });
        fakeDb.activate(NORTHFIELD.id, ['clubs']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'clubs.view', 'clubs.manage'];
          if (role.id === ROLE_TEACHER) role.permissions = [...role.permissions, 'clubs.view'];
        }
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const teacherId = fakeDb.users.find((u) => u.email === 'teacher@northfield.school')!.id;
        const brenda = fakeDb.staffMembers.rows.find((r) => r.userId === teacherId)!;

        await teacher.post('/clubs', { name: 'Football', kind: 'team' }).expect(403);
        expect((await s.a.post('/clubs', { name: 'F', kind: 'team' }).expect(400)).body.error.code).toBe('CLUB_INVALID');
        const team = (await s.a.post('/clubs', { name: 'Football team', kind: 'team', meets: 'Wednesdays 15:00', capacity: 2, patronId: brenda.id }).expect(201)).body.data;
        expect(team.club).toMatchObject({ name: 'Football team', kind: 'team', capacity: 2, patron: { name: 'Brenda Ngwa' }, members: 0 });
        expect(team.canRun).toBe(true);
        expect((await teacher.get(`/clubs/${team.club.id}`).expect(200)).body.data.canRun).toBe(true);
        expect((await s.a.post('/clubs', { name: 'football TEAM', kind: 'club' }).expect(409)).body.error.code).toBe('CLUB_EXISTS');
        const id = team.club.id;

        // The patron adds members, up to the capacity.
        expect((await teacher.post(`/clubs/${id}/members`, { studentIds: [s.ada.id, s.bih.id, s.che.id] }).expect(409)).body.error.code).toBe('CLUB_FULL');
        await teacher.post(`/clubs/${id}/members`, { studentIds: [s.ada.id, s.bih.id] }).expect(200);
        await teacher.post(`/clubs/${id}/members`, { studentIds: [s.ada.id] }).expect(200); // already in: nothing changes

        // One captain at a time.
        await teacher.put(`/clubs/${id}/members/${s.ada.id}/role`, { role: 'captain' }).expect(200);
        const moved = (await teacher.put(`/clubs/${id}/members/${s.bih.id}/role`, { role: 'captain' }).expect(200)).body.data;
        expect(moved.members.map((m: any) => [m.student.fullName, m.role])).toEqual([
          ['Bih Clarisse', 'captain'],
          ['Abena Ada', 'member'],
        ]);
        await teacher.put(`/clubs/${id}/members/${s.che.id}/role`, { role: 'captain' }).expect(404);

        // Leaving keeps the history; the place frees up.
        const left = (await teacher.post(`/clubs/${id}/members/${s.bih.id}/leave`, { reason: 'Moved to the choir' }).expect(200)).body.data;
        expect(left.members).toHaveLength(1);
        expect(left.former[0]).toMatchObject({ student: { fullName: 'Bih Clarisse' }, leftReason: 'Moved to the choir', role: 'member' });
        await teacher.post(`/clubs/${id}/members`, { studentIds: [s.che.id] }).expect(200);
        expect((await s.a.get(`/clubs/student/${s.bih.id}`).expect(200)).body.data).toEqual([
          expect.objectContaining({ club: expect.objectContaining({ name: 'Football team' }), leftOn: expect.any(String) }),
        ]);

        // Another club: the teacher is not its patron.
        const choir = (await s.a.post('/clubs', { name: 'Choir', kind: 'club' }).expect(201)).body.data.club;
        expect((await teacher.get(`/clubs/${choir.id}`).expect(200)).body.data.canRun).toBe(false);
        expect((await teacher.post(`/clubs/${choir.id}/members`, { studentIds: [s.bih.id] }).expect(403)).body.error.code).toBe('NOT_YOUR_CLUB');
        expect((await s.a.patch(`/clubs/${id}`, { name: 'Football team', kind: 'team', capacity: 1 }).expect(409)).body.error.code).toBe('CLUB_FULL');
        await s.a.post(`/clubs/${choir.id}/close`).expect(200);
        expect((await s.a.get('/clubs').expect(200)).body.data.map((c: any) => c.name)).toEqual(['Football team']);
        expect((await s.a.post(`/clubs/${choir.id}/members`, { studentIds: [s.bih.id] }).expect(409)).body.error.code).toBe('CLUB_CLOSED');
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['clubs.club.created', 'clubs.members.joined', 'clubs.members.role', 'clubs.members.left', 'clubs.club.closed']));
      });

      it('departments and contracts (FR-HR-01): unique departments with a head, contract rules, contracts ending soon', async () => {
        const s = await school();
        const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
        const brenda = (await s.a.post('/staff', { firstName: 'Grace', lastName: 'Tabe', position: 'Chemistry teacher' }).expect(201)).body.data;
        const paul = (await s.a.post('/staff', { firstName: 'Paul', lastName: 'Mbu', position: 'Physics teacher' }).expect(201)).body.data;
        const eric = (await s.a.post('/staff', { firstName: 'Eric', lastName: 'Abena', position: 'Bursar', category: 'non_teaching' }).expect(201)).body.data;

        const sciences = (await s.a.post('/hr/departments', { name: 'Sciences', headStaffId: brenda.id }).expect(201)).body.data;
        expect(sciences).toEqual([{ id: expect.any(String), name: 'Sciences', head: { id: brenda.id, name: 'Grace Tabe' }, members: 1 }]);
        expect((await s.a.post('/hr/departments', { name: 'sciences' }).expect(409)).body.error.code).toBe('DEPARTMENT_EXISTS');
        const sciId = sciences[0].id;

        expect((await s.a.put(`/hr/staff/${paul.id}/contract`, { contractType: 'fixed_term', contractStart: day(-300) }).expect(400)).body.error.code).toBe('CONTRACT_INVALID');
        expect((await s.a.put(`/hr/staff/${brenda.id}/contract`, { contractType: 'permanent', contractStart: '2024-09-02', contractEnd: day(30) }).expect(400)).body.error.code).toBe(
          'CONTRACT_INVALID',
        );
        const contracted = (await s.a.put(`/hr/staff/${paul.id}/contract`, { departmentId: sciId, contractType: 'fixed_term', contractStart: day(-300), contractEnd: day(20) }).expect(200)).body.data;
        expect(contracted).toMatchObject({ departmentId: sciId, contract: { type: 'fixed_term', start: day(-300), end: day(20) } });
        await s.a.put(`/hr/staff/${eric.id}/contract`, { contractType: 'temporary', contractStart: day(-90), contractEnd: day(-5) }).expect(200);
        await s.a.put(`/hr/staff/${brenda.id}/contract`, { departmentId: sciId, contractType: 'permanent', contractStart: '2024-09-02' }).expect(200);

        const ending = (await s.a.get('/hr/contracts/ending').expect(200)).body.data.contracts;
        expect(ending.map((c: any) => [c.staff.fullName, c.daysLeft, c.contractLabel])).toEqual([
          ['Abena Eric', -5, 'Temporary'],
          ['Mbu Paul', 20, 'Fixed term'],
        ]);
        expect((await s.a.get('/hr/contracts/ending?within=10').expect(200)).body.data.contracts).toHaveLength(1);
        expect((await s.a.get('/hr/departments').expect(200)).body.data[0].members).toBe(2);
        expect((await s.a.del(`/hr/departments/${sciId}`).expect(409)).body.error.code).toBe('DEPARTMENT_NOT_EMPTY');
        const arts = (await s.a.post('/hr/departments', { name: 'Arts' }).expect(201)).body.data.find((d: any) => d.name === 'Arts');
        await s.a.del(`/hr/departments/${arts.id}`).expect(200);
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['staff.department.created', 'staff.contract.updated', 'staff.department.deleted']));

        // Certifications (FR-ID-05): on the dossier; those that expire are listed for renewal.
        expect((await s.a.post(`/hr/staff/${paul.id}/certifications`, { title: 'First aid', issuer: 'Red Cross', issuedOn: day(3) }).expect(400)).body.error.code).toBe('CERTIFICATION_INVALID');
        await s.a.post(`/hr/staff/${paul.id}/certifications`, { title: 'Teaching diploma (DIPES II)', issuer: 'ENS Yaounde', reference: 'DIP-2019-114', issuedOn: '2019-07-15' }).expect(201);
        const certs = (await s.a.post(`/hr/staff/${paul.id}/certifications`, { title: 'First aid', issuer: 'Red Cross', issuedOn: day(-700), expiresOn: day(25) }).expect(201)).body.data;
        expect(certs.map((c: any) => c.title)).toEqual(['First aid', 'Teaching diploma (DIPES II)']);
        const expiring = (await s.a.get('/hr/certifications/expiring').expect(200)).body.data;
        expect(expiring).toEqual([expect.objectContaining({ title: 'First aid', daysLeft: 25, staff: expect.objectContaining({ fullName: 'Mbu Paul' }) })]);
        expect((await s.a.del(`/hr/certifications/${certs[0].id}`).expect(200)).body.data).toHaveLength(1);
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['staff.certification.added', 'staff.certification.removed']));
      });

      it('plans and student quotas (FR-PL-02): the Super Admin sets the plan; enrollment stops at the quota', async () => {
        const s = await school(); // four students enrolled
        const sa = { Authorization: `Bearer ${(await signIn('superadmin@yese.local', null)).token}` };
        expect((await http().get('/api/platform/plans').set(sa).expect(200)).body.data.map((p: any) => [p.code, p.studentQuota])).toEqual([
          ['trial', 50],
          ['starter', 300],
          ['standard', 1000],
          ['premium', null],
          ['custom', null],
        ]);
        await s.a.put(`/platform/schools/${NORTHFIELD.id}/plan`, { plan: 'premium' }).expect(403);
        await http().put(`/api/platform/schools/${NORTHFIELD.id}/plan`).set(sa).send({ plan: 'gold' }).expect(400);
        await http().put(`/api/platform/schools/${NORTHFIELD.id}/plan`).set(sa).send({ plan: 'custom', studentQuota: 0 }).expect(400);
        const set = (await http().put(`/api/platform/schools/${NORTHFIELD.id}/plan`).set(sa).send({ plan: 'custom', studentQuota: 5 }).expect(200)).body.data;
        expect(set).toMatchObject({ plan: 'custom', planName: 'Custom', studentQuota: 5, enrolled: 4, year: '2026-2027' });
        expect((await s.a.get('/enrollment/quota').expect(200)).body.data).toMatchObject({ planName: 'Custom', studentQuota: 5, enrolled: 4 });

        const fon = (await s.a.post('/students', { firstName: 'Zoe', lastName: 'Fon', gender: 'female' }).expect(201)).body.data;
        const tabe = (await s.a.post('/students', { firstName: 'Paul', lastName: 'Tabe', gender: 'male' }).expect(201)).body.data;
        const over = (await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [fon.id, tabe.id], enrolledOn: '2026-09-07' }).expect(409)).body.error;
        expect(over).toMatchObject({ code: 'QUOTA_REACHED', quota: 5, enrolled: 4 });
        expect(over.message).toContain('room for 1 more, not 2');
        await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [fon.id], enrolledOn: '2026-09-07' }).expect(201);
        expect((await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [tabe.id], enrolledOn: '2026-09-07' }).expect(409)).body.error.code).toBe('QUOTA_REACHED');

        // A plan with no limit lets the school go on; the change is audited.
        await http().put(`/api/platform/schools/${NORTHFIELD.id}/plan`).set(sa).send({ plan: 'premium' }).expect(200);
        await s.a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [tabe.id], enrolledOn: '2026-09-07' }).expect(201);
        expect((await http().get('/api/platform/usage').set(sa).expect(200)).body.data.find((u: any) => u.school.slug === 'northfield')).toMatchObject({
          plan: 'premium',
          studentQuota: null,
          enrolled: 6,
        });
        expect(fakeDb.actions()).toContain('tenant.plan.changed');
      });

      it('support sessions (FR-PL-03): reason, second factor, one-time ticket, read-only by default, audited, ended from either side', async () => {
        const s = await school();
        const sa = { Authorization: `Bearer ${(await signIn('superadmin@yese.local', null)).token}` };
        const saId = fakeDb.users.find((u) => u.email === 'superadmin@yese.local')!.id;
        const adminId = fakeDb.users.find((u) => u.email === 'admin@northfield.school')!.id;
        const start = (body: object) => http().post(`/api/platform/schools/${NORTHFIELD.id}/support`).set(sa).send(body);
        const body = { userId: adminId, reason: 'Bursar cannot see the December receipts', minutes: 30 };

        const people = (await http().get(`/api/platform/schools/${NORTHFIELD.id}/users?search=admin`).set(sa).expect(200)).body.data;
        expect(people).toEqual([expect.objectContaining({ id: adminId, email: 'admin@northfield.school' })]);
        expect((await s.a.post(`/platform/schools/${NORTHFIELD.id}/support`, body).expect(403)).body.error.code).toBe('SUPER_ADMIN_ONLY');
        expect((await start(body).expect(403)).body.error.code).toBe('MFA_REQUIRED');
        fakeDb.users.find((u) => u.id === saId)!.mfaEnabledAt = new Date();
        expect((await start({ ...body, reason: 'help' }).expect(400)).body.error.code).toBe('REASON_REQUIRED');
        await start({ ...body, minutes: 120 }).expect(400);
        const sunriseAdmin = fakeDb.users.find((u) => u.email === 'admin@sunrise.school')!.id;
        expect((await start({ ...body, userId: sunriseAdmin }).expect(404)).body.error.code).toBe('USER_NOT_FOUND');
        const ticket = (await start(body).expect(201)).body.data;
        expect(ticket).toMatchObject({ school: { slug: 'northfield' }, as: { id: adminId, name: 'M. Ndzana' }, readOnly: true, ticketExpiresInSeconds: 120 });

        // The ticket works once, and only at Northfield.
        const redeem = (school: string, t: string) => http().post('/api/auth/support/redeem').set('X-Tenant', school).send({ ticket: t });
        expect((await redeem('sunrise', ticket.ticket).expect(401)).body.error.code).toBe('SUPPORT_TICKET_INVALID');
        const opened = (await redeem('northfield', ticket.ticket).expect(200)).body.data;
        expect(opened.user).toMatchObject({ email: 'admin@northfield.school', support: { superAdminName: 'Platform Super Admin', readOnly: true } });
        await redeem('northfield', ticket.ticket).expect(401);
        const sup = api({ 'X-Tenant': 'northfield', Authorization: `Bearer ${opened.accessToken}` });

        // Read-only: reading works, changing does not; never the person's password or second factor.
        await sup.get('/enrollment').expect(200);
        expect((await sup.get('/auth/me').expect(200)).body.data.support).toMatchObject({ reason: 'Bursar cannot see the December receipts', readOnly: true });
        expect((await sup.post('/students', { firstName: 'Zoe', lastName: 'Fon', gender: 'female' }).expect(403)).body.error.code).toBe('SUPPORT_READ_ONLY');
        expect((await sup.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Another-Pass-2026x' }).expect(403)).body.error.code).toBe('NOT_DURING_SUPPORT');
        expect((await sup.get('/auth/mfa').expect(403)).body.error.code).toBe('NOT_DURING_SUPPORT');
        expect(fakeDb.audit.find((x) => x.action === 'support.session.started')).toMatchObject({ tenantId: NORTHFIELD.id, actorUserId: saId, impersonatorId: saId });

        // Ended from the school side: the sign-in stops at once.
        await sup.post('/auth/support/end').expect(200);
        await sup.get('/enrollment').expect(401);

        // Allowed to change things: every change carries the Super Admin as the impersonator.
        const rw = (await start({ ...body, allowChanges: true, minutes: 10 }).expect(201)).body.data;
        const rwOpen = (await redeem('northfield', rw.ticket).expect(200)).body.data;
        const rwApi = api({ 'X-Tenant': 'northfield', Authorization: `Bearer ${rwOpen.accessToken}` });
        await rwApi.post('/students', { firstName: 'Zoe', lastName: 'Fon', gender: 'female' }).expect(201);
        expect(fakeDb.audit.find((x) => x.action === 'student.created' && x.impersonatorId === saId)).toMatchObject({ actorUserId: adminId, tenantId: NORTHFIELD.id });
        expect(fakeDb.audit.filter((x) => x.action === 'student.created' && !x.impersonatorId).length).toBeGreaterThan(0); // the school's own work stays unmarked

        // Ended from the platform.
        await http().post(`/api/platform/support/${rw.id}/end`).set(sa).expect(200);
        expect((await rwApi.get('/enrollment').expect(401)).body.error.code).toBe('SUPPORT_ENDED');
        const list = (await http().get('/api/platform/support').set(sa).expect(200)).body.data;
        expect(list.map((x: any) => [x.as.name, x.state])).toEqual([
          ['M. Ndzana', 'ended'],
          ['M. Ndzana', 'ended'],
        ]);
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['support.session.requested', 'support.session.started', 'support.session.ended']));
      });

      it('scholarships, bursaries, the sibling discount and invoices (FR-FN-01): every balance reads the net fees', async () => {
        fakeDb.modules.push({ code: 'finance', name: 'Finance', category: 'business', dependsOn: ['student'] });
        fakeDb.activate(NORTHFIELD.id, ['finance']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') {
            role.permissions = [
              ...role.permissions,
              'finance.fees.manage',
              'finance.payment.record',
              'finance.payment.void',
              'finance.report.view',
              'finance.reduction.manage',
              'finance.invoice.issue',
            ];
          }
        }
        const s = await school();
        const a = s.a;
        const teacher = api(await as('teacher@northfield.school'));
        const form1 = fakeDb.classes.rows.find((c) => c.name === 'Form 1')!.id;
        const t1 = (await a.post('/finance/fees', { classId: form1, name: 'Tuition, 1st instalment', amount: 50000, dueDate: '2026-09-07' }).expect(201)).body.data;
        const t2 = (await a.post('/finance/fees', { classId: form1, name: 'Tuition, 2nd instalment', amount: 40000, dueDate: '2027-01-15' }).expect(201)).body.data;
        const pta = (await a.post('/finance/fees', { name: 'PTA levy', amount: 10000 }).expect(201)).body.data;
        const form2 = (await a.post('/academic/classes', { name: 'Form 2', level: 2 }).expect(201)).body.data;
        const lab = (await a.post('/finance/fees', { classId: form2.id, name: 'Laboratory', amount: 15000 }).expect(201)).body.data;

        // Ada (Form 1 A) and Eto (Form 1 B) share a guardian phone: one family. No rule yet: nobody gets anything.
        fakeDb.students.rows.find((r) => r.id === s.ada.id)!.guardianPhone = '+237 6 77 12 34 56';
        fakeDb.students.rows.find((r) => r.id === s.eto.id)!.guardianPhone = '677123456';
        let sib = (await a.get('/finance/siblings').expect(200)).body.data;
        expect(sib.policy).toBeNull();
        expect(sib.families.map((f: any) => f.members.map((m: any) => [m.student.fullName, m.rank, m.percent]))).toEqual([
          [
            ['Abena Ada', 1, 0],
            ['Eto Samuel', 2, 0],
          ],
        ]);
        expect((await a.put('/finance/siblings', { secondPercent: 20, thirdPercent: 10, feeItemIds: [] }).expect(400)).body.error.code).toBe('SIBLING_POLICY_INVALID');
        await teacher.put('/finance/siblings', { secondPercent: 10, thirdPercent: 20, feeItemIds: [] }).expect(403);
        sib = (await a.put('/finance/siblings', { secondPercent: 10, thirdPercent: 20, feeItemIds: [t1.id, t2.id] }).expect(200)).body.data;
        expect(sib.policy).toMatchObject({ secondPercent: 10, thirdPercent: 20, feeItemIds: [t1.id, t2.id] });
        expect(sib.families[0].members[1]).toMatchObject({ rank: 2, percent: 10, gross: 100000, discount: 9000 });

        // Eto pays 10 % less on tuition only: 100 000 - 9 000.
        let eto = (await a.get(`/finance/statement?studentId=${s.eto.id}`).expect(200)).body.data;
        expect(eto).toMatchObject({ gross: 100000, reduced: 9000, due: 91000, balance: 91000, sibling: { rank: 2, size: 2, percent: 10 } });
        expect(eto.lines.map((l: any) => [l.name, l.net])).toEqual([
          ['Tuition, 1st instalment', 45000],
          ['Tuition, 2nd instalment', 36000],
          ['PTA levy', 10000],
        ]);

        // Awards: a half scholarship for Bih; a 15 000 bursary on the PTA levy for Che, which only takes 10 000.
        const grant = (body: object) => a.post('/finance/reductions', { kind: 'scholarship', label: 'Excellence scholarship', mode: 'percent', value: 50, ...body });
        expect((await grant({ studentId: s.bih.id, value: 120 }).expect(400)).body.error.code).toBe('REDUCTION_INVALID');
        expect((await grant({ studentId: s.bih.id, feeItemId: lab.id }).expect(400)).body.error.code).toBe('FEE_NOT_FOR_CLASS');
        await grant({ studentId: s.bih.id, kind: 'lottery' }).expect(400);
        await teacher.post('/finance/reductions', { studentId: s.bih.id, kind: 'scholarship', label: 'Mine', mode: 'percent', value: 100 }).expect(403);
        const half = (await grant({ studentId: s.bih.id, reason: 'Top of the entrance examination' }).expect(201)).body.data;
        expect(half).toMatchObject({ kindLabel: 'Scholarship', label: 'Excellence scholarship', amount: 50000, grantedBy: 'M. Ndzana', revoked: null });
        const waiver = (await grant({ studentId: s.che.id, kind: 'bursary', label: 'PTA bursary', mode: 'fixed', value: 15000, feeItemId: pta.id }).expect(201)).body.data;
        expect(waiver).toMatchObject({ amount: 10000, feeItem: { id: pta.id, name: 'PTA levy' } });
        expect((await a.del(`/finance/fees/${pta.id}`).expect(409)).body.error.code).toBe('FEE_HAS_AWARDS');

        const balances = (await a.get('/finance/balances').expect(200)).body.data;
        expect(balances.totals).toMatchObject({ students: 4, due: 100000 + 50000 + 90000 + 91000, balance: 331000 });
        expect(balances.students.find((l: any) => l.student.id === s.bih.id)).toMatchObject({ gross: 100000, reduced: 50000, due: 50000 });

        // Payments stop at the net amount; revoking the award brings the rest back.
        const paid = (await a.post('/finance/payments', { studentId: s.bih.id, amount: 50000, method: 'cash' }).expect(201)).body.data;
        expect(paid.balance).toMatchObject({ due: 50000, balance: 0, status: 'paid', credit: 0 });
        expect((await a.post('/finance/payments', { studentId: s.bih.id, amount: 1000, method: 'cash' }).expect(409)).body.error.code).toBe('NOTHING_OWED');
        expect((await a.post(`/finance/reductions/${half.id}/revoke`, { reason: 'short' }).expect(400)).body.error.code).toBe('REASON_REQUIRED');
        const revoked = (await a.post(`/finance/reductions/${half.id}/revoke`, { reason: 'Did not keep the required average' }).expect(200)).body.data;
        expect(revoked).toMatchObject({ amount: 0, revoked: { by: 'M. Ndzana', reason: 'Did not keep the required average' } });
        await a.post(`/finance/reductions/${half.id}/revoke`, { reason: 'Did not keep the required average' }).expect(409);
        expect((await a.get(`/finance/statement?studentId=${s.bih.id}`).expect(200)).body.data).toMatchObject({ due: 100000, balance: 50000, reduced: 0 });
        expect((await a.get('/finance/reductions').expect(200)).body.data.reductions).toHaveLength(1);
        expect((await a.get('/finance/reductions?all=true').expect(200)).body.data.reductions).toHaveLength(2);

        // An award after payment leaves a credit to refund.
        await a.post('/finance/payments', { studentId: s.che.id, amount: 20000, method: 'mobile_money', reference: 'MOMO-1' }).expect(201);
        await grant({ studentId: s.che.id, label: 'Full scholarship', value: 100 }).expect(201);
        expect((await a.get(`/finance/statement?studentId=${s.che.id}`).expect(200)).body.data).toMatchObject({ due: 0, paid: 20000, balance: 0, credit: 20000 });

        // Invoices: numbered, frozen, voided rather than deleted. The class run skips those who owe nothing.
        const one = (await a.post('/finance/invoices', { studentId: s.eto.id }).expect(201)).body.data.issued;
        expect(one).toHaveLength(1);
        expect(one[0]).toMatchObject({ number: 'INV-2026-00001', section: 'Form 1 B', gross: 100000, reduced: 9000, net: 91000, balance: 91000, issuedBy: 'M. Ndzana' });
        expect(one[0].lines[0]).toEqual({ name: 'Tuition, 1st instalment', dueDate: '2026-09-07', amount: 50000, reductions: [{ label: 'Sibling discount (10%)', amount: 5000 }], net: 45000 });
        const run = (await a.post('/finance/invoices', { sectionId: s.f1a.id }).expect(201)).body.data.issued;
        expect(run.map((i: any) => [i.number, i.student.fullName, i.balance])).toEqual([
          ['INV-2026-00002', 'Abena Ada', 100000],
          ['INV-2026-00003', 'Bih Clarisse', 50000],
        ]);
        await a.post('/finance/payments', { studentId: s.eto.id, amount: 40000, method: 'cash' }).expect(201);
        const shown = (await a.get(`/finance/invoices/${one[0].id}`).expect(200)).body.data;
        expect(shown).toMatchObject({ number: 'INV-2026-00001', balance: 91000, balanceNow: 51000, school: { name: expect.any(String) } });
        expect((await a.post(`/finance/invoices/${one[0].id}/void`, { reason: 'no' }).expect(400)).body.error.code).toBe('REASON_REQUIRED');
        expect((await a.post(`/finance/invoices/${one[0].id}/void`, { reason: 'Issued before the bursary decision' }).expect(200)).body.data.voided).toMatchObject({ by: 'M. Ndzana' });
        await a.post(`/finance/invoices/${one[0].id}/void`, { reason: 'Issued before the bursary decision' }).expect(409);
        expect((await a.get(`/finance/invoices?studentId=${s.eto.id}`).expect(200)).body.data.invoices).toEqual([expect.objectContaining({ number: 'INV-2026-00001', voided: true })]);
        expect((await a.get(`/finance/invoices?sectionId=${s.f1a.id}`).expect(200)).body.data.invoices).toHaveLength(2);
        await teacher.post('/finance/invoices', { studentId: s.ada.id }).expect(403);

        expect(fakeDb.actions()).toEqual(
          expect.arrayContaining(['finance.sibling_discount.set', 'finance.reduction.granted', 'finance.reduction.revoked', 'finance.invoice.issued', 'finance.invoice.voided']),
        );
      });

      it('guardians and the parent portal: a parent sees only their own children, and only published results', async () => {
        fakeDb.roles.push({
          id: 'a0000000-0000-4000-8000-000000000009',
          tenantId: NORTHFIELD.id,
          name: 'Parent',
          archetype: 'parent',
          permissions: ['student.portal.view'],
        });
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'student.guardian.manage'];
        }
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const exams = api(await as('exams@northfield.school'));
        const seq = await create(teacher, s);
        await save(teacher, seq.id, [[s.ada.id, 16], [s.bih.id, 'ABS'], [s.che.id, 8]]).expect(200);
        await teacher.post(`/assessments/${seq.id}/submit`).expect(201);
        await exams.post(`/assessments/${seq.id}/validate`).expect(201);
        await exams.post(`/assessments/${seq.id}/lock`).expect(201);
        await exams.post('/results/publish', { termId: s.term.id, sectionId: s.f1a.id }).expect(201);

        // The school gives Ada's mother an account; the temporary password is shown once.
        const made = (
          await s.a
            .post(`/students/${s.ada.id}/guardians`, { email: 'Grace.Abena@Mail.cm', firstName: 'Grace', lastName: 'Abena', relationship: 'Mother' })
            .expect(201)
        ).body.data;
        expect(made).toMatchObject({
          created: true,
          guardian: { email: 'grace.abena@mail.cm', fullName: 'Grace Abena', relationship: 'Mother', pending: true },
        });
        expect(made.temporaryPassword).toMatch(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/);
        // Her other child (Form 1 B): the same account, no new password.
        const sibling = (await s.a.post(`/students/${s.eto.id}/guardians`, { email: 'grace.abena@mail.cm', relationship: 'Mother' }).expect(201)).body.data;
        expect(sibling).toMatchObject({ created: false, temporaryPassword: null });
        expect((await s.a.post(`/students/${s.ada.id}/guardians`, { email: 'grace.abena@mail.cm' }).expect(409)).body.error.code).toBe('ALREADY_LINKED');
        expect((await s.a.post(`/students/${s.bih.id}/guardians`, { email: 'someone@mail.cm' }).expect(400)).body.error.code).toBe('NAME_REQUIRED');
        expect((await teacher.post(`/students/${s.bih.id}/guardians`, { email: 'x@mail.cm', firstName: 'X', lastName: 'Y' }).expect(403)).body.error.code).toBe(
          'PERMISSION_DENIED',
        );
        expect((await teacher.get(`/students/${s.ada.id}/guardians`).expect(200)).body.data.map((g: any) => g.fullName)).toEqual(['Grace Abena']);

        // She signs in (her own password by now) and sees her two children, nothing else.
        const mother = fakeDb.users.find((u) => u.email === 'grace.abena@mail.cm')!;
        Object.assign(mother, { passwordHash, mustChangePassword: false });
        const p = api(await as('grace.abena@mail.cm'));
        const kids = (await p.get('/portal/children').expect(200)).body.data;
        expect(kids.map((k: any) => [k.student.fullName, k.section.label, k.relationship])).toEqual([
          ['Abena Ada', 'Form 1 A', 'Mother'],
          ['Eto Samuel', 'Form 1 B', 'Mother'],
        ]);
        expect(kids[0].results).toEqual([expect.objectContaining({ name: 'First Term', average: 16, rank: 1, classified: 2, passed: true })]);
        expect(kids[1].results).toEqual([]); // Form 1 B is not published
        expect(kids[0]).toMatchObject({ attendance: null, fees: null }); // modules off here

        const card = (await p.get(`/portal/report-card?studentId=${s.ada.id}&termId=${s.term.id}`).expect(200)).body.data;
        expect(card).toMatchObject({ published: true, result: { student: { fullName: 'Abena Ada' }, average: 16 } });
        expect((await p.get(`/portal/report-card?studentId=${s.eto.id}&termId=${s.term.id}`).expect(404)).body.error.code).toBe('NOT_PUBLISHED');
        expect((await p.get(`/portal/report-card?studentId=${s.bih.id}&termId=${s.term.id}`).expect(404)).body.error.code).toBe('STUDENT_NOT_FOUND');
        expect((await p.get('/students').expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        expect((await p.get(`/results?termId=${s.term.id}&sectionId=${s.f1a.id}`).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        expect((await s.a.get('/portal/children').expect(403)).body.error.code).toBe('PERMISSION_DENIED');

        await s.a.del(`/students/${s.eto.id}/guardians/${mother.id}`).expect(200);
        expect((await p.get('/portal/children').expect(200)).body.data).toHaveLength(1);
        expect(fakeDb.audit.filter((x) => x.action.startsWith('student.guardian.')).map((x) => x.action)).toEqual([
          'student.guardian.linked',
          'student.guardian.linked',
          'student.guardian.unlinked',
        ]);
      });

      it('timetable: bell times, one lesson per cell, a teacher or a room never in two classes at once', async () => {
        fakeDb.modules.push({ code: 'timetable', name: 'Timetable', category: 'business', dependsOn: ['academic'] });
        fakeDb.activate(NORTHFIELD.id, ['timetable']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'timetable.schedule.manage'];
        }
        const s = await school();
        const a = s.a;
        const teacher = api(await as('teacher@northfield.school'));
        const brenda = fakeDb.staffMembers.rows.find((m) => m.firstName === 'Brenda')!;
        // Brenda also teaches MATH in Form 1 B; nobody is assigned to ENG yet.
        await a.put('/teaching/assignments', { sectionId: s.f1b.id, subjectId: s.math.id, staffMemberId: brenda.id }).expect(200);

        // A school starts with the default bell times, then sets its own.
        const start = (await a.get('/timetable/periods').expect(200)).body.data;
        expect(start).toMatchObject({ saved: false, year: { name: '2026-2027' } });
        expect(start.periods).toHaveLength(9);
        const bells = [
          { number: 1, start: '07:30', end: '08:30', kind: 'lesson' },
          { number: 2, start: '08:30', end: '09:30', kind: 'lesson' },
          { number: 3, start: '09:30', end: '09:50', kind: 'break', label: ' Break ' },
          { number: 4, start: '09:50', end: '10:50', kind: 'lesson' },
        ];
        const overlap = [bells[0], { ...bells[1], start: '08:00' }];
        expect((await a.put('/timetable/periods', { periods: overlap }).expect(400)).body.error.code).toBe('PERIODS_INVALID');
        expect((await teacher.put('/timetable/periods', { periods: bells }).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        const saved = (await a.put('/timetable/periods', { periods: bells }).expect(200)).body.data;
        expect(saved.saved).toBe(true);
        expect(saved.periods.map((p: any) => [p.number, p.kind, p.label])).toEqual([
          [1, 'lesson', null],
          [2, 'lesson', null],
          [3, 'break', 'Break'],
          [4, 'lesson', null],
        ]);

        // Lessons: the teacher comes from the assignment.
        const slot = (over: object) => ({ sectionId: s.f1a.id, day: 1, period: 1, subjectId: s.math.id, ...over });
        const first = (await a.put('/timetable/slots', slot({ room: 'Lab 1' })).expect(200)).body.data;
        expect(first).toMatchObject({ day: 1, period: 1, subject: { code: 'MATH' }, teacher: { name: 'Brenda Ngwa' }, section: { label: 'Form 1 A' }, room: 'Lab 1' });
        expect((await teacher.put('/timetable/slots', slot({ day: 2 })).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        const busy = await a.put('/timetable/slots', slot({ sectionId: s.f1b.id })).expect(409);
        expect(busy.body.error).toMatchObject({ code: 'TEACHER_BUSY', with: 'Form 1 A' });
        const room = await a.put('/timetable/slots', slot({ sectionId: s.f1b.id, subjectId: s.eng.id, room: ' lab  1 ' })).expect(409);
        expect(room.body.error.code).toBe('ROOM_BUSY');
        const eng = (await a.put('/timetable/slots', slot({ sectionId: s.f1b.id, subjectId: s.eng.id, room: 'Room 2' })).expect(200)).body.data;
        expect(eng).toMatchObject({ teacher: null, section: { label: 'Form 1 B' } });
        expect((await a.put('/timetable/slots', slot({ period: 3 })).expect(400)).body.error.code).toBe('NOT_A_LESSON');
        expect((await a.put('/timetable/slots', slot({ period: 5 })).expect(400)).body.error.code).toBe('PERIOD_NOT_FOUND');
        const hist = (await a.post('/academic/subjects', { code: 'HIST', name: 'History' }).expect(201)).body.data;
        expect((await a.put('/timetable/slots', slot({ subjectId: hist.id })).expect(400)).body.error.code).toBe('SUBJECT_NOT_IN_CLASS');

        // A cell holds one lesson: putting another one replaces it.
        await a.put('/timetable/slots', slot({ day: 2, period: 2 })).expect(200);
        await a.put('/timetable/slots', slot({ day: 2, period: 2, subjectId: s.eng.id })).expect(200);
        await a.put('/timetable/slots', slot({ day: 3, period: 4 })).expect(200);
        expect(fakeDb.timetableSlots.rows).toHaveLength(4);

        const week = (await teacher.get(`/timetable/section?sectionId=${s.f1a.id}`).expect(200)).body.data;
        expect(week.days.map((d: any) => d.name)).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);
        expect(week.slots.map((x: any) => [x.day, x.period, x.subject.code])).toEqual([
          [1, 1, 'MATH'],
          [2, 2, 'ENG'],
          [3, 4, 'MATH'],
        ]);
        expect(week.load.map((l: any) => [l.code, l.lessons, l.teacher])).toEqual([
          ['ENG', 1, null],
          ['MATH', 2, 'Brenda Ngwa'],
        ]);

        // The teacher's own week, across classes.
        const mine = (await teacher.get('/timetable/teacher').expect(200)).body.data;
        expect(mine.teacher).toMatchObject({ name: 'Brenda Ngwa' });
        expect(mine.slots.map((x: any) => [x.day, x.period, x.section.label])).toEqual([
          [1, 1, 'Form 1 A'],
          [3, 4, 'Form 1 A'],
        ]);

        // A period with lessons cannot become a break; an empty cell is cleared quietly.
        const noFirst = [{ ...bells[0], kind: 'break' }, ...bells.slice(1)];
        expect((await a.put('/timetable/periods', { periods: noFirst }).expect(409)).body.error).toMatchObject({ code: 'PERIOD_IN_USE', period: 1 });
        expect((await a.del(`/timetable/slots?sectionId=${s.f1a.id}&day=3&period=4`).expect(200)).body.data).toEqual({ cleared: true });
        expect((await a.del(`/timetable/slots?sectionId=${s.f1a.id}&day=3&period=4`).expect(200)).body.data).toEqual({ cleared: false });
        expect(fakeDb.audit.filter((x) => x.action.startsWith('timetable.')).map((x) => x.action)).toEqual([
          'timetable.periods.saved',
          'timetable.slot.set',
          'timetable.slot.set',
          'timetable.slot.set',
          'timetable.slot.set',
          'timetable.slot.set',
          'timetable.slot.cleared',
        ]);

        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/timetable/periods').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('leave: a teacher asks, it is reviewed then approved, and free teachers cover the missed lessons', async () => {
        fakeDb.modules.push({ code: 'leave', name: 'Leave', category: 'business', dependsOn: ['staff'] });
        fakeDb.activate(NORTHFIELD.id, ['leave']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') {
            role.permissions = [...role.permissions, 'leave.request.review', 'leave.request.approve', 'leave.cover.manage', 'leave.policy.manage'];
          }
        }
        const s = await school();
        const a = s.a;
        const teacher = api(await as('teacher@northfield.school'));
        const day = (weeksAhead: number, weekday: number) => {
          const d = new Date();
          d.setUTCHours(0, 0, 0, 0);
          d.setUTCDate(d.getUTCDate() + (((8 - d.getUTCDay()) % 7) || 7) + 7 * weeksAhead + weekday - 1);
          return d.toISOString().slice(0, 10);
        };
        const [mon, wed, fri] = [day(1, 1), day(1, 3), day(1, 5)];

        // Asking for leave needs a staff record, nothing more.
        const policy = (await teacher.get('/leave/policy').expect(200)).body.data;
        expect(policy.find((p: any) => p.type === 'annual')).toMatchObject({ days: 18, isDefault: true });
        const ask = (who: ReturnType<typeof api>, over: object = {}) =>
          who.post('/leave', { type: 'annual', startDate: mon, endDate: fri, reason: 'Family wedding in Bamenda', ...over });
        expect((await ask(a).expect(403)).body.error.code).toBe('NO_STAFF_RECORD');
        const leave = (await ask(teacher).expect(201)).body.data;
        expect(leave).toMatchObject({ status: 'pending', days: 5, staff: { name: 'Brenda Ngwa' }, typeName: 'Annual leave' });
        expect((await ask(teacher, { startDate: fri, endDate: fri }).expect(409)).body.error.code).toBe('LEAVE_OVERLAPS');
        expect((await ask(teacher, { startDate: fri, endDate: mon }).expect(400)).body.error.code).toBe('DATES_INVALID');
        expect((await teacher.get('/leave').expect(403)).body.error.code).toBe('PERMISSION_DENIED');

        // The school's own entitlement: 5 days are already asked for, 2 more would pass 6.
        expect((await teacher.put('/leave/policy', { lines: [{ type: 'annual', days: 6 }] }).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        await a.put('/leave/policy', { lines: [{ type: 'annual', days: 6 }] }).expect(200);
        const over = await ask(teacher, { startDate: day(2, 1), endDate: day(2, 2) }).expect(400);
        expect(over.body.error).toMatchObject({ code: 'BALANCE_EXCEEDED', days: 2, remaining: 1 });

        // Two steps: reviewed, then approved; nobody decides their own leave.
        const act = (who: ReturnType<typeof api>, action: string, note?: string) => who.post(`/leave/${leave.id}/action`, { action, ...(note ? { note } : {}) });
        expect((await act(teacher, 'recommend').expect(403)).body.error.code).toBe('OWN_REQUEST');
        expect((await act(a, 'approve').expect(409)).body.error.code).toBe('REVIEW_FIRST');
        expect((await act(a, 'recommend', 'Classes can be covered').expect(200)).body.data).toMatchObject({ status: 'recommended', review: { note: 'Classes can be covered' } });
        const approved = (await act(a, 'approve').expect(200)).body.data;
        expect(approved.status).toBe('approved');
        expect(approved.decision.by).toBeTruthy();
        const mine = (await teacher.get('/leave/mine').expect(200)).body.data;
        expect(mine.staff).toMatchObject({ name: 'Brenda Ngwa' });
        expect(mine.balances.find((b: any) => b.type === 'annual')).toMatchObject({ entitlement: 6, taken: 5, waiting: 0, remaining: 1 });
        expect(mine.requests.map((r: any) => r.status)).toEqual(['approved']);

        // Cover: Brenda teaches Monday period 1 and Wednesday period 2.
        const grace = (await a.post('/staff', { firstName: 'Grace', lastName: 'Fon', position: 'English teacher' }).expect(201)).body.data;
        const paul = (await a.post('/staff', { firstName: 'Paul', lastName: 'Tabi', position: 'Mathematics teacher' }).expect(201)).body.data;
        await a.put('/teaching/assignments', { sectionId: s.f1b.id, subjectId: s.eng.id, staffMemberId: grace.id }).expect(200);
        await a.put('/teaching/assignments', { sectionId: s.f1b.id, subjectId: s.math.id, staffMemberId: paul.id }).expect(200);
        const brendaId = mine.staff.id;
        const slot = (sectionId: string, d: number, period: number, subjectId: string, staffMemberId: string) =>
          fakeDb.timetableSlots.rows.push({ id: crypto.randomUUID(), tenantId: NORTHFIELD.id, academicYearId: s.year.id, sectionId, day: d, period, subjectId, staffMemberId, room: null });
        slot(s.f1a.id, 1, 1, s.math.id, brendaId);
        slot(s.f1a.id, 3, 2, s.math.id, brendaId);
        slot(s.f1b.id, 1, 1, s.eng.id, grace.id);

        const plan = (await a.get(`/leave/${leave.id}/cover`).expect(200)).body.data;
        expect(plan.lessons.map((l: any) => [l.date, l.period, l.section.label, l.subject.code])).toEqual([
          [mon, 1, 'Form 1 A', 'MATH'],
          [wed, 2, 'Form 1 A', 'MATH'],
        ]);
        expect(plan.lessons[0].candidates.map((c: any) => [c.name, c.sameSubject])).toEqual([['Paul Tabi', true]]);
        expect(plan.lessons[1].candidates.map((c: any) => c.name)).toEqual(['Paul Tabi', 'Grace Fon']);
        const cover = (sub: string | null, date = mon) =>
          a.put(`/leave/${leave.id}/cover`, { date, slotId: plan.lessons[date === mon ? 0 : 1].slotId, substituteStaffMemberId: sub });
        expect((await cover(grace.id).expect(409)).body.error.code).toBe('SUBSTITUTE_BUSY');
        expect((await teacher.put(`/leave/${leave.id}/cover`, { date: mon, slotId: plan.lessons[0].slotId, substituteStaffMemberId: paul.id }).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        const covered = (await cover(paul.id).expect(200)).body.data;
        expect(covered.lessons[0].substitute).toMatchObject({ name: 'Paul Tabi' });
        // Paul now teaches Monday period 1, so he is no longer offered for it twice.
        await cover(grace.id, wed).expect(200);
        expect(fakeDb.leaveCovers.rows).toHaveLength(2);
        await cover(null, wed).expect(200);
        expect(fakeDb.leaveCovers.rows).toHaveLength(1);

        // Revoked before it starts: the cover goes with it.
        expect((await act(teacher, 'cancel').expect(403)).body.error.code).toBe('NOT_ALLOWED');
        expect((await act(a, 'cancel', 'Exams moved to that week').expect(200)).body.data.status).toBe('cancelled');
        expect(fakeDb.leaveCovers.rows).toHaveLength(0);

        // A refusal needs a reason.
        const sick = (await ask(teacher, { type: 'sick', reason: 'Medical appointment' }).expect(201)).body.data;
        expect((await a.post(`/leave/${sick.id}/action`, { action: 'reject' }).expect(400)).body.error.code).toBe('NOTE_REQUIRED');
        await a.post(`/leave/${sick.id}/action`, { action: 'reject', note: 'Please bring a medical certificate' }).expect(200);
        const open = (await a.get('/leave?status=open').expect(200)).body.data;
        expect(open).toHaveLength(0);

        expect(fakeDb.audit.filter((x) => x.action.startsWith('leave.')).map((x) => x.action)).toEqual([
          'leave.requested',
          'leave.policy.saved',
          'leave.recommended',
          'leave.approved',
          'leave.cover.set',
          'leave.cover.set',
          'leave.cover.cleared',
          'leave.cancelled',
          'leave.requested',
          'leave.rejected',
        ]);
        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/leave/policy').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('calendar: terms and events, each shown to the people it concerns', async () => {
        fakeDb.modules.push({ code: 'calendar', name: 'Calendar', category: 'business', dependsOn: ['academic'] });
        fakeDb.activate(NORTHFIELD.id, ['calendar']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'calendar.event.manage'];
        }
        const ROLE_PARENT = 'a0000000-0000-4000-8000-000000000019';
        fakeDb.roles.push({ id: ROLE_PARENT, tenantId: NORTHFIELD.id, name: 'Parent', archetype: 'parent', permissions: ['student.portal.view'] });
        fakeDb.addUser({ tenantId: NORTHFIELD.id, email: 'mother@northfield.school', firstName: 'Grace', lastName: 'Abena', passwordHash }, [ROLE_PARENT]);
        const s = await school();
        const a = s.a;
        const teacher = api(await as('teacher@northfield.school'));
        const parent = api(await as('mother@northfield.school'));

        const event = (over: object = {}) => ({ title: 'End of term exams', category: 'exam', audience: 'everyone', startDate: '2026-12-07', endDate: '2026-12-11', ...over });
        expect((await teacher.post('/calendar/events', event()).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        expect((await a.post('/calendar/events', event({ startTime: '10:00' })).expect(400)).body.error.code).toBe('TIME_INVALID');
        const exams = (await a.post('/calendar/events', event()).expect(201)).body.data;
        expect(exams).toMatchObject({ source: 'event', categoryName: 'Exams', startDate: '2026-12-07', endDate: '2026-12-11', createdBy: 'M. Ndzana' });
        await a
          .post('/calendar/events', event({ title: 'Staff meeting', category: 'meeting', audience: 'staff', startDate: '2026-11-20', endDate: null, startTime: '09:00', endTime: '11:00' }))
          .expect(201);
        await a.post('/calendar/events', event({ title: 'Parent-teacher meeting', category: 'meeting', audience: 'parents', startDate: '2026-12-12', endDate: null, location: ' Main hall ' })).expect(201);

        const period = '/calendar?from=2026-11-01&to=2026-12-31';
        const staffView = (await teacher.get(period).expect(200)).body.data;
        expect(staffView.canManage).toBe(false);
        expect(staffView.items.map((i: any) => [i.startDate, i.title, i.source])).toEqual([
          ['2026-09-07', 'First Term (2026-2027)', 'term'],
          ['2026-11-20', 'Staff meeting', 'event'],
          ['2026-12-07', 'End of term exams', 'event'],
          ['2026-12-12', 'Parent-teacher meeting', 'event'],
        ]);
        // A parent does not see staff-only events.
        const parentView = (await parent.get(period).expect(200)).body.data;
        expect(parentView.items.map((i: any) => i.title)).toEqual(['First Term (2026-2027)', 'End of term exams', 'Parent-teacher meeting']);
        expect(parentView.items[2].location).toBe('Main hall');
        expect((await a.get('/calendar?from=2026-12-31&to=2026-12-01').expect(400)).body.error.code).toBe('RANGE_INVALID');

        const moved = (await a.put(`/calendar/events/${exams.id}`, event({ endDate: '2026-12-10' })).expect(200)).body.data;
        expect(moved.endDate).toBe('2026-12-10');
        await a.del(`/calendar/events/${exams.id}`).expect(200);
        expect((await a.del(`/calendar/events/${exams.id}`).expect(404)).body.error.code).toBe('EVENT_NOT_FOUND');
        expect(fakeDb.audit.filter((x) => x.action.startsWith('calendar.')).map((x) => x.action)).toEqual([
          'calendar.event.created',
          'calendar.event.created',
          'calendar.event.created',
          'calendar.event.updated',
          'calendar.event.removed',
        ]);
        expect(fakeDb.audit.find((x) => x.action === 'calendar.event.updated')!.detail).toMatchObject({ changed: ['endDate'], before: { endDate: '2026-12-11' } });

        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/calendar').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('staff attendance: staff check in and out, the office keeps the register, lateness follows the school day', async () => {
        fakeDb.modules.push({ code: 'staffattendance', name: 'Staff attendance', category: 'business', dependsOn: ['staff'] });
        fakeDb.activate(NORTHFIELD.id, ['staffattendance']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') {
            role.permissions = [...role.permissions, 'staffattendance.record.manage', 'staffattendance.report.view', 'staffattendance.policy.manage'];
          }
        }
        const s = await school();
        const a = s.a;
        const teacher = api(await as('teacher@northfield.school'));
        const grace = (await a.post('/staff', { firstName: 'Grace', lastName: 'Fon', position: 'English teacher' }).expect(201)).body.data;
        const brendaId = fakeDb.staffMembers.rows.find((m) => m.firstName === 'Brenda')!.id;

        expect((await teacher.get('/staff-attendance/policy').expect(200)).body.data).toMatchObject({ startTime: '07:30', graceMinutes: 10, isDefault: true });
        const day = { startTime: '22:00', graceMinutes: 120, endTime: '23:59', timeZone: 'Africa/Douala' };
        expect((await teacher.put('/staff-attendance/policy', day).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        expect((await a.put('/staff-attendance/policy', { ...day, endTime: '21:00' }).expect(400)).body.error.code).toBe('POLICY_INVALID');
        // A day that starts late at night: whenever the test runs, the check-in is on time.
        await a.put('/staff-attendance/policy', day).expect(200);

        // Self check-in and check-out, on the school's clock.
        expect((await teacher.post('/staff-attendance/check-out').expect(409)).body.error.code).toBe('NOT_CHECKED_IN');
        const checkedIn = (await teacher.post('/staff-attendance/check-in').expect(200)).body.data;
        expect(checkedIn).toMatchObject({ status: 'present', source: 'self', recordedBy: 'Brenda Ngwa' });
        expect(checkedIn.checkIn).toMatch(/^\d\d:\d\d$/);
        expect((await teacher.post('/staff-attendance/check-in').expect(409)).body.error.code).toBe('ALREADY_CHECKED_IN');
        expect((await teacher.post('/staff-attendance/check-out').expect(200)).body.data.checkOut).toMatch(/^\d\d:\d\d$/);
        expect((await teacher.post('/staff-attendance/check-out').expect(409)).body.error.code).toBe('ALREADY_CHECKED_OUT');
        expect((await a.post('/staff-attendance/check-in').expect(403)).body.error.code).toBe('NO_STAFF_RECORD');
        const me = (await teacher.get('/staff-attendance/me').expect(200)).body.data;
        expect(me.staff).toMatchObject({ name: 'Brenda Ngwa' });
        expect(me.today.record).toMatchObject({ status: 'present' });
        expect(me.summary).toMatchObject({ recorded: 1, present: 1, punctuality: 100 });

        // The office register: lateness follows the check-in, whatever status was ticked.
        await a.put('/staff-attendance/policy', { ...day, startTime: '07:30', graceMinutes: 10, endTime: '15:30' }).expect(200);
        expect((await teacher.get('/staff-attendance/day').expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        const register = (lines: object[], date = '2026-11-30') => a.put('/staff-attendance/day', { date, lines });
        const lines = [
          { staffMemberId: brendaId, status: 'present', checkIn: '07:55', checkOut: '15:30' },
          { staffMemberId: grace.id, status: 'absent', note: 'No notice given' },
        ];
        const saved = (await register(lines).expect(200)).body.data;
        expect(saved).toMatchObject({ changed: 2, totals: { recorded: 2, late: 1, absent: 1 } });
        expect(saved.lines.find((l: any) => l.staff.id === brendaId).record).toMatchObject({ status: 'late', statusName: 'Late', source: 'office', recordedBy: 'M. Ndzana' });
        expect((await register(lines).expect(200)).body.data.changed).toBe(0);
        const bad = await register([{ staffMemberId: grace.id, status: 'absent', checkIn: '07:00' }]).expect(400);
        expect(bad.body.error).toMatchObject({ code: 'TIME_INVALID', line: 1 });
        expect((await register(lines, '2099-01-05').expect(400)).body.error.code).toBe('DATE_IN_FUTURE');
        const viewed = (await a.get('/staff-attendance/day?date=2026-11-30').expect(200)).body.data;
        expect(viewed.lines.map((l: any) => [l.staff.name, l.record?.status ?? null])).toEqual([
          ['Grace Fon', 'absent'],
          ['Brenda Ngwa', 'late'],
        ]);

        const report = (await a.get('/staff-attendance/report?from=2026-11-30&to=2026-11-30').expect(200)).body.data;
        expect(report.lines.find((l: any) => l.staff.id === brendaId)).toMatchObject({ late: 1, punctuality: 0, averageCheckIn: '07:55', averageMinutes: 455 });
        expect(report.lines.find((l: any) => l.staff.id === grace.id)).toMatchObject({ absent: 1, attendance: 0 });
        expect((await teacher.get('/staff-attendance/report?from=2026-11-30&to=2026-11-30').expect(403)).body.error.code).toBe('PERMISSION_DENIED');

        expect(fakeDb.audit.filter((x) => x.action.startsWith('staffattendance.')).map((x) => x.action)).toEqual([
          'staffattendance.policy.saved',
          'staffattendance.checked_in',
          'staffattendance.checked_out',
          'staffattendance.policy.saved',
          'staffattendance.register.saved',
        ]);
        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/staff-attendance/policy').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('syllabus: a shared plan per class, coverage by the class teacher, progress against the dates', async () => {
        fakeDb.modules.push({ code: 'syllabus', name: 'Syllabus', category: 'business', dependsOn: ['academic'] });
        fakeDb.activate(NORTHFIELD.id, ['syllabus']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'syllabus.plan.manage', 'syllabus.coverage.manage'];
        }
        const s = await school();
        const a = s.a;
        const teacher = api(await as('teacher@northfield.school'));
        const classId = fakeDb.sections.rows.find((r) => r.id === s.f1a.id)!.classId as string;
        const topic = (title: string, plannedDate: string | null) => ({ classId, subjectId: s.math.id, termId: s.term.id, title, plannedDate });

        // The plan: only whoever plans the curriculum writes it, inside the term.
        expect((await teacher.post('/syllabus/topics', topic('Sets', '2026-09-14')).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        expect((await a.post('/syllabus/topics', topic('Sets', '2027-01-11')).expect(400)).body.error.code).toBe('DATE_OUTSIDE_PERIOD');
        const sets = (await a.post('/syllabus/topics', topic('  Sets   and Venn diagrams ', '2026-09-14')).expect(201)).body.data;
        expect(sets).toMatchObject({ position: 1, title: 'Sets and Venn diagrams', plannedDate: '2026-09-14', term: { name: 'First Term' } });
        const algebra = (await a.post('/syllabus/topics', topic('Linear equations', '2026-10-05')).expect(201)).body.data;
        const geometry = (await a.post('/syllabus/topics', topic('Angles and triangles', '2026-11-30')).expect(201)).body.data;
        const reordered = (await a.put('/syllabus/plan/order', { classId, subjectId: s.math.id, topicIds: [sets.id, geometry.id, algebra.id] }).expect(200)).body.data;
        expect(reordered.topics.map((t: any) => [t.position, t.title])).toEqual([
          [1, 'Sets and Venn diagrams'],
          [2, 'Angles and triangles'],
          [3, 'Linear equations'],
        ]);
        expect((await a.put('/syllabus/plan/order', { classId, subjectId: s.math.id, topicIds: [sets.id] }).expect(400)).body.error.code).toBe('ORDER_INVALID');
        await a.put(`/syllabus/topics/${geometry.id}`, { title: 'Angles and triangles', termId: s.term.id, plannedDate: '2026-11-23' }).expect(200);

        // Coverage: the teacher of MATH in Form 1 A, not in Form 1 B (nobody teaches it there).
        const cover = (who: ReturnType<typeof api>, topicId: string, sectionId: string, coveredOn: string) =>
          who.put('/syllabus/coverage', { topicId, sectionId, coveredOn });
        expect((await cover(teacher, sets.id, s.f1b.id, '2026-09-15').expect(403)).body.error.code).toBe('NOT_YOUR_CLASS');
        expect((await cover(teacher, sets.id, s.f1a.id, '2099-01-01').expect(400)).body.error.code).toBe('DATE_IN_FUTURE');
        await cover(teacher, sets.id, s.f1a.id, '2026-09-15').expect(200);
        const view = (await cover(teacher, algebra.id, s.f1a.id, '2026-10-20').expect(200)).body.data;
        expect(view).toMatchObject({ canRecord: true, teacher: { name: 'Brenda Ngwa' }, section: { label: 'Form 1 A' } });
        expect(view.topics.map((t: any) => [t.title, t.coveredOn, t.recordedBy])).toEqual([
          ['Sets and Venn diagrams', '2026-09-15', 'R. Fon'],
          ['Angles and triangles', null, null],
          ['Linear equations', '2026-10-20', 'R. Fon'],
        ]);
        // all three topics are due by now: two covered, one overdue, one covered more than a week late
        expect(view.progress).toMatchObject({ topics: 3, covered: 2, due: 3, overdue: 1, coveredLate: 1, pace: 'behind' });
        await a.put('/syllabus/coverage', { topicId: sets.id, sectionId: s.f1b.id, coveredOn: '2026-09-16' }).expect(200);
        expect((await a.del(`/syllabus/topics/${sets.id}`).expect(409)).body.error).toMatchObject({ code: 'TOPIC_COVERED', sections: 2 });

        const report = (await teacher.get(`/syllabus/report?termId=${s.term.id}`).expect(200)).body.data;
        expect(report.lines.map((l: any) => [l.section.label, l.subject.code, l.teacher, l.progress.covered, l.progress.pace])).toEqual([
          ['Form 1 A', 'MATH', 'Brenda Ngwa', 2, 'behind'],
          ['Form 1 B', 'MATH', null, 1, 'behind'],
        ]);
        const csv = await teacher.get(`/syllabus/report.csv?termId=${s.term.id}`).expect(200);
        expect(csv.headers['content-type']).toContain('text/csv');
        expect(csv.headers['content-disposition']).toContain('syllabus-progress-2026-2027-First-Term');
        expect(csv.text).toContain('Form 1 A,MATH Mathematics,Brenda Ngwa,3,2,3,1,1,66.7,100,Behind');
        const mine = (await teacher.get('/syllabus/mine').expect(200)).body.data;
        expect(mine.lines.map((l: any) => [l.section.label, l.subject.code])).toEqual([['Form 1 A', 'MATH']]);

        await teacher.del(`/syllabus/coverage?topicId=${algebra.id}&sectionId=${s.f1a.id}`).expect(200);
        expect(fakeDb.audit.filter((x) => x.action.startsWith('syllabus.')).map((x) => x.action)).toEqual([
          'syllabus.topic.added',
          'syllabus.topic.added',
          'syllabus.topic.added',
          'syllabus.plan.reordered',
          'syllabus.topic.updated',
          'syllabus.topic.covered',
          'syllabus.topic.covered',
          'syllabus.topic.covered',
          'syllabus.topic.uncovered',
        ]);
        // The student portal's tracker (FR-CM-05): only the student's own class.
        fakeDb.roles.push({ id: 'a0000000-0000-4000-8000-000000000099', tenantId: NORTHFIELD.id, name: 'Student', archetype: 'student', permissions: ['student.self.view'] });
        const made = (await a.post('/students/logins', { sectionId: s.f1a.id }).expect(201)).body.data.created;
        const first = await signIn(made[0].email, 'northfield', made[0].temporaryPassword);
        const h = { 'X-Tenant': 'northfield', Authorization: `Bearer ${first.token}` };
        await http().post('/api/auth/change-password').set(h).send({ currentPassword: made[0].temporaryPassword, newPassword: 'Studies2026x' }).expect(200);
        const pupil = api({ 'X-Tenant': 'northfield', Authorization: `Bearer ${(await signIn(made[0].email, 'northfield', 'Studies2026x')).token}` });
        const tracker = (await pupil.get('/syllabus/my-class').expect(200)).body.data;
        expect(tracker.section).toEqual({ id: s.f1a.id, label: 'Form 1 A' });
        expect(tracker.subjects.map((x: any) => x.subject.code)).toEqual(['MATH']);
        const maths = tracker.subjects[0];
        expect(maths.topics).toHaveLength(3);
        expect(maths.topics.filter((t: any) => t.coveredOn).length).toBe(maths.progress.covered);
        expect(maths.topics.find((t: any) => t.title === algebra.title).coveredOn).toBeNull();
        await teacher.get('/syllabus/my-class').expect(403);

        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/syllabus/mine').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('budget: department budgets, expenses against them, alerts and approved overdrafts', async () => {
        fakeDb.modules.push({ code: 'budget', name: 'Budget', category: 'business', dependsOn: ['academic'] });
        fakeDb.activate(NORTHFIELD.id, ['budget']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') {
            role.permissions = [...role.permissions, 'budget.plan.manage', 'budget.expense.record', 'budget.overdraft.approve', 'budget.report.view'];
          }
        }
        const ROLE_BURSAR = 'a0000000-0000-4000-8000-000000000029';
        fakeDb.roles.push({ id: ROLE_BURSAR, tenantId: NORTHFIELD.id, name: 'Bursar', archetype: null, permissions: ['budget.expense.record', 'budget.report.view'] });
        fakeDb.addUser({ tenantId: NORTHFIELD.id, email: 'cashier@northfield.school', firstName: 'Peter', lastName: 'Achu', passwordHash }, [ROLE_BURSAR]);
        const s = await school();
        const a = s.a;
        const bursar = api(await as('cashier@northfield.school'));

        // The budget of the year, per department and category.
        expect((await bursar.put('/budget/lines', { department: 'Science', category: 'supplies', amount: 100_000 }).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        await a.put('/budget/lines', { department: 'Science', category: 'parties', amount: 100_000 }).expect(400);
        const science = (await a.put('/budget/lines', { department: ' Science ', category: 'supplies', amount: 100_000 }).expect(200)).body.data;
        expect(science).toMatchObject({ department: 'Science', categoryName: 'Supplies', budget: 100_000, spent: 0, level: 'ok' });
        const admin = (await a.put('/budget/lines', { department: 'Administration', category: 'utilities', amount: 300_000 }).expect(200)).body.data;

        // Expenses: numbered, checked, and refused when they would overdraw the line.
        const pay = (who: ReturnType<typeof api>, amount: number, over: object = {}) =>
          who.post('/budget/expenses', { budgetLineId: science.id, amount, paidOn: '2026-11-30', payee: 'Lab Supplies Ltd', description: 'Test tubes and reagents', ...over });
        const first = (await pay(bursar, 70_000, { reference: 'INV-1182' }).expect(201)).body.data;
        expect(first).toMatchObject({ number: 'EX-2026-00001', recordedBy: 'Peter Achu', standing: { spent: 70_000, percent: 70, level: 'ok' } });
        expect((await pay(bursar, 15_000).expect(201)).body.data).toMatchObject({ number: 'EX-2026-00002', standing: { percent: 85, level: 'warning' } });
        expect((await pay(bursar, 5_000, { paidOn: '2099-01-02' }).expect(400)).body.error.code).toBe('DATE_IN_FUTURE');
        const over = await pay(bursar, 20_000).expect(409);
        expect(over.body.error).toMatchObject({ code: 'OVERDRAFT', remaining: 15_000, amount: 20_000 });
        expect((await pay(bursar, 20_000, { allowOverdraft: true, overdraftReason: 'Exams next week' }).expect(403)).body.error.code).toBe('OVERDRAFT_NOT_ALLOWED');
        expect((await pay(a, 20_000, { allowOverdraft: true }).expect(400)).body.error.code).toBe('OVERDRAFT_REASON_REQUIRED');
        const third = (await pay(a, 20_000, { allowOverdraft: true, overdraftReason: 'Practical exams next week' }).expect(201)).body.data;
        expect(third).toMatchObject({ overdraft: true, standing: { spent: 105_000, remaining: -5_000, percent: 105, level: 'overdrawn' } });

        const overview = (await bursar.get('/budget').expect(200)).body.data;
        expect(overview.alerts.map((l: any) => [l.department, l.level])).toEqual([['Science', 'overdrawn']]);
        expect(overview.departments.map((d: any) => [d.department, d.budget, d.spent])).toEqual([
          ['Administration', 300_000, 0],
          ['Science', 100_000, 105_000],
        ]);
        expect(overview.totals).toMatchObject({ budget: 400_000, spent: 105_000 });

        // A mistake is voided, never deleted; the line comes back under budget.
        expect((await bursar.post(`/budget/expenses/${third.id}/void`, { reason: 'Paid twice' }).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        await a.post(`/budget/expenses/${third.id}/void`, { reason: 'Recorded twice by mistake' }).expect(200);
        expect((await a.post(`/budget/expenses/${third.id}/void`, { reason: 'Recorded twice by mistake' }).expect(409)).body.error.code).toBe('ALREADY_VOIDED');
        const list = (await bursar.get(`/budget/expenses?budgetLineId=${science.id}`).expect(200)).body.data;
        expect(list).toMatchObject({ count: 2, total: 85_000 });
        expect(list.expenses).toHaveLength(3);
        expect(list.expenses.find((e: any) => e.id === third.id).voided).toMatchObject({ reason: 'Recorded twice by mistake' });

        // Raising the budget of an existing line; a line with expenses stays.
        const raised = (await a.put('/budget/lines', { department: 'science', category: 'supplies', amount: 150_000 }).expect(200)).body.data;
        expect(raised).toMatchObject({ id: science.id, budget: 150_000, spent: 85_000, level: 'ok' });
        expect((await a.del(`/budget/lines/${science.id}`).expect(409)).body.error.code).toBe('LINE_HAS_EXPENSES');
        await a.del(`/budget/lines/${admin.id}`).expect(200);

        expect(fakeDb.audit.filter((x) => x.action.startsWith('budget.')).map((x) => x.action)).toEqual([
          'budget.line.created',
          'budget.line.created',
          'budget.expense.recorded',
          'budget.expense.recorded',
          'budget.expense.recorded',
          'budget.overdraft.approved',
          'budget.expense.voided',
          'budget.line.changed',
          'budget.line.removed',
        ]);
        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/budget').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('inventory: items and stock, sales at the counter, reorder alerts, voided sales bring the stock back', async () => {
        fakeDb.modules.push({ code: 'inventory', name: 'Inventory', category: 'business', dependsOn: [] });
        fakeDb.activate(NORTHFIELD.id, ['inventory']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') {
            role.permissions = [...role.permissions, 'inventory.item.manage', 'inventory.sale.record', 'inventory.sale.void', 'inventory.report.view'];
          }
        }
        const ROLE_SHOP = 'a0000000-0000-4000-8000-000000000039';
        fakeDb.roles.push({ id: ROLE_SHOP, tenantId: NORTHFIELD.id, name: 'Shop', archetype: null, permissions: ['inventory.sale.record', 'inventory.report.view'] });
        fakeDb.addUser({ tenantId: NORTHFIELD.id, email: 'shop@northfield.school', firstName: 'Clara', lastName: 'Bih', passwordHash }, [ROLE_SHOP]);
        const s = await school();
        const a = s.a;
        const shop = api(await as('shop@northfield.school'));

        // Items: a code, a price, a reorder level, an opening stock.
        const item = (over: object) => ({ sku: 'UNI-SHIRT-M', name: 'School shirt (M)', category: 'uniform', unitPrice: 4_500, reorderLevel: 5, ...over });
        expect((await shop.post('/inventory/items', item({ openingStock: 8 })).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        const shirt = (await a.post('/inventory/items', item({ sku: ' uni-shirt-m ', openingStock: 8 })).expect(201)).body.data;
        expect(shirt).toMatchObject({ sku: 'UNI-SHIRT-M', stock: 8, value: 36_000, reorder: false, categoryName: 'Uniforms' });
        expect((await a.post('/inventory/items', item({ name: 'Another shirt' })).expect(409)).body.error.code).toBe('SKU_TAKEN');
        const book = (await a.post('/inventory/items', item({ sku: 'BK-MATHS-F1', name: 'Mathematics Form 1', category: 'textbook', unitPrice: 6_000, reorderLevel: 3, openingStock: 4 })).expect(201)).body.data;

        // A sale: priced at the day's prices, numbered, refused beyond the stock.
        const sell = (lines: object[], over: object = {}) => shop.post('/inventory/sales', { lines, method: 'cash', ...over });
        const out = await sell([{ itemId: book.id, quantity: 5 }]).expect(409);
        expect(out.body.error).toMatchObject({ code: 'OUT_OF_STOCK', stock: 4, asked: 5 });
        const sale = (await sell([{ itemId: shirt.id, quantity: 2 }, { itemId: book.id, quantity: 1 }, { itemId: shirt.id, quantity: 1 }], { studentId: s.ada.id, method: 'mobile_money' }).expect(201)).body.data;
        expect(sale).toMatchObject({ number: expect.stringMatching(/^SL-\d{4}-00001$/), total: 19_500, items: 4, method: 'mobile_money', recordedBy: 'Clara Bih' });
        expect(sale.buyer).toContain(s.ada.firstName);
        expect(sale.lines.map((l: any) => [l.name, l.quantity, l.amount])).toEqual([
          ['School shirt (M)', 3, 13_500],
          ['Mathematics Form 1', 1, 6_000],
        ]);

        // Stock and the reorder list follow; a delivery and a count are recorded with who did them.
        const stock = (await shop.get('/inventory/items').expect(200)).body.data;
        expect(stock.items.map((i: any) => [i.sku, i.stock, i.reorder])).toEqual([
          ['BK-MATHS-F1', 3, true],
          ['UNI-SHIRT-M', 5, true],
        ]);
        expect(stock.reorder).toHaveLength(2);
        await a.post(`/inventory/items/${shirt.id}/restock`, { quantity: 20, note: 'Delivery from the tailor' }).expect(200);
        expect((await a.post(`/inventory/items/${shirt.id}/adjust`, { quantity: -2 }).expect(400)).body.error.code).toBe('NOTE_REQUIRED');
        expect((await a.post(`/inventory/items/${book.id}/adjust`, { quantity: -9, note: 'Count' }).expect(400)).body.error.code).toBe('STOCK_NEGATIVE');
        expect((await a.post(`/inventory/items/${shirt.id}/adjust`, { quantity: -2, note: 'Two damaged by rain' }).expect(200)).body.data).toMatchObject({ stock: 23, reorder: false });
        const history = (await shop.get(`/inventory/items/${shirt.id}/movements`).expect(200)).body.data;
        expect(history.movements.map((m: any) => [m.kind, m.quantity, m.stockAfter])).toEqual(
          expect.arrayContaining([
            ['restock', 8, 8],
            ['sale', -3, 5],
            ['restock', 20, 25],
            ['adjustment', -2, 23],
          ]),
        );

        // Voiding brings the items back; the sale stays, marked.
        expect((await shop.post(`/inventory/sales/${sale.id}/void`, { reason: 'Wrong size' }).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        const voided = (await a.post(`/inventory/sales/${sale.id}/void`, { reason: 'Wrong size, exchanged' }).expect(200)).body.data;
        expect(voided.voided).toMatchObject({ reason: 'Wrong size, exchanged' });
        expect((await a.post(`/inventory/sales/${sale.id}/void`, { reason: 'Wrong size, exchanged' }).expect(409)).body.error.code).toBe('ALREADY_VOIDED');
        const after = (await shop.get('/inventory/items').expect(200)).body.data;
        expect(after.items.map((i: any) => [i.sku, i.stock])).toEqual([
          ['BK-MATHS-F1', 4],
          ['UNI-SHIRT-M', 26],
        ]);
        const second = (await sell([{ itemId: book.id, quantity: 2 }]).expect(201)).body.data;
        expect(second.number).toMatch(/-00002$/);
        const report = (await shop.get('/inventory/sales').expect(200)).body.data;
        expect(report.totals).toMatchObject({ sales: 1, revenue: 12_000, byCategory: [{ category: 'textbook', amount: 12_000 }] });
        expect(report.sales).toHaveLength(2);

        expect(fakeDb.audit.filter((x) => x.action.startsWith('inventory.')).map((x) => x.action)).toEqual([
          'inventory.item.created',
          'inventory.item.created',
          'inventory.sale.recorded',
          'inventory.stock.restocked',
          'inventory.stock.adjusted',
          'inventory.sale.voided',
          'inventory.sale.recorded',
        ]);
        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/inventory/items').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('financial reports: the cashier day, fee aging and revenue against expenditure', async () => {
        fakeDb.modules.push({ code: 'finance', name: 'Finance', category: 'business', dependsOn: ['student'] });
        fakeDb.modules.push({ code: 'analytics', name: 'Financial reports', category: 'business', dependsOn: ['finance'] });
        fakeDb.activate(NORTHFIELD.id, ['finance', 'analytics']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') {
            role.permissions = [...role.permissions, 'finance.fees.manage', 'finance.payment.record', 'finance.report.view', 'analytics.finance.view'];
          }
        }
        const s = await school();
        const a = s.a;
        const teacher = api(await as('teacher@northfield.school'));
        const form1 = fakeDb.classes.rows.find((c) => c.name === 'Form 1')!.id;
        const today = new Date().toISOString().slice(0, 10);
        await a.post('/finance/fees', { classId: form1, name: 'Tuition', amount: 50_000, dueDate: '2026-09-07' }).expect(201);
        await a.post('/finance/fees', { name: 'PTA levy', amount: 10_000 }).expect(201);
        await a.post('/finance/payments', { studentId: s.ada.id, amount: 30_000, method: 'cash' }).expect(201);
        // a shop sale and an expense of the same day, as their modules would record them
        fakeDb.sales.rows.push({ id: crypto.randomUUID(), tenantId: NORTHFIELD.id, number: 'SL-2026-00001', soldOn: new Date(`${today}T00:00:00Z`), total: 4_500, method: 'mobile_money', buyer: null, recordedByName: 'Clara Bih', voidedAt: null, createdAt: new Date() });
        fakeDb.expenses.rows.push({ id: crypto.randomUUID(), tenantId: NORTHFIELD.id, amount: 12_000, paidOn: new Date(`${today}T00:00:00Z`), voidedAt: null });

        expect((await teacher.get('/analytics/cashier').expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        const day = (await a.get('/analytics/cashier').expect(200)).body.data;
        expect(day).toMatchObject({ from: today, to: today, total: 34_500 });
        expect(day.cashiers.map((c: any) => [c.cashier, c.fees, c.shop])).toEqual([
          ['M. Ndzana', 30_000, 0],
          ['Clara Bih', 0, 4_500],
        ]);
        expect(day.byMethod.map((m: any) => [m.method, m.amount])).toEqual(expect.arrayContaining([['cash', 30_000], ['mobile_money', 4_500]]));

        // Aging: the payment settles the oldest fee first; the levy has no due date, so it is not late.
        const aging = (await a.get('/analytics/aging').expect(200)).body.data;
        const ada = aging.students.find((l: any) => l.student.id === s.ada.id);
        expect(ada).toMatchObject({ total: 30_000, late: 20_000, aging: { current: 10_000 } });
        expect(aging.buckets.reduce((sum: number, b: any) => sum + b.amount, 0)).toBe(aging.totals.owed);
        expect(aging.buckets.find((b: any) => b.key === 'current').amount).toBe(10_000 * aging.students.length);
        const csv = await a.get('/analytics/aging.csv').expect(200);
        expect(csv.headers['content-type']).toContain('text/csv');
        expect(csv.text).toContain('Not yet due');
        expect(csv.text).toContain(ada.student.matricule);

        // Revenue against expenditure.
        const sheet = (await a.get(`/analytics/balance-sheet?from=${today}&to=${today}&period=day`).expect(200)).body.data;
        expect(sheet.rows).toEqual([{ start: today, fees: 30_000, shop: 4_500, income: 34_500, expenses: 12_000, net: 22_500, cumulative: 22_500 }]);
        expect((await a.get('/analytics/balance-sheet?from=2026-01-01&to=2026-12-31&period=day').expect(400)).body.error.code).toBe('RANGE_TOO_LONG');
        expect((await a.get('/analytics/balance-sheet.csv?period=month').expect(200)).text).toContain('Fees received');

        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/analytics/cashier').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('payroll: salary scales, allowances and deductions, a monthly payroll approved then locked, payslips for staff', async () => {
        fakeDb.modules.push({ code: 'payroll', name: 'Payroll', category: 'business', dependsOn: ['staff'] });
        fakeDb.activate(NORTHFIELD.id, ['payroll']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') {
            role.permissions = [...role.permissions, 'payroll.setup.manage', 'payroll.run.manage', 'payroll.run.approve', 'payroll.report.view'];
          }
        }
        const ROLE_PAY = 'a0000000-0000-4000-8000-000000000049';
        fakeDb.roles.push({ id: ROLE_PAY, tenantId: NORTHFIELD.id, name: 'Payroll clerk', archetype: null, permissions: ['payroll.run.manage', 'payroll.report.view'] });
        fakeDb.addUser({ tenantId: NORTHFIELD.id, email: 'pay@northfield.school', firstName: 'Paul', lastName: 'Mbu', passwordHash }, [ROLE_PAY]);
        const s = await school();
        const a = s.a;
        const clerk = api(await as('pay@northfield.school'));
        const teacher = api(await as('teacher@northfield.school'));
        const brenda = fakeDb.staffMembers.rows.find((m) => m.lastName === 'Ngwa')!;
        const bursar = (await a.post('/staff', { firstName: 'Peter', lastName: 'Achu', position: 'Bursar' }).expect(201)).body.data;
        const cook = (await a.post('/staff', { firstName: 'Grace', lastName: 'Mbah', position: 'Cook' }).expect(201)).body.data;

        // Scales and each staff member's pay.
        expect((await clerk.put('/payroll/scales', { code: 'T2', name: 'Teacher, grade 2', basicSalary: 200_000 }).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        expect((await a.put('/payroll/scales', { code: 'T 2', name: 'Teacher', basicSalary: 200_000 }).expect(400)).body.error.code).toBe('SCALE_CODE_INVALID');
        const t2 = (await a.put('/payroll/scales', { code: 't2', name: 'Teacher, grade 2', basicSalary: 200_000 }).expect(200)).body.data;
        const a1 = (await a.put('/payroll/scales', { code: 'A1', name: 'Administration 1', basicSalary: 150_000 }).expect(200)).body.data;
        expect(t2).toMatchObject({ code: 'T2', basicSalary: 200_000 });
        const housing = [
          { name: 'Housing', amount: 30_000 },
          { name: 'Transport', amount: 20_000 },
        ];
        const set = await a.put(`/payroll/staff/${brenda.id}`, { salaryScaleId: t2.id, allowances: housing }).expect(200);
        expect(set.body.data.pay).toMatchObject({ scaleCode: 'T2', allowancesTotal: 50_000 });
        await a.put(`/payroll/staff/${bursar.id}`, { salaryScaleId: a1.id, allowances: [] }).expect(200);
        await a.put(`/payroll/staff/${cook.id}`, { salaryScaleId: a1.id, allowances: [{ name: 'Meals', amount: 0 }] }).expect(400);
        expect((await a.del(`/payroll/scales/${t2.id}`).expect(409)).body.error.code).toBe('SCALE_IN_USE');

        // The school's deductions, in order; a payroll needs them.
        expect((await a.post('/payroll/runs', { month: '2026-11' }).expect(409)).body.error.code).toBe('DEDUCTIONS_NOT_SET');
        const setup = (await a.get('/payroll/setup').expect(200)).body.data;
        expect(setup.configured).toBe(false);
        expect(setup.staff.find((l: any) => l.staffMember.id === cook.id).pay).toBeNull();
        const example = setup.example;
        expect((await a.put('/payroll/settings', { deductions: [example[3]], absencesUnpaid: true }).expect(400)).body.error.code).toBe('DEDUCTION_INVALID');
        await a.put('/payroll/settings', { deductions: example, absencesUnpaid: true }).expect(200);

        // Unpaid leave and an unexcused absence come off the basic salary.
        fakeDb.leaveRequests.rows.push({
          id: '77777777-7777-4777-8777-777777777777',
          tenantId: NORTHFIELD.id,
          staffMemberId: brenda.id,
          type: 'unpaid',
          startDate: new Date('2026-11-05T00:00:00Z'),
          endDate: new Date('2026-11-06T00:00:00Z'),
          days: 2,
          reason: 'Personal matters',
          status: 'approved',
        });
        fakeDb.staffAttendanceRecords.rows.push({ id: '77777777-7777-4777-8777-777777777778', tenantId: NORTHFIELD.id, staffMemberId: brenda.id, date: new Date('2026-11-16T00:00:00Z'), status: 'absent' });

        // A draft: one payslip per staff member with pay; the others are listed.
        const draft = (await clerk.post('/payroll/runs', { month: '2026-11' }).expect(201)).body.data;
        expect(draft.run).toMatchObject({ month: '2026-11', status: 'draft', workingDays: 21, staff: 2 });
        expect(draft.missing.map((m: any) => m.name)).toEqual(['Grace Mbah']);
        const slip = draft.payslips.find((p: any) => p.staffMember.id === brenda.id);
        // 250 000 less 3 of 21 days of 200 000 (28 571) = 221 429
        expect(slip).toMatchObject({ basic: 200_000, allowancesTotal: 50_000, unpaidDays: 3, absenceDeduction: 28_571, gross: 221_429 });
        expect(slip.deductions.map((d: any) => d.code)).toEqual(['PENSION', 'HOUSING', 'INCOME_TAX', 'COUNCIL_TAX']);
        expect(slip.net).toBe(slip.gross - slip.totalDeductions);
        expect((await clerk.post('/payroll/runs', { month: '2026-11' }).expect(409)).body.error.code).toBe('RUN_EXISTS');
        await a.post('/payroll/runs', { month: '2026-13' }).expect(400);

        // Staff do not see a draft; the clerk cannot approve.
        expect((await teacher.get(`/payroll/payslips/${slip.id}`).expect(404)).body.error.code).toBe('PAYSLIP_NOT_FOUND');
        expect((await teacher.get('/payroll/my-payslips').expect(200)).body.data.payslips).toEqual([]);
        expect((await clerk.post(`/payroll/runs/${draft.run.id}/approve`).expect(403)).body.error.code).toBe('PERMISSION_DENIED');

        // Recomputed with the cook's pay, then approved and locked.
        await a.put(`/payroll/staff/${cook.id}`, { salaryScaleId: a1.id, allowances: [{ name: 'Meals', amount: 5_000 }] }).expect(200);
        const again = (await clerk.post(`/payroll/runs/${draft.run.id}/recompute`).expect(200)).body.data;
        expect(again.run.staff).toBe(3);
        expect(again.missing).toEqual([]);
        const approved = (await a.post(`/payroll/runs/${draft.run.id}/approve`).expect(200)).body.data;
        expect(approved.run).toMatchObject({ status: 'approved', approved: { by: 'M. Ndzana' } });
        expect(approved.run.net).toBe(approved.payslips.reduce((sum: number, p: any) => sum + p.net, 0));
        expect((await clerk.post(`/payroll/runs/${draft.run.id}/recompute`).expect(409)).body.error.code).toBe('RUN_LOCKED');
        expect((await clerk.del(`/payroll/runs/${draft.run.id}`).expect(409)).body.error.code).toBe('RUN_LOCKED');

        // The teacher sees her own payslip, not a colleague's.
        const mine = (await teacher.get('/payroll/my-payslips').expect(200)).body.data;
        expect(mine.payslips.map((p: any) => [p.month, p.net])).toEqual([['2026-11', slip.net]]);
        expect((await teacher.get(`/payroll/payslips/${mine.payslips[0].id}`).expect(200)).body.data).toMatchObject({ school: 'School northfield', unpaidDays: 3 });
        const other = approved.payslips.find((p: any) => p.staffMember.id === bursar.id);
        await teacher.get(`/payroll/payslips/${other.id}`).expect(404);
        await teacher.get('/payroll/runs').expect(403);

        // The register as CSV.
        const csv = await clerk.get(`/payroll/runs/${draft.run.id}/register.csv`).expect(200);
        expect(csv.headers['content-type']).toContain('text/csv');
        expect(csv.text).toContain('Net pay');
        expect(csv.text).toContain('Brenda Ngwa');

        // Cancelled with a reason, the month can be computed again.
        expect((await a.post(`/payroll/runs/${draft.run.id}/cancel`, { reason: 'no' }).expect(400)).body.error.code).toBe('REASON_REQUIRED');
        await a.post(`/payroll/runs/${draft.run.id}/cancel`, { reason: 'Wrong allowances for November' }).expect(200);
        expect((await teacher.get('/payroll/my-payslips').expect(200)).body.data.payslips).toEqual([]);
        const redo = (await clerk.post('/payroll/runs', { month: '2026-11' }).expect(201)).body.data;
        await clerk.del(`/payroll/runs/${redo.run.id}`).expect(200);
        expect((await a.get('/payroll/runs').expect(200)).body.data.map((r: any) => r.status)).toEqual(['cancelled']);
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['payroll.run.computed', 'payroll.run.approved', 'payroll.run.cancelled', 'payroll.deductions.changed']));

        // Four-eyes rule: once on, whoever computed a payroll last cannot approve it.
        await a.put('/payroll/settings', { deductions: example, absencesUnpaid: true, fourEyes: true }).expect(200);
        await a.put('/payroll/settings', { deductions: example, absencesUnpaid: true }).expect(200); // left out: unchanged
        expect((await a.get('/payroll/setup').expect(200)).body.data.fourEyes).toBe(true);
        const own = (await a.post('/payroll/runs', { month: '2026-10' }).expect(201)).body.data;
        expect((await a.post(`/payroll/runs/${own.run.id}/approve`).expect(409)).body.error.code).toBe('FOUR_EYES');
        await clerk.post(`/payroll/runs/${own.run.id}/recompute`).expect(200);
        expect((await a.post(`/payroll/runs/${own.run.id}/approve`).expect(200)).body.data.run).toMatchObject({ status: 'approved', computedBy: 'Paul Mbu' });

        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/payroll/runs').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('messaging: parents write to their children’s teachers, never to administrators; staff reply; only the two people read', async () => {
        fakeDb.modules.push({ code: 'messaging', name: 'Messaging', category: 'business', dependsOn: ['staff'] });
        fakeDb.activate(NORTHFIELD.id, ['messaging']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'messaging.family.contact'];
        }
        const ROLE_PARENT = 'a0000000-0000-4000-8000-000000000059';
        fakeDb.roles.push({ id: ROLE_PARENT, tenantId: NORTHFIELD.id, name: 'Parent', archetype: 'parent', permissions: ['student.portal.view'] });
        const mother = fakeDb.addUser({ tenantId: NORTHFIELD.id, email: 'mother@northfield.school', firstName: 'Grace', lastName: 'Abena', passwordHash }, [ROLE_PARENT]);
        const father = fakeDb.addUser({ tenantId: NORTHFIELD.id, email: 'father@northfield.school', firstName: 'Paul', lastName: 'Eto', passwordHash }, [ROLE_PARENT]);
        const s = await school();
        const a = s.a;
        fakeDb.guardianLinks.rows.push({ id: '88888888-8888-4888-8888-888888888881', tenantId: NORTHFIELD.id, userId: mother.id, studentId: s.ada.id, relationship: 'Mother' });
        fakeDb.guardianLinks.rows.push({ id: '88888888-8888-4888-8888-888888888882', tenantId: NORTHFIELD.id, userId: father.id, studentId: s.eto.id, relationship: 'Father' });
        const teacher = api(await as('teacher@northfield.school'));
        const mum = api(await as('mother@northfield.school'));
        const dad = api(await as('father@northfield.school'));
        const admin = fakeDb.users.find((u) => u.email === 'admin@northfield.school')!;
        const teacherUser = fakeDb.users.find((u) => u.email === 'teacher@northfield.school')!;

        // The mother sees only her daughter's teacher; the father (Form 1 B has no teacher) sees nobody.
        const contacts = (await mum.get('/messaging/contacts').expect(200)).body.data;
        expect(contacts.map((c: any) => [c.name, c.kind, c.detail])).toEqual([['R. Fon', 'staff', 'Mathematics teacher of Ada Abena (Form 1 A)']]);
        expect((await dad.get('/messaging/contacts').expect(200)).body.data).toEqual([]);

        // The firewall: no conversation with an administrator, nor with a teacher of someone else's child.
        const start = (who: ReturnType<typeof api>, recipientUserId: string, over: object = {}) =>
          who.post('/messaging/threads', { recipientUserId, subject: 'Homework', body: 'Good morning.', ...over });
        expect((await start(mum, admin.id).expect(403)).body.error.code).toBe('MESSAGING_FIREWALL');
        expect((await start(dad, teacherUser.id).expect(403)).body.error.code).toBe('MESSAGING_FIREWALL');
        expect(fakeDb.actions()).toContain('messaging.firewall.blocked');
        expect((await start(mum, teacherUser.id, { studentId: s.eto.id }).expect(400)).body.error.code).toBe('STUDENT_NOT_SHARED');
        expect((await start(mum, teacherUser.id, { body: '   ' }).expect(400)).body.error.code).toBe('MESSAGE_EMPTY');

        // The mother writes; the teacher sees it unread, opens it and replies.
        const thread = (await start(mum, teacherUser.id, { studentId: s.ada.id, body: 'Ada was sick on Friday.' }).expect(201)).body.data;
        expect(thread).toMatchObject({ subject: 'Homework', student: { name: 'Ada Abena' }, with: { name: 'R. Fon', kind: 'staff' } });
        expect((await teacher.get('/messaging/unread').expect(200)).body.data).toEqual({ threads: 1, messages: 1 });
        const inbox = (await teacher.get('/messaging/threads').expect(200)).body.data;
        expect(inbox).toEqual([expect.objectContaining({ subject: 'Homework', with: expect.objectContaining({ name: 'Grace Abena', kind: 'parent' }), unread: 1 })]);
        await teacher.get(`/messaging/threads/${thread.id}`).expect(200);
        expect((await teacher.get('/messaging/unread').expect(200)).body.data).toEqual({ threads: 0, messages: 0 });
        const replied = (await teacher.post(`/messaging/threads/${thread.id}/messages`, { body: 'Thank you, I will share the notes.' }).expect(201)).body.data;
        expect(replied.messages.map((m: any) => [m.senderName, m.mine])).toEqual([
          ['Grace Abena', false],
          ['R. Fon', true],
        ]);
        expect((await mum.get('/messaging/unread').expect(200)).body.data).toEqual({ threads: 1, messages: 1 });

        // Nobody else can read or write in it, not even an administrator.
        expect((await dad.get(`/messaging/threads/${thread.id}`).expect(404)).body.error.code).toBe('THREAD_NOT_FOUND');
        await a.post(`/messaging/threads/${thread.id}/messages`, { body: 'Hello' }).expect(404);

        // The office may write to any parent, and the parent may reply.
        const office = (await start(a, father.id, { subject: 'School fees', body: 'Please see the bursar.' }).expect(201)).body.data;
        await dad.post(`/messaging/threads/${office.id}/messages`, { body: 'I will come on Monday.' }).expect(201);
        // A teacher may not write to the parent of a student she does not teach.
        expect((await start(teacher, father.id).expect(403)).body.error.code).toBe('MESSAGING_FIREWALL');

        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/messaging/threads').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('notifications: notices and alerts land in the bell and go out by WhatsApp, then SMS, then email; each alert at most once', async () => {
        fakeDb.modules.push(
          { code: 'notifications', name: 'Notifications', category: 'business', dependsOn: [] },
          { code: 'attendance', name: 'Attendance', category: 'business', dependsOn: ['enrollment'] },
          { code: 'finance', name: 'Finance', category: 'business', dependsOn: ['student'] },
        );
        fakeDb.activate(NORTHFIELD.id, ['notifications', 'attendance', 'finance']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') {
            role.permissions = [...role.permissions, 'notifications.broadcast.send', 'notifications.alerts.send', 'notifications.log.view', 'finance.fees.manage'];
          }
        }
        const ROLE_PARENT = 'a0000000-0000-4000-8000-000000000069';
        fakeDb.roles.push({ id: ROLE_PARENT, tenantId: NORTHFIELD.id, name: 'Parent', archetype: 'parent', permissions: ['student.portal.view'] });
        const mother = fakeDb.addUser({ tenantId: NORTHFIELD.id, email: 'mother@northfield.school', firstName: 'Grace', lastName: 'Abena', passwordHash }, [ROLE_PARENT]);
        const s = await school();
        const a = s.a;
        fakeDb.guardianLinks.rows.push({ id: '99999999-9999-4999-8999-999999999991', tenantId: NORTHFIELD.id, userId: mother.id, studentId: s.ada.id, relationship: 'Mother' });
        // Samuel's guardian has no account, only a phone number on his record.
        Object.assign(fakeDb.students.rows.find((r) => r.id === s.eto.id)!, { guardianName: 'Paul Eto', guardianPhone: '655 44 33 22' });
        const teacher = api(await as('teacher@northfield.school'));
        const mum = api(await as('mother@northfield.school'));

        // WhatsApp refuses (no approved template), SMS and email work.
        const channels = app.get(NotificationChannels);
        const out: string[] = [];
        channels.use('whatsapp', async () => {
          throw new Error('template not approved');
        });
        channels.use('sms', async (to: string) => {
          out.push(`sms ${to}`);
        });
        channels.use('email', async (to: string) => {
          out.push(`email ${to}`);
        });
        try {
          expect((await a.get('/notifications/channels').expect(200)).body.data.channels.every((c: any) => c.configured)).toBe(true);

          // An emergency notice to everyone: staff and parents, in the bell and outside it.
          expect((await teacher.post('/notifications/broadcasts', { category: 'emergency', audience: 'everyone', title: 'School closed', body: 'Heavy rain.' }).expect(403)).body.error.code).toBe(
            'PERMISSION_DENIED',
          );
          expect((await a.post('/notifications/broadcasts', { category: 'emergency', audience: 'everyone', title: 'x', body: 'Heavy rain.' }).expect(400)).body.error.code).toBe('TITLE_INVALID');
          const notice = (await a.post('/notifications/broadcasts', { category: 'emergency', audience: 'everyone', title: 'School closed today', body: 'Heavy rain: no classes today.' }).expect(201)).body
            .data;
          expect(notice).toMatchObject({ categoryName: 'Emergency notice', recipients: 3, sent: 3, failed: 0, sentBy: 'M. Ndzana' });
          expect(out).toEqual(expect.arrayContaining(['email mother@northfield.school', 'email teacher@northfield.school']));

          // Absence alerts for a day: Ada's mother by email, Samuel's guardian by SMS after WhatsApp failed.
          const register = '99999999-9999-4999-8999-999999999992';
          fakeDb.attendanceRegisters.rows.push({ id: register, tenantId: NORTHFIELD.id, sectionId: s.f1a.id, academicYearId: s.year.id, day: new Date('2026-12-07T00:00:00Z'), takenByUserId: mother.id, takenByName: 'R. Fon' });
          const register2 = '99999999-9999-4999-8999-999999999993';
          fakeDb.attendanceRegisters.rows.push({ id: register2, tenantId: NORTHFIELD.id, sectionId: s.f1b.id, academicYearId: s.year.id, day: new Date('2026-12-07T00:00:00Z'), takenByUserId: mother.id, takenByName: 'R. Fon' });
          fakeDb.attendanceRecords.rows.push(
            { id: '99999999-9999-4999-8999-999999999994', tenantId: NORTHFIELD.id, registerId: register, studentId: s.ada.id, status: 'absent', note: null },
            { id: '99999999-9999-4999-8999-999999999995', tenantId: NORTHFIELD.id, registerId: register, studentId: s.che.id, status: 'present', note: null },
            { id: '99999999-9999-4999-8999-999999999996', tenantId: NORTHFIELD.id, registerId: register2, studentId: s.eto.id, status: 'absent', note: null },
          );
          expect((await a.post('/notifications/absence-alerts', { day: '2026-12-08' }).expect(409)).body.error.code).toBe('NO_ABSENCES');
          out.length = 0;
          const alerts = (await a.post('/notifications/absence-alerts', { day: '2026-12-07' }).expect(201)).body.data;
          expect(alerts).toMatchObject({ categoryName: 'Absence alert', recipients: 2, sent: 2, failed: 0, unreachable: [] });
          expect(out.sort()).toEqual(['email mother@northfield.school', 'sms 237655443322']);
          expect((await a.post('/notifications/absence-alerts', { day: '2026-12-07' }).expect(409)).body.error.code).toBe('ALREADY_SENT');
          const detail = (await a.get(`/notifications/broadcasts/${alerts.id}`).expect(200)).body.data;
          expect(detail.deliveries.map((d: any) => [d.recipient, d.student, d.channel, d.address, d.attempts.map((x: any) => `${x.channel}:${x.ok}`)])).toEqual([
            ['Grace Abena', 'Ada Abena', 'email', 'mo•••@northfield.school', ['email:true']],
            ['Paul Eto', 'Samuel Eto', 'sms', '+237 6•• •• •• 22', ['whatsapp:false', 'sms:true']],
          ]);

          // Fee reminders: everyone in Form 1 owes the first instalment; Clarisse and Daniel have no guardian contact.
          await a.post('/finance/fees', { classId: fakeDb.classes.rows.find((c) => c.name === 'Form 1')!.id, name: 'Tuition', amount: 50000, dueDate: '2026-09-07' }).expect(201);
          const fees = (await a.post('/notifications/fee-reminders').expect(201)).body.data;
          expect(fees).toMatchObject({ categoryName: 'Fee reminder', recipients: 2, unreachable: ['Clarisse Bih', 'Daniel Che'] });

          // The mother's bell.
          const bell = (await mum.get('/notifications/mine').expect(200)).body.data;
          expect(bell.unread).toBe(3);
          expect(bell.items.map((n: any) => n.categoryName).sort()).toEqual(['Absence alert', 'Emergency notice', 'Fee reminder']);
          await teacher.post(`/notifications/mine/${bell.items[0].id}/read`).expect(404);
          expect((await mum.post('/notifications/mine/read-all').expect(200)).body.data.unread).toBe(0);
          await teacher.get('/notifications/broadcasts').expect(403);
          expect((await a.get('/notifications/broadcasts').expect(200)).body.data).toHaveLength(3);

          // Message credits (FR-PL-04): each SMS cost one credit, e-mail nothing, all on the ledger.
          const used = fakeDb.creditMovements.rows.filter((m) => m.kind === 'usage').reduce((t, m) => t - (m.amount as number), 0);
          expect(used).toBeGreaterThanOrEqual(1); // at least the SMS to Samuel's guardian
          const credits = (await a.get('/notifications/credits').expect(200)).body.data;
          expect(credits).toMatchObject({ balance: 500 - used, low: false, costs: { whatsapp: 1, sms: 1, email: 0 } });
          expect(credits.movements[0]).toMatchObject({ kind: 'usage', balanceAfter: 500 - used });

          // Without credit, WhatsApp and SMS are not tried: the reason is on the delivery.
          fakeDb.tenants.find((x) => x.id === NORTHFIELD.id)!.messageCredits = 0;
          const register3 = '99999999-9999-4999-8999-999999999997';
          fakeDb.attendanceRegisters.rows.push({ id: register3, tenantId: NORTHFIELD.id, sectionId: s.f1b.id, academicYearId: s.year.id, day: new Date('2026-12-09T00:00:00Z'), takenByUserId: mother.id, takenByName: 'R. Fon' });
          fakeDb.attendanceRecords.rows.push({ id: '99999999-9999-4999-8999-999999999998', tenantId: NORTHFIELD.id, registerId: register3, studentId: s.eto.id, status: 'absent', note: null });
          out.length = 0;
          const broke = (await a.post('/notifications/absence-alerts', { day: '2026-12-09' }).expect(201)).body.data;
          expect(broke).toMatchObject({ failed: 1, credits: { used: 0, left: 0, low: true } });
          expect(out).toEqual([]);
          const noCredit = (await a.get(`/notifications/broadcasts/${broke.id}`).expect(200)).body.data;
          expect(noCredit.deliveries[0].attempts.map((x: any) => x.error)).toEqual([expect.stringContaining('No message credit'), expect.stringContaining('No message credit')]);

          // The Super Admin tops up (with the payment reference) or corrects (with a reason).
          const sa = { Authorization: `Bearer ${(await signIn('superadmin@yese.local', null)).token}` };
          expect((await http().post(`/api/platform/schools/${NORTHFIELD.id}/credits`).set(sa).send({ kind: 'top_up', amount: 200 }).expect(400)).body.error.code).toBe('CREDIT_REFERENCE');
          await a.post(`/platform/schools/${NORTHFIELD.id}/credits`, { kind: 'top_up', amount: 200, reference: 'MOMO-778812' }).expect(403);
          expect((await http().post(`/api/platform/schools/${NORTHFIELD.id}/credits`).set(sa).send({ kind: 'top_up', amount: 200, reference: 'MOMO-778812' }).expect(201)).body.data).toMatchObject({ balance: 200, low: false });
          expect((await http().post(`/api/platform/schools/${NORTHFIELD.id}/credits`).set(sa).send({ kind: 'adjustment', amount: -300, note: 'Correction of a double top-up' }).expect(400)).body.error.code).toBe('CREDIT_AMOUNT');
          const all = (await http().get('/api/platform/credits').set(sa).expect(200)).body.data;
          expect(all.find((x: any) => x.school.id === NORTHFIELD.id)).toMatchObject({ balance: 200 });
          expect(fakeDb.actions()).toContain('tenant.credits.topped_up');
        } finally {
          for (const c of ['whatsapp', 'sms', 'email'] as const) channels.use(c, null);
        }

        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/notifications/mine').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('receipts carry a verification code that anyone can check without signing in (FR-FN-02)', async () => {
        fakeDb.modules.push({ code: 'finance', name: 'Finance', category: 'business', dependsOn: ['student'] });
        fakeDb.activate(NORTHFIELD.id, ['finance']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'finance.fees.manage', 'finance.payment.record', 'finance.payment.void', 'finance.report.view'];
        }
        const s = await school();
        const a = s.a;
        await a.post('/finance/fees', { name: 'PTA levy', amount: 10000 }).expect(201);
        const receipt = (await a.post('/finance/payments', { studentId: s.ada.id, amount: 6000, method: 'cash' }).expect(201)).body.data;
        expect(receipt.verification).toEqual({ code: expect.stringMatching(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/), school: 'northfield' });
        const check = (number: string, code: string) =>
          http().get(`/api/public/receipts/check?number=${encodeURIComponent(number)}&code=${encodeURIComponent(code)}`).set('X-Tenant', 'northfield').expect(200);
        const number = receipt.payment.receiptNumber as string;
        expect((await check(number, receipt.verification.code.toLowerCase())).body.data).toMatchObject({
          valid: true,
          receiptNumber: number,
          amount: 6000,
          student: 'Abena Ada (' + s.ada.matricule + ')',
          status: 'valid',
        });
        // A wrong code, or a real code for an altered amount, proves nothing and shows nothing.
        expect((await check(number, 'AAAAA-AAAAA')).body.data).toEqual({ valid: false });
        fakeDb.payments.rows.find((p) => p.receiptNumber === number)!.amount = 60000;
        expect((await check(number, receipt.verification.code)).body.data).toEqual({ valid: false });
        fakeDb.payments.rows.find((p) => p.receiptNumber === number)!.amount = 6000;
        // A voided receipt still checks, as voided.
        await a.post(`/finance/payments/${receipt.payment.id}/void`, { reason: 'Recorded twice by mistake' }).expect((r: { status: number }) => expect(r.status).toBeLessThan(300));
        expect((await check(number, receipt.verification.code)).body.data).toMatchObject({ valid: true, status: 'voided' });
        // Another school cannot check it.
        expect((await http().get(`/api/public/receipts/check?number=${number}&code=${receipt.verification.code}`).set('X-Tenant', 'sunrise').expect(200)).body.data).toEqual({ valid: false });
      });

      it('student logins (FR-ID-02): created at enrollment, shown once; the student portal; own teachers only; disabled on withdrawal', async () => {
        fakeDb.modules.push(
          { code: 'messaging', name: 'Messaging', category: 'business', dependsOn: ['staff'] },
          { code: 'calendar', name: 'Calendar', category: 'business', dependsOn: ['academic'] },
        );
        fakeDb.activate(NORTHFIELD.id, ['messaging', 'calendar']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'calendar.event.manage', 'enrollment.enroll', 'enrollment.withdraw'];
        }
        const s = await school();
        const a = s.a;
        // The school's Student role (a base role of every school).
        fakeDb.roles.push({ id: 'a0000000-0000-4000-8000-000000000079', tenantId: NORTHFIELD.id, name: 'Student', archetype: 'student', permissions: ['student.self.view'] });

        // Students already enrolled get their logins in one go, each shown once.
        const made = (await a.post('/students/logins', { sectionId: s.f1a.id }).expect(201)).body.data;
        expect(made.created.map((c: any) => [c.fullName, c.email, c.section])).toEqual([
          ['Abena Ada', 'stu-0001@northfield.yese.app', 'Form 1 A'],
          ['Bih Clarisse', 'stu-0002@northfield.yese.app', 'Form 1 A'],
          ['Che Daniel', 'stu-0003@northfield.yese.app', 'Form 1 A'],
        ]);
        expect(made.created[0].temporaryPassword).toEqual(expect.any(String));
        expect((await a.post('/students/logins', { sectionId: s.f1a.id }).expect(201)).body.data.created).toEqual([]);
        expect(fakeDb.students.rows.find((r) => r.id === s.ada.id)!.userId).toEqual(expect.any(String));

        // A new student enrolled gets a login with the enrollment.
        const fon = (await a.post('/students', { firstName: 'Fon', lastName: 'Kum', gender: 'male' }).expect(201)).body.data;
        const [enrolled] = (await a.post('/enrollment', { sectionId: s.f1b.id, studentIds: [fon.id], enrolledOn: '2026-09-07' }).expect(201)).body.data;
        expect(enrolled.login).toEqual({ email: 'stu-0005@northfield.yese.app', temporaryPassword: expect.any(String) });

        // Ada signs in, must change her password, then sees her portal.
        const ada = made.created[0];
        const first = await signIn(ada.email, 'northfield', ada.temporaryPassword);
        expect(first.res.body.data.user).toMatchObject({ mustChangePassword: true, permissions: ['student.self.view'] });
        const h = (token: string) => ({ 'X-Tenant': 'northfield', Authorization: `Bearer ${token}` });
        await http().post('/api/auth/change-password').set(h(first.token)).send({ currentPassword: ada.temporaryPassword, newPassword: 'AdaStudies2026' }).expect(200);
        const token = (await signIn(ada.email, 'northfield', 'AdaStudies2026')).token;
        const portal = (await http().get('/api/portal/me').set(h(token)).expect(200)).body.data;
        expect(portal).toMatchObject({ student: { fullName: 'Abena Ada', matricule: 'STU-0001' }, section: { label: 'Form 1 A' } });
        // Not the parent portal, nor anyone's records.
        await http().get('/api/portal/children').set(h(token)).expect(403);
        await http().get('/api/students').set(h(token)).expect(403);
        // The admin is not a student.
        expect((await a.get('/portal/me').expect(403)).body.error.code).toBe('PERMISSION_DENIED');

        // Messaging: her own teacher, never the administration.
        const teacherUser = fakeDb.users.find((u) => u.email === 'teacher@northfield.school')!;
        const admin = fakeDb.users.find((u) => u.email === 'admin@northfield.school')!;
        const contacts = (await http().get('/api/messaging/contacts').set(h(token)).expect(200)).body.data;
        expect(contacts.map((c: any) => [c.name, c.kind])).toEqual([['R. Fon', 'staff']]);
        const msg = (to: string) => http().post('/api/messaging/threads').set(h(token)).send({ recipientUserId: to, subject: 'Homework', body: 'Page 12?' });
        expect((await msg(admin.id).expect(403)).body.error.code).toBe('MESSAGING_FIREWALL');
        await msg(teacherUser.id).expect(201);

        // Calendar: events for everyone and for students, never the staff ones.
        const event = (title: string, audience: string) => a.post('/calendar/events', { title, category: 'other', audience, startDate: '2026-12-10', endDate: null }).expect(201);
        await event('Sports day', 'students');
        await event('Staff meeting', 'staff');
        await event('Parents evening', 'parents');
        const seen = (await http().get('/api/calendar?from=2026-12-01&to=2026-12-31').set(h(token)).expect(200)).body.data;
        const titles = seen.items.map((e: any) => e.title);
        expect(titles).toContain('Sports day');
        expect(titles).not.toContain('Staff meeting');
        expect(titles).not.toContain('Parents evening');

        // She leaves: her login stops working.
        const row = (await a.get(`/enrollment?sectionId=${s.f1a.id}`).expect(200)).body.data.find((e: any) => e.student.id === s.ada.id);
        await a.post(`/enrollment/${row.id}/withdraw`, { reason: 'Moved away' }).expect(201);
        const refused = await http().post('/api/auth/login').set('X-Tenant', 'northfield').send({ email: ada.email, password: 'AdaStudies2026' }).expect(403);
        expect(refused.body.error.code).toBe('ACCOUNT_DISABLED');
        expect(fakeDb.actions()).toContain('student.logins.created');
        const adaUser = fakeDb.users.find((u) => u.email === ada.email)!;
        expect(adaUser).toMatchObject({ status: 'disabled', disabledReason: 'left_school' });

        // She comes back: enrolled again, her login works again.
        const back = (await a.post('/enrollment', { sectionId: s.f1a.id, studentIds: [s.ada.id], enrolledOn: '2026-11-02' }).expect(201)).body.data[0];
        await http().post('/api/auth/login').set('X-Tenant', 'northfield').send({ email: ada.email, password: 'AdaStudies2026' }).expect(200);

        // An administrator disables her login: leaving and coming back again does not switch it on.
        await a.patch(`/users/${adaUser.id}/status`, { status: 'disabled' }).expect(200);
        expect(adaUser).toMatchObject({ status: 'disabled', disabledReason: 'manual' });
        await a.post(`/enrollment/${back.id}/withdraw`, { reason: 'Second move' }).expect(201);
        expect(adaUser.disabledReason).toBe('manual');
        await a.post('/enrollment', { sectionId: s.f1a.id, studentIds: [s.ada.id], enrolledOn: '2026-11-20' }).expect(201);
        expect(adaUser.status).toBe('disabled');
        expect((await http().post('/api/auth/login').set('X-Tenant', 'northfield').send({ email: ada.email, password: 'AdaStudies2026' }).expect(403)).body.error.code).toBe('ACCOUNT_DISABLED');
      });

      it('homework (FR-AC-04): the teacher sets work for her own class; students hand in online; late, on paper and grades; parents follow', async () => {
        fakeDb.modules.push({ code: 'homework', name: 'Homework', category: 'business', dependsOn: ['academic', 'enrollment'] });
        fakeDb.activate(NORTHFIELD.id, ['staff', 'enrollment', 'assessment', 'results', 'homework']);
        app.get(ModuleRegistryService).invalidateAll();
        for (const role of fakeDb.roles) {
          if (role.archetype === 'admin') role.permissions = [...role.permissions, 'homework.assignment.manage', 'homework.oversee'];
          if (role.id === ROLE_TEACHER) role.permissions = [...role.permissions, 'homework.assignment.manage'];
        }
        const ROLE_PARENT = 'a0000000-0000-4000-8000-000000000069';
        fakeDb.roles.push({ id: ROLE_PARENT, tenantId: NORTHFIELD.id, name: 'Parent', archetype: 'parent', permissions: ['student.portal.view'] });
        const mother = fakeDb.addUser({ tenantId: NORTHFIELD.id, email: 'mother@northfield.school', firstName: 'Grace', lastName: 'Abena', passwordHash }, [ROLE_PARENT]);
        const s = await school();
        // The Student role comes after the class is filled, so the logins below are the first ones.
        fakeDb.roles.push({ id: 'a0000000-0000-4000-8000-000000000089', tenantId: NORTHFIELD.id, name: 'Student', archetype: 'student', permissions: ['student.self.view'] });
        const a = s.a;
        fakeDb.guardianLinks.rows.push({ id: '88888888-8888-4888-8888-888888888891', tenantId: NORTHFIELD.id, userId: mother.id, studentId: s.ada.id, relationship: 'Mother' });
        const teacher = api(await as('teacher@northfield.school'));
        const mum = api(await as('mother@northfield.school'));

        // Student logins for Form 1 A; Ada and Bih sign in.
        const made = (await a.post('/students/logins', { sectionId: s.f1a.id }).expect(201)).body.data.created;
        const student = async (i: number) => {
          const first = await signIn(made[i].email, 'northfield', made[i].temporaryPassword);
          const h = { 'X-Tenant': 'northfield', Authorization: `Bearer ${first.token}` };
          await http().post('/api/auth/change-password').set(h).send({ currentPassword: made[i].temporaryPassword, newPassword: 'Studies2026x' }).expect(200);
          return api({ 'X-Tenant': 'northfield', Authorization: `Bearer ${(await signIn(made[i].email, 'northfield', 'Studies2026x')).token}` });
        };
        const ada = await student(0);
        const bih = await student(1);

        // The teacher sees only her own class and subject.
        expect((await teacher.get('/homework/classes').expect(200)).body.data).toEqual([{ section: { id: s.f1a.id, label: 'Form 1 A' }, subject: { id: s.math.id, name: 'Mathematics' } }]);
        const week = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
        const body = { title: 'Fractions', instructions: 'Exercises 1 to 10.', bookReference: 'New Maths Form 1, page 42', links: ['https://example.org/fractions'], dueAt: week, maxScore: 20, allowLate: false };
        expect((await teacher.post('/homework', { ...body, sectionId: s.f1a.id, subjectId: s.eng.id }).expect(403)).body.error.code).toBe('NOT_YOUR_CLASS');
        expect((await teacher.post('/homework', { ...body, sectionId: s.f1b.id, subjectId: s.math.id }).expect(403)).body.error.code).toBe('NOT_YOUR_CLASS');
        await teacher.post('/homework', { ...body, links: ['javascript:alert(1)'], sectionId: s.f1a.id, subjectId: s.math.id }).expect(400);
        const draft = (await teacher.post('/homework', { ...body, sectionId: s.f1a.id, subjectId: s.math.id }).expect(201)).body.data;
        expect(draft.assignment).toMatchObject({ title: 'Fractions', status: 'draft', section: { label: 'Form 1 A' }, subject: { name: 'Mathematics' }, setBy: 'R. Fon' });
        expect(draft.students.map((l: any) => [l.student.fullName, l.state])).toEqual([
          ['Abena Ada', 'todo'],
          ['Bih Clarisse', 'todo'],
          ['Che Daniel', 'todo'],
        ]);
        const id = draft.assignment.id;

        // A draft is invisible to students; no answer before publishing.
        expect((await ada.get('/homework/mine').expect(200)).body.data).toEqual([]);
        expect((await ada.put(`/homework/${id}/answer`, { text: 'Done' }).expect(404)).body.error.code).toBe('ASSIGNMENT_NOT_FOUND');
        await teacher.post(`/homework/${id}/publish`).expect(200);
        expect((await teacher.post(`/homework/${id}/publish`).expect(409)).body.error.code).toBe('NOT_DRAFT');

        // Ada hands in online, then replaces her answer; the parent sees it.
        expect((await ada.put(`/homework/${id}/answer`, {}).expect(400)).body.error).toBeDefined();
        await ada.put(`/homework/${id}/answer`, { text: 'First try' }).expect(200);
        const handed = (await ada.put(`/homework/${id}/answer`, { text: 'All ten exercises', link: 'https://drive.example.org/ada.pdf' }).expect(200)).body.data;
        expect(handed).toMatchObject({ title: 'Fractions', state: 'submitted', submission: { text: 'All ten exercises', late: false, onPaper: false } });
        const family = (await mum.get('/homework/children').expect(200)).body.data;
        expect(family).toEqual([{ student: { id: s.ada.id, fullName: 'Abena Ada' }, work: [expect.objectContaining({ title: 'Fractions', state: 'submitted' })] }]);
        // Eto (Form 1 B) never sees Form 1 A's work; a student is not a teacher.
        await ada.get('/homework').expect(403);
        await mum.get('/homework/mine').expect(403);

        // Answered work cannot be deleted; the maximum cannot change once graded.
        expect((await teacher.del(`/homework/${id}`).expect(409)).body.error.code).toBe('HAS_ANSWERS');
        expect((await teacher.put(`/homework/${id}/grades/${s.ada.id}`, { score: 21 }).expect(400)).body.error).toBeDefined();
        await teacher.put(`/homework/${id}/grades/${s.ada.id}`, { score: 16.5, feedback: 'Good work' }).expect(200);
        expect((await teacher.put(`/homework/${id}/grades/${s.eto.id}`, { score: 10 }).expect(404)).body.error.code).toBe('STUDENT_NOT_IN_CLASS');
        expect((await teacher.patch(`/homework/${id}`, { ...body, maxScore: 10 }).expect(409)).body.error.code).toBe('ALREADY_GRADED');
        expect((await ada.put(`/homework/${id}/answer`, { text: 'Again' }).expect(409)).body.error).toBeDefined();
        expect((await ada.get('/homework/mine').expect(200)).body.data[0]).toMatchObject({ state: 'graded', submission: { score: 16.5, feedback: 'Good work', gradedBy: 'R. Fon' } });

        // The deadline passes: no late answers on this one; Che brings his on paper.
        fakeDb.assignments.rows.find((r) => r.id === id)!.dueAt = new Date(Date.now() - 3600 * 1000);
        expect((await bih.put(`/homework/${id}/answer`, { text: 'Sorry, late' }).expect(409)).body.error).toBeDefined();
        await teacher.put(`/homework/${id}/grades/${s.che.id}`, { score: 12 }).expect(200);
        const detail = (await teacher.get(`/homework/${id}`).expect(200)).body.data;
        expect(detail.students.map((l: any) => [l.student.fullName, l.state, l.submission?.onPaper ?? null])).toEqual([
          ['Abena Ada', 'graded', false],
          ['Bih Clarisse', 'missed', null],
          ['Che Daniel', 'graded', true],
        ]);

        // Late work when allowed, flagged as late.
        fakeDb.assignments.rows.find((r) => r.id === id)!.allowLate = true;
        expect((await bih.put(`/homework/${id}/answer`, { text: 'Sorry, late' }).expect(200)).body.data).toMatchObject({ state: 'late', submission: { late: true } });

        // Closed: no more answers, grading goes on; the list carries the counts.
        await teacher.post(`/homework/${id}/close`).expect(200);
        expect((await bih.put(`/homework/${id}/answer`, { text: 'Again' }).expect(409)).body.error).toBeDefined();
        await teacher.put(`/homework/${id}/grades/${s.bih.id}`, { score: 8 }).expect(200);
        const [listed] = (await teacher.get('/homework').expect(200)).body.data;
        expect(listed).toMatchObject({ id, status: 'closed', summary: expect.objectContaining({ graded: 3 }) });

        // A fresh draft nobody answered can go; the supervisor sees every class; every step is audited.
        const other = (await a.post('/homework', { ...body, sectionId: s.f1b.id, subjectId: s.eng.id }).expect(201)).body.data.assignment;
        expect((await teacher.get('/homework').expect(200)).body.data.map((x: any) => x.id)).toEqual([id]);
        expect((await a.get('/homework').expect(200)).body.data).toHaveLength(2);
        expect((await teacher.del(`/homework/${other.id}`).expect(403)).body.error.code).toBe('NOT_YOUR_CLASS');
        await a.del(`/homework/${other.id}`).expect(200);
        expect(fakeDb.actions()).toEqual(expect.arrayContaining(['homework.created', 'homework.published', 'homework.closed', 'homework.deleted']));

        const sunrise = api(await as('admin@sunrise.school', 'sunrise'));
        expect((await sunrise.get('/homework').expect(403)).body.error.code).toBe('MODULE_INACTIVE');
      });

      it('deleting an open assessment deletes its marks', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const seq = await create(teacher, s);
        await save(teacher, seq.id, [[s.ada.id, 14], [s.bih.id, 11]]).expect(200);
        await teacher.del(`/assessments/${seq.id}`).expect(200);
        expect(fakeDb.marks.rows).toHaveLength(0);
      });

      it('publishes final results; report cards then print the published copy until republished', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const exams = api(await as('exams@northfield.school'));
        const seq = await create(teacher, s);
        await save(teacher, seq.id, [[s.ada.id, 16], [s.bih.id, 'ABS'], [s.che.id, 8]]).expect(200);
        await teacher.post(`/assessments/${seq.id}/submit`).expect(201);
        await exams.post(`/assessments/${seq.id}/validate`).expect(201);
        await exams.post(`/assessments/${seq.id}/lock`).expect(201);
        const english = await create(s.a, s, { subjectId: s.eng.id });

        const target = { termId: s.term.id, sectionId: s.f1a.id };
        const notFinal = await exams.post('/results/publish', target).expect(409);
        expect(notFinal.body.error).toMatchObject({ code: 'RESULTS_NOT_FINAL' });
        expect(notFinal.body.error.message).toContain('1 assessment of First Term in Form 1 A');
        await s.a.del(`/assessments/${english.id}`).expect(200);
        expect((await teacher.post('/results/publish', target).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        expect((await exams.post('/results/publish', { termId: s.term.id, sectionId: s.f1b.id }).expect(409)).body.error.code).toBe('NOTHING_TO_PUBLISH');

        const first = (await exams.post('/results/publish', target).expect(201)).body.data;
        expect(first.publication).toMatchObject({ version: 1, publishedBy: expect.any(String) });
        expect(first.changesSincePublication).toEqual([]);
        const cards = (await exams.get(`/results/report-cards?termId=${s.term.id}&sectionId=${s.f1a.id}`).expect(200)).body.data;
        expect(cards[0]).toMatchObject({ published: true, publishedAt: expect.any(String), result: { student: { fullName: 'Abena Ada' }, rank: 1 } });

        // A locked mark is overridden after publishing: the results page lists what would change,
        // the report cards keep the published copy.
        await save(exams, seq.id, [[s.bih.id, 15]], 'Absence was a recording error').expect(200);
        const live = (await exams.get(`/results?termId=${s.term.id}&sectionId=${s.f1a.id}`).expect(200)).body.data;
        expect(live.changesSincePublication).toEqual([
          { studentId: s.bih.id, fullName: 'Bih Clarisse', before: { average: null, rank: null }, after: { average: 15, rank: 2 } },
          { studentId: s.che.id, fullName: 'Che Daniel', before: { average: 8, rank: 2 }, after: { average: 8, rank: 3 } },
        ]);
        const still = (await exams.get(`/results/report-cards?termId=${s.term.id}&sectionId=${s.f1a.id}`).expect(200)).body.data;
        expect(still.find((c: any) => c.result.student.fullName === 'Bih Clarisse').result.average).toBeNull();
        const preview = (await exams.get(`/results/report-cards?termId=${s.term.id}&sectionId=${s.f1a.id}&provisional=true`).expect(200)).body.data;
        expect(preview[0].published).toBe(false);

        const second = (await exams.post('/results/publish', target).expect(201)).body.data;
        expect(second).toMatchObject({ publication: { version: 2 }, changesSincePublication: [] });
        const overview = (await exams.get(`/results/publications?termId=${s.term.id}`).expect(200)).body.data;
        expect(overview.sections.map((x: any) => [x.label, x.publication?.version ?? null])).toEqual([
          ['Form 1 A', 2],
          ['Form 1 B', null],
        ]);

        await exams.post('/results/unpublish', target).expect(400);
        expect((await exams.post('/results/unpublish', { ...target, reason: 'oops' }).expect(400)).body.error.code).toBe('REASON_REQUIRED');
        const withdrawn = (await exams.post('/results/unpublish', { ...target, reason: 'Wrong coefficient for English' }).expect(201)).body.data;
        expect(withdrawn.publication).toBeNull();
        expect((await exams.post('/results/unpublish', { ...target, reason: 'Wrong coefficient for English' }).expect(409)).body.error.code).toBe('NOT_PUBLISHED');
        const draft = (await exams.get(`/results/report-cards?termId=${s.term.id}&sectionId=${s.f1a.id}`).expect(200)).body.data;
        expect(draft[0]).toMatchObject({ published: false, publishedAt: null });

        const log = fakeDb.audit.filter((x) => x.entity === 'result_publication');
        expect(log.map((x) => x.action)).toEqual(['results.published', 'results.republished', 'results.unpublished']);
        expect(log[2].detail).toMatchObject({ section: 'Form 1 A', version: 2, reason: 'Wrong coefficient for English' });
      });

      it('the dashboard shows each user the figures they may see', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        await create(teacher, s);
        await create(s.a, s, { subjectId: s.eng.id });
        await http().get('/api/dashboard').set('X-Tenant', 'northfield').expect(401);

        const admin = (await s.a.get('/dashboard').expect(200)).body.data;
        expect(admin).toMatchObject({
          year: { name: '2026-2027' },
          term: { name: 'First Term' },
          students: { enrolled: 4, girls: 2, boys: 2, withoutClass: 0, sections: 2 },
          staff: { active: 1, teaching: 1 },
          teaching: { places: 4, assigned: 1 },
          assessments: { scope: 'school', overall: { total: 2, open: 2 } },
          results: { sections: 2, published: 0 },
        });
        expect(admin.assessments.byClass).toEqual([
          { classId: expect.any(String), name: 'Form 1', total: 2, open: 2, submitted: 0, validated: 0, locked: 0 },
        ]);

        // The teacher sees only the assessments of the classes she teaches, and no school-wide figures she may not see.
        const mine = (await teacher.get('/dashboard').expect(200)).body.data;
        expect(mine.assessments).toMatchObject({ scope: 'mine', overall: { total: 1, open: 1 } });
        expect(mine.teaching).toBeNull();
        expect(mine.results).toBeNull();

        // Sunrise: Students is its only module.
        const sunrise = (await api(await as('admin@sunrise.school', 'sunrise')).get('/dashboard').expect(200)).body.data;
        expect(sunrise).toMatchObject({ year: null, term: null, students: null, staff: null, assessments: null, results: null });
      });

      it('year results: averages over the terms with promotion decisions', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const exams = api(await as('exams@northfield.school'));
        const url = `/results/annual?sectionId=${s.f1a.id}`;

        const empty = (await exams.get(url).expect(200)).body.data;
        expect(empty).toMatchObject({ year: { name: '2026-2027' }, section: { label: 'Form 1 A' }, terms: [], stats: { classified: 0 } });

        const seq = await create(teacher, s);
        await save(teacher, seq.id, [[s.ada.id, 16], [s.bih.id, 'ABS'], [s.che.id, 8]]).expect(200);
        await teacher.post(`/assessments/${seq.id}/submit`).expect(201);
        await exams.post(`/assessments/${seq.id}/validate`).expect(201);
        await exams.post(`/assessments/${seq.id}/lock`).expect(201);

        const year = (await exams.get(url).expect(200)).body.data;
        expect(year.terms).toEqual([{ termId: s.term.id, name: 'First Term', published: false }]);
        expect(year.students.map((l: any) => [l.student.fullName, l.average, l.rank, l.decision])).toEqual([
          ['Abena Ada', 16, 1, 'promoted'],
          ['Che Daniel', 8, 2, 'repeat'],
          ['Bih Clarisse', null, null, null],
        ]);
        expect(year.stats).toEqual({ size: 3, classified: 2, classAverage: 12, promoted: 1, repeat: 1 });

        await exams.post('/results/publish', { termId: s.term.id, sectionId: s.f1a.id }).expect(201);
        expect((await exams.get(url).expect(200)).body.data.terms[0].published).toBe(true);

        expect((await teacher.get(url).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        await exams.get('/results/annual').expect(400);
        const other = '99999999-9999-4999-8999-999999999999';
        expect((await exams.get(`/results/annual?sectionId=${other}`).expect(404)).body.error.code).toBe('SECTION_NOT_FOUND');
        expect((await exams.get(`${url}&yearId=${other}`).expect(404)).body.error.code).toBe('YEAR_NOT_FOUND');
      });

      it("a student's results: each term, then the year average and decision, in the student's class", async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const exams = api(await as('exams@northfield.school'));
        const url = (id: string) => `/results/student?studentId=${id}`;

        const seq = await create(teacher, s);
        await save(teacher, seq.id, [[s.ada.id, 16], [s.bih.id, 'ABS'], [s.che.id, 8]]).expect(200);
        await teacher.post(`/assessments/${seq.id}/submit`).expect(201);
        await exams.post(`/assessments/${seq.id}/validate`).expect(201);
        await exams.post(`/assessments/${seq.id}/lock`).expect(201);
        await exams.post('/results/publish', { termId: s.term.id, sectionId: s.f1a.id }).expect(201);

        const ada = (await exams.get(url(s.ada.id)).expect(200)).body.data;
        expect(ada).toMatchObject({
          year: { name: '2026-2027' },
          student: { id: s.ada.id, fullName: 'Abena Ada' },
          section: { id: s.f1a.id, label: 'Form 1 A' },
          classified: 2,
          annual: { average: 16, rank: 1, decision: 'promoted' },
        });
        expect(ada.terms).toHaveLength(1);
        expect(ada.terms[0]).toMatchObject({ termId: s.term.id, name: 'First Term', published: true, classified: 2, classAverage: 12 });
        expect(ada.terms[0].result).toMatchObject({ average: 16, rank: 1, passed: true });
        expect(ada.terms[0].result.subjects.find((l: any) => l.code === 'MATH')).toMatchObject({ average: 16 });

        // Eto's class (Form 1 B) has no locked marks yet; a new student has no class this year.
        const eto = (await exams.get(url(s.eto.id)).expect(200)).body.data;
        expect(eto).toMatchObject({ section: { label: 'Form 1 B' }, terms: [], annual: null });
        const fresh = (await s.a.post('/students', { firstName: 'New', lastName: 'Comer', gender: 'male' }).expect(201)).body.data;
        expect((await exams.get(url(fresh.id)).expect(200)).body.data).toMatchObject({ section: null, terms: [], annual: null });

        expect((await teacher.get(url(s.ada.id)).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        await exams.get('/results/student').expect(400);
        const other = '99999999-9999-4999-8999-999999999999';
        expect((await exams.get(url(other)).expect(404)).body.error.code).toBe('STUDENT_NOT_FOUND');
      });

      it('term summary: figures of every class and subject, from the published copy once published', async () => {
        const s = await school();
        const teacher = api(await as('teacher@northfield.school'));
        const exams = api(await as('exams@northfield.school'));
        const url = `/results/summary?termId=${s.term.id}`;

        const seq = await create(teacher, s);
        await save(teacher, seq.id, [[s.ada.id, 16], [s.bih.id, 'ABS'], [s.che.id, 8]]).expect(200);
        await teacher.post(`/assessments/${seq.id}/submit`).expect(201);
        await exams.post(`/assessments/${seq.id}/validate`).expect(201);
        await exams.post(`/assessments/${seq.id}/lock`).expect(201);

        const before = (await exams.get(url).expect(200)).body.data;
        expect(before.term).toEqual({ id: s.term.id, name: 'First Term' });
        expect(before.classes).toEqual([
          { sectionId: s.f1a.id, label: 'Form 1 A', state: 'final', size: 3, classified: 2, classAverage: 12, passed: 1, passRate: 50 },
          { sectionId: s.f1b.id, label: 'Form 1 B', state: 'in_progress', size: 1, classified: 0, classAverage: null, passed: 0, passRate: null },
        ]);
        const math = before.subjects.find((x: any) => x.code === 'MATH');
        expect(math).toMatchObject({ graded: 2, passed: 1, passRate: 50, average: 12 });
        expect(math.byClass[s.f1a.id]).toBe(12);
        expect(before.totals).toEqual({ size: 4, classified: 2, passed: 1, passRate: 50, average: 12 });

        await exams.post('/results/publish', { termId: s.term.id, sectionId: s.f1a.id }).expect(201);
        const after = (await exams.get(url).expect(200)).body.data;
        expect(after.classes[0]).toMatchObject({ label: 'Form 1 A', state: 'published', classAverage: 12 });

        expect((await teacher.get(url).expect(403)).body.error.code).toBe('PERMISSION_DENIED');
        await exams.get('/results/summary').expect(400);
        const other = '99999999-9999-4999-8999-999999999999';
        expect((await exams.get(`/results/summary?termId=${other}`).expect(404)).body.error.code).toBe('TERM_NOT_FOUND');
      });
    });
  });
});

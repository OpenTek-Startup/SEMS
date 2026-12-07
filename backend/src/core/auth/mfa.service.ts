import { Injectable } from '@nestjs/common';
import { verify } from '@node-rs/argon2';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DataKeys } from '../security/data-keys.service';
import { hashRecoveryCode, newRecoveryCodes, newTotpSecret, open, otpauthUrl, seal, verifyTotp } from '../security/secret-box';
import { currentTenantId } from '../tenancy/tenant-context';
import { FAILED_LOGIN_WINDOW_MINUTES, MAX_FAILED_LOGINS, type AuthUserView } from './auth-rules';
import { badRequest, tooManyAttempts, unauthorized } from './auth.errors';
import { AuthService, type SignInResult } from './auth.service';
import type { AuthContext, ClientInfo } from './auth.types';

interface MfaRow {
  id: string;
  tenantId: string | null;
  email: string;
  status: string;
  passwordHash: string;
  mfaSecret: string | null;
  mfaPendingSecret: string | null;
  mfaEnabledAt: Date | null;
  mfaLastStep: number | null;
  mfaRecoveryHashes: string[];
}

const MFA_SELECT = {
  id: true,
  tenantId: true,
  email: true,
  status: true,
  passwordHash: true,
  mfaSecret: true,
  mfaPendingSecret: true,
  mfaEnabledAt: true,
  mfaLastStep: true,
  mfaRecoveryHashes: true,
} as const;

const RECOVERY = /^[A-Z2-7]{5}-?[A-Z2-7]{5}$/i;

export interface MfaStatus {
  enabled: boolean;
  /** the school asks it of this person (they hold finance permissions) */
  required: boolean;
  /** the school's rule, whoever this person is */
  schoolRequires: boolean;
  recoveryCodesLeft: number;
  withheld: string[];
}

/**
 * Second factor (NFR 7.1: multi-factor authentication for people with access
 * to financial data). An authenticator app (TOTP, RFC 6238) or a one-time
 * recovery code. The secret is sealed with DATA_KEY before it is stored.
 * Where the school requires it (tenant.financeMfa), finance permissions are
 * withheld from anyone without it (see auth-rules.applyMfaPolicy).
 */
@Injectable()
export class MfaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly keys: DataKeys,
  ) {}

  /** Second step of sign-in: the challenge from /auth/login and a code. */
  async login(mfaToken: string, code: string, client: ClientInfo): Promise<SignInResult> {
    const userId = await this.auth.readMfaChallenge(mfaToken);
    const tenantId = currentTenantId() ?? null;
    const since = new Date(Date.now() - FAILED_LOGIN_WINDOW_MINUTES * 60_000);
    const failures = await this.prisma.auditLog.count({ where: { action: 'auth.mfa.failed', actorUserId: userId, createdAt: { gte: since } } });
    if (failures >= MAX_FAILED_LOGINS) {
      throw tooManyAttempts(`Too many wrong codes. Wait ${FAILED_LOGIN_WINDOW_MINUTES} minutes and sign in again.`);
    }
    const user = await this.row(userId);
    if (!user || user.status !== 'active' || !user.mfaEnabledAt || !user.mfaSecret) {
      throw unauthorized('SESSION_ENDED', 'Sign in again.');
    }
    const used = await this.check(user, code);
    if (!used) {
      await this.audit.record({ action: 'auth.mfa.failed', tenantId, actorUserId: userId, entity: 'user', entityId: userId, ipAddress: client.ipAddress });
      throw unauthorized('MFA_CODE_INVALID', 'That code is not right. Use the current code from your app, or a recovery code.');
    }
    await this.audit.record({ action: 'auth.mfa.passed', tenantId, actorUserId: userId, entity: 'user', entityId: userId, detail: { method: used }, ipAddress: client.ipAddress });
    return this.auth.startSession(userId, tenantId, client);
  }

  async status(actor: AuthContext): Promise<MfaStatus> {
    const [user, view, tenant] = await Promise.all([
      this.row(actor.userId),
      this.auth.userView(actor.userId),
      actor.tenantId ? this.prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { financeMfa: true } }) : Promise.resolve(null),
    ]);
    return {
      enabled: Boolean(user?.mfaEnabledAt),
      required: view.mfa.required,
      schoolRequires: tenant?.financeMfa === true,
      recoveryCodesLeft: user?.mfaRecoveryHashes.length ?? 0,
      withheld: view.mfa.withheld,
    };
  }

  /** Starts setting up: a new secret, shown once, to type into the app. */
  async setup(actor: AuthContext): Promise<{ secret: string; otpauthUrl: string; account: string }> {
    const user = await this.row(actor.userId);
    if (!user) throw unauthorized('SESSION_ENDED', 'Sign in again.');
    if (user.mfaEnabledAt) throw badRequest('MFA_ALREADY_ON', 'Two-step verification is already on. Turn it off first to use another phone.');
    const secret = newTotpSecret();
    await this.prisma.user.update({ where: { id: user.id }, data: { mfaPendingSecret: seal(this.keys.key('mfa'), secret) } });
    return { secret, otpauthUrl: otpauthUrl(secret, user.email, 'YESE'), account: user.email };
  }

  /**
   * Confirms the setup with a code from the app. Every other session of the
   * person is signed out (they did not pass the second factor), and ten
   * recovery codes are shown, once.
   */
  async enable(actor: AuthContext, code: string, client: ClientInfo): Promise<{ recoveryCodes: string[]; user: AuthUserView }> {
    const user = await this.row(actor.userId);
    if (!user) throw unauthorized('SESSION_ENDED', 'Sign in again.');
    if (user.mfaEnabledAt) throw badRequest('MFA_ALREADY_ON', 'Two-step verification is already on.');
    const secret = user.mfaPendingSecret ? open(this.keys.key('mfa'), user.mfaPendingSecret) : null;
    if (!secret) throw badRequest('MFA_NOT_SET_UP', 'Start the set-up again: no key is waiting to be confirmed.');
    const step = verifyTotp(secret, code, Date.now(), null);
    if (step === null) throw badRequest('MFA_CODE_INVALID', 'That code is not right. Check the time on your phone and use the current code.');
    const recoveryCodes = newRecoveryCodes();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        mfaSecret: user.mfaPendingSecret,
        mfaPendingSecret: null,
        mfaEnabledAt: new Date(),
        mfaLastStep: step,
        mfaRecoveryHashes: recoveryCodes.map(hashRecoveryCode),
      },
    });
    const others = await this.prisma.session.updateMany({
      where: { userId: user.id, id: { not: actor.sessionId }, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: 'mfa_enabled' },
    });
    await this.audit.record({
      action: 'auth.mfa.enabled',
      tenantId: user.tenantId,
      actorUserId: user.id,
      entity: 'user',
      entityId: user.id,
      detail: { otherSessionsSignedOut: others.count },
      ipAddress: client.ipAddress,
    });
    return { recoveryCodes, user: await this.auth.userView(user.id) };
  }

  /** Turns it off: needs the password and a current code (or a recovery code). */
  async disable(actor: AuthContext, password: string, code: string, client: ClientInfo): Promise<{ user: AuthUserView }> {
    const user = await this.row(actor.userId);
    if (!user || !user.mfaEnabledAt) throw badRequest('MFA_NOT_SET_UP', 'Two-step verification is not on.');
    const passwordOk = await verify(user.passwordHash, password).catch(() => false);
    if (!passwordOk) throw unauthorized('INVALID_CREDENTIALS', 'Wrong password.');
    if (!(await this.check(user, code))) throw unauthorized('MFA_CODE_INVALID', 'That code is not right.');
    await this.clear(user.id);
    await this.audit.record({ action: 'auth.mfa.disabled', tenantId: user.tenantId, actorUserId: user.id, entity: 'user', entityId: user.id, ipAddress: client.ipAddress });
    return { user: await this.auth.userView(user.id) };
  }

  /** An administrator clears someone's second factor (a lost phone); they set it up again at next sign-in. */
  async reset(actor: AuthContext, userId: string, client: ClientInfo): Promise<{ reset: true }> {
    const user = await this.prisma.user.findFirst({ where: { id: userId, tenantId: actor.tenantId }, select: { id: true, mfaEnabledAt: true } });
    if (!user) throw badRequest('MFA_NOT_SET_UP', 'This user does not exist in your school.');
    await this.clear(user.id);
    await this.prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'mfa_reset' } });
    await this.audit.record({ action: 'auth.mfa.reset', tenantId: actor.tenantId, actorUserId: actor.userId, entity: 'user', entityId: user.id, detail: { wasOn: Boolean(user.mfaEnabledAt) }, ipAddress: client.ipAddress });
    return { reset: true };
  }

  /** The school's rule: second factor required for finance permissions, or not. */
  async policy(actor: AuthContext, required: boolean, client: ClientInfo): Promise<{ required: boolean }> {
    if (!actor.tenantId) throw badRequest('MFA_NOT_SET_UP', 'This setting belongs to a school.');
    await this.prisma.tenant.update({ where: { id: actor.tenantId }, data: { financeMfa: required } });
    await this.audit.record({ action: 'auth.mfa.policy', tenantId: actor.tenantId, actorUserId: actor.userId, entity: 'tenant', entityId: actor.tenantId, detail: { required }, ipAddress: client.ipAddress });
    return { required };
  }

  // ------------------------------------------------------------ helpers

  /** "totp" or "recovery" when the code is good (and records it as used), else null. */
  private async check(user: MfaRow, code: string): Promise<'totp' | 'recovery' | null> {
    const clean = (code ?? '').trim();
    if (RECOVERY.test(clean)) {
      const h = hashRecoveryCode(clean);
      if (!user.mfaRecoveryHashes.includes(h)) return null;
      await this.prisma.user.update({ where: { id: user.id }, data: { mfaRecoveryHashes: user.mfaRecoveryHashes.filter((x) => x !== h) } });
      return 'recovery';
    }
    const secret = user.mfaSecret ? open(this.keys.key('mfa'), user.mfaSecret) : null;
    if (!secret) return null;
    const step = verifyTotp(secret, clean, Date.now(), user.mfaLastStep);
    if (step === null) return null;
    await this.prisma.user.update({ where: { id: user.id }, data: { mfaLastStep: step } });
    return 'totp';
  }

  private async clear(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaSecret: null, mfaPendingSecret: null, mfaEnabledAt: null, mfaLastStep: null, mfaRecoveryHashes: [] },
    });
  }

  private async row(userId: string): Promise<MfaRow | null> {
    const row = (await this.prisma.user.findFirst({ where: { id: userId }, select: MFA_SELECT })) as MfaRow | null;
    if (!row) return null;
    return { ...row, mfaRecoveryHashes: row.mfaRecoveryHashes ?? [] };
  }
}

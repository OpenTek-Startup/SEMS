import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import { readCookie, REFRESH_COOKIE, REFRESH_COOKIE_PATH } from './auth-rules';
import { AuthService, supportView, type SignInResult } from './auth.service';
import type { AuthContext, ClientInfo } from './auth.types';
import { AllowInReadOnlySupport, AllowPendingPasswordChange, CurrentAuth, NotInSupport, Public, RequirePermission } from './decorators';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { MfaCodeDto, MfaDisableDto, MfaLoginDto, MfaPolicyDto, SupportTicketDto } from './dto/mfa.dto';
import { MfaService } from './mfa.service';

function clientInfo(req: Request): ClientInfo {
  return {
    ipAddress: req.ip ?? null,
    userAgent: req.headers['user-agent']?.slice(0, 255) ?? null,
  };
}

/**
 * /api/auth — contract shared with the frontend:
 *   POST /auth/login            { email, password } -> { accessToken, expiresIn, user } + refresh cookie,
 *                               or { mfaRequired: true, mfaToken } when the person has a second factor
 *   POST /auth/login/mfa        { mfaToken, code }  -> { accessToken, expiresIn, user } + refresh cookie
 *   POST /auth/refresh          (cookie)            -> { accessToken, expiresIn, user } + new cookie
 *   POST /auth/logout           (cookie)            -> { signedOut: true }, cookie cleared
 *   GET  /auth/me               Bearer              -> user
 *   POST /auth/change-password  Bearer { currentPassword, newPassword } -> user
 *   POST /auth/support/redeem   { ticket } -> a Super Admin support session in this school (FR-PL-03)
 *   POST /auth/support/end      Bearer, support session only -> { ended: true }, cookie cleared
 * All of them need the school (X-Tenant in development, subdomain in production),
 * except a platform Super Admin, who signs in with no school.
 */
@Controller('auth')
export class AuthController {
  private readonly secureCookie: boolean;

  constructor(
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
    config: ConfigService,
  ) {
    // Browsers only send Secure cookies over HTTPS; local development is HTTP.
    this.secureCookie = config.get<string>('nodeEnv') === 'production';
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.login(dto.email, dto.password, clientInfo(req));
    if ('mfaRequired' in result) {
      res.setHeader('Cache-Control', 'no-store');
      return result;
    }
    return this.respond(res, result);
  }

  @Public()
  @Post('login/mfa')
  @HttpCode(HttpStatus.OK)
  async loginMfa(@Body() dto: MfaLoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.mfa.login(dto.mfaToken, dto.code, clientInfo(req)));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = readCookie(req.headers.cookie, REFRESH_COOKIE);
    const result = await this.auth.refresh(token, clientInfo(req));
    return this.respond(res, result);
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = readCookie(req.headers.cookie, REFRESH_COOKIE);
    await this.auth.logout(token, clientInfo(req));
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions());
    return { signedOut: true };
  }

  @Get('me')
  @AllowPendingPasswordChange()
  async me(@CurrentAuth() auth: AuthContext) {
    return { ...(await this.auth.userView(auth.userId)), support: supportView(auth.support) };
  }

  /** Opens a Super Admin support session in this school from its one-time ticket (FR-PL-03). */
  @Public()
  @Post('support/redeem')
  @HttpCode(HttpStatus.OK)
  async redeemSupport(@Body() dto: SupportTicketDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.redeemSupportTicket(dto.ticket, clientInfo(req)));
  }

  /** The Super Admin leaves the school. */
  @Post('support/end')
  @HttpCode(HttpStatus.OK)
  @AllowInReadOnlySupport()
  async endSupport(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.endSupport(auth, clientInfo(req));
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions());
    return result;
  }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @AllowPendingPasswordChange()
  @NotInSupport()
  changePassword(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
  ) {
    return this.auth.changePassword(auth, dto.currentPassword, dto.newPassword, clientInfo(req));
  }

  /** Refresh token -> httpOnly cookie (JavaScript can never read it); the rest -> JSON. */
  private respond(res: Response, result: SignInResult) {
    res.setHeader('Cache-Control', 'no-store');
    res.cookie(REFRESH_COOKIE, result.refreshToken, {
      ...this.cookieOptions(),
      maxAge: this.auth.sessionMaxAgeMs,
    });
    return { accessToken: result.accessToken, expiresIn: result.expiresIn, user: result.user };
  }

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.secureCookie,
      sameSite: 'lax',
      path: REFRESH_COOKIE_PATH,
    };
  }
}

/**
 * /api/auth/mfa — second factor of the signed-in person (NFR 7.1).
 *   GET  /auth/mfa                 { enabled, required, schoolRequires, recoveryCodesLeft, withheld }
 *   POST /auth/mfa/setup           { secret, otpauthUrl, account }   a new key to type into the app
 *   POST /auth/mfa/enable          { code } -> { recoveryCodes, user }  (shown once)
 *   POST /auth/mfa/disable         { password, code } -> { user }
 *   PUT  /auth/mfa/policy          { required }   the school's rule for finance users  (core.settings.manage)
 *   POST /auth/mfa/reset/:userId   clear someone's second factor (lost phone)       (core.user.manage)
 */
@Controller('auth/mfa')
@NotInSupport()
export class MfaController {
  constructor(private readonly mfa: MfaService) {}

  @Get()
  status(@CurrentAuth() auth: AuthContext) {
    return this.mfa.status(auth);
  }

  @Post('setup')
  @HttpCode(HttpStatus.OK)
  setup(@CurrentAuth() auth: AuthContext) {
    return this.mfa.setup(auth);
  }

  @Post('enable')
  @HttpCode(HttpStatus.OK)
  enable(@CurrentAuth() auth: AuthContext, @Body() dto: MfaCodeDto, @Req() req: Request) {
    return this.mfa.enable(auth, dto.code, clientInfo(req));
  }

  @Post('disable')
  @HttpCode(HttpStatus.OK)
  disable(@CurrentAuth() auth: AuthContext, @Body() dto: MfaDisableDto, @Req() req: Request) {
    return this.mfa.disable(auth, dto.password, dto.code, clientInfo(req));
  }

  @Put('policy')
  @RequirePermission('core.settings.manage')
  policy(@CurrentAuth() auth: AuthContext, @Body() dto: MfaPolicyDto, @Req() req: Request) {
    return this.mfa.policy(auth, dto.required, clientInfo(req));
  }

  @Post('reset/:userId')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('core.user.manage')
  reset(@CurrentAuth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Req() req: Request) {
    return this.mfa.reset(auth, userId, clientInfo(req));
  }
}

import { Controller, ForbiddenException, Get, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, NotInSupport, RequirePermission } from '../../core/auth/decorators';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { BillingService } from './billing.service';
import { sendPackage, TenantExportService } from './tenant-export.service';

const ip = (req: Request) => req.ip ?? null;

function schoolOf(): string {
  const tenantId = currentTenantId();
  if (!tenantId) throw new ForbiddenException({ code: 'TENANT_REQUIRED', message: 'Open YESE on your school address.' });
  return tenantId;
}

/**
 * For whoever manages the school's settings:
 *   GET /api/school/subscription   plan, billing and invoices from YESE (FR-PL-02)
 *   GET /api/school/export         all the school's data as one JSON package
 *                                  (health records and private messages only
 *                                  for those who may see health records; never
 *                                  from a support session)
 */
@Controller('school')
export class SchoolBillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly exporter: TenantExportService,
  ) {}

  @Get('subscription')
  @RequirePermission('core.settings.manage')
  subscription() {
    return this.billing.mine(schoolOf(), new Date());
  }

  @Get('export')
  @RequirePermission('core.settings.manage')
  @NotInSupport()
  async export(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Res() res: Response) {
    sendPackage(res, await this.exporter.build(schoolOf(), auth, 'school', ip(req)));
  }
}

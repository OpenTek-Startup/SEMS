import { Controller, ForbiddenException, Get } from '@nestjs/common';
import { RequirePermission } from '../../core/auth/decorators';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { BillingService } from './billing.service';

/**
 * /api/school/subscription — the school's own plan, billing and invoices
 * from YESE (FR-PL-02), read by whoever manages the school's settings.
 */
@Controller('school')
export class SchoolBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('subscription')
  @RequirePermission('core.settings.manage')
  subscription() {
    const tenantId = currentTenantId();
    if (!tenantId) throw new ForbiddenException({ code: 'TENANT_REQUIRED', message: 'Open YESE on your school address.' });
    return this.billing.mine(tenantId, new Date());
  }
}

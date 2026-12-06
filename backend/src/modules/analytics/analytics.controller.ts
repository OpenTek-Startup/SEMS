import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { RequireModule, RequirePermission } from '../../core/auth/decorators';
import { AgingQueryDto, RangeQueryDto, SheetQueryDto } from './dto/analytics.dto';
import { AnalyticsService } from './analytics.service';

const VIEW = 'analytics.finance.view';

const sendCsv = (res: Response, file: { filename: string; body: string }) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  res.send(file.body);
};

/**
 * /api/analytics — financial reports (module "analytics", SRS FR-FN-06). All need analytics.finance.view.
 *   GET /analytics/cashier?from=&to=                     fee receipts and shop sales by cashier and method (today by default)
 *   GET /analytics/aging?yearId=&sectionId=              what each student still owes, by how late it is
 *   GET /analytics/aging.csv                             the same, as a CSV file
 *   GET /analytics/balance-sheet?from=&to=&period=       revenue against expenditure by day, week or month
 *   GET /analytics/balance-sheet.csv                     the same, as a CSV file
 */
@Controller('analytics')
@RequireModule('analytics')
@RequirePermission(VIEW)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('cashier')
  cashier(@Query() q: RangeQueryDto) {
    return this.analytics.cashier(q.from, q.to);
  }

  @Get('aging')
  aging(@Query() q: AgingQueryDto) {
    return this.analytics.aging(q.yearId, q.sectionId);
  }

  @Get('aging.csv')
  async agingCsv(@Query() q: AgingQueryDto, @Res() res: Response) {
    sendCsv(res, await this.analytics.agingCsv(q.yearId, q.sectionId));
  }

  @Get('balance-sheet')
  sheet(@Query() q: SheetQueryDto) {
    return this.analytics.sheet(q.from, q.to, q.period);
  }

  @Get('balance-sheet.csv')
  async sheetCsv(@Query() q: SheetQueryDto, @Res() res: Response) {
    sendCsv(res, await this.analytics.sheetCsv(q.from, q.to, q.period));
  }
}

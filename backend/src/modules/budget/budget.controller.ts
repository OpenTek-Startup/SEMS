import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { ExpenseDto, ExpensesQueryDto, LineDto, VoidDto, YearQueryDto } from './dto/budget.dto';
import { BUDGET_PLAN, BUDGET_RECORD, BUDGET_REPORT, BudgetService } from './budget.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/budget — budgets and expenses (module "budget", SRS FR-FN-04).
 *   GET    /budget?yearId=                  lines, spending, departments, alerts   (budget.report.view)
 *   PUT    /budget/lines                    set a department's budget for a category (budget.plan.manage)
 *   DELETE /budget/lines/:id                remove a line with no expense           (budget.plan.manage)
 *   GET    /budget/expenses?…               the expenses of the year                (budget.report.view)
 *   POST   /budget/expenses                 record an expense                       (budget.expense.record;
 *                                           over budget also needs budget.overdraft.approve)
 *   POST   /budget/expenses/:id/void        void an expense, with the reason        (budget.plan.manage)
 */
@Controller('budget')
@RequireModule('budget')
export class BudgetController {
  constructor(private readonly budget: BudgetService) {}

  @Get()
  @RequirePermission(BUDGET_REPORT)
  overview(@Query() q: YearQueryDto) {
    return this.budget.overview(q.yearId);
  }

  @Put('lines')
  @RequirePermission(BUDGET_PLAN)
  saveLine(@CurrentAuth() auth: AuthContext, @Body() dto: LineDto, @Req() req: Request) {
    return this.budget.saveLine(auth, dto, ip(req));
  }

  @Delete('lines/:id')
  @RequirePermission(BUDGET_PLAN)
  removeLine(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.budget.removeLine(auth, id, ip(req));
  }

  @Get('expenses')
  @RequirePermission(BUDGET_REPORT)
  expenses(@Query() q: ExpensesQueryDto) {
    return this.budget.expenses(q);
  }

  @Post('expenses')
  @RequirePermission(BUDGET_RECORD)
  record(@CurrentAuth() auth: AuthContext, @Body() dto: ExpenseDto, @Req() req: Request) {
    return this.budget.record(auth, dto, ip(req));
  }

  @Post('expenses/:id/void')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(BUDGET_PLAN)
  void(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidDto, @Req() req: Request) {
    return this.budget.void(auth, id, dto.reason, ip(req));
  }
}

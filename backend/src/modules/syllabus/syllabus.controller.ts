import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { ClearCoverageQueryDto, CoverageDto, OrderDto, PlanQueryDto, ReportQueryDto, SectionQueryDto, TopicDto, UpdateTopicDto } from './dto/syllabus.dto';
import { SYLLABUS_PLAN, SyllabusService } from './syllabus.service';

const ip = (req: Request) => req.ip ?? null;
const VIEW = 'academic.structure.view';

/**
 * /api/syllabus — syllabus progress (module "syllabus", SRS FR-AC-02).
 *   GET    /syllabus/plan?classId=&subjectId=&yearId=        the planned topics       (academic.structure.view)
 *   POST   /syllabus/topics                                  add a topic              (syllabus.plan.manage)
 *   PUT    /syllabus/topics/:id                              change it                (syllabus.plan.manage)
 *   DELETE /syllabus/topics/:id                              remove it (not covered)  (syllabus.plan.manage)
 *   PUT    /syllabus/plan/order                              reorder the topics       (syllabus.plan.manage)
 *   GET    /syllabus/section?sectionId=&subjectId=           a section's progress     (academic.structure.view)
 *   PUT    /syllabus/coverage                                mark a topic covered     (its teacher, or syllabus.coverage.manage)
 *   DELETE /syllabus/coverage?topicId=&sectionId=            unmark it                (same)
 *   GET    /syllabus/report?yearId=&termId=                  every section and subject (academic.structure.view)
 *   GET    /syllabus/report.csv?yearId=&termId=              the same, as a CSV file
 *   GET    /syllabus/mine                                    the signed-in teacher's classes
 */
@Controller('syllabus')
@RequireModule('syllabus')
export class SyllabusController {
  constructor(private readonly syllabus: SyllabusService) {}

  @Get('plan')
  @RequirePermission(VIEW)
  plan(@Query() q: PlanQueryDto) {
    return this.syllabus.plan(q.classId, q.subjectId, q.yearId);
  }

  @Post('topics')
  @RequirePermission(SYLLABUS_PLAN)
  addTopic(@CurrentAuth() auth: AuthContext, @Body() dto: TopicDto, @Req() req: Request) {
    return this.syllabus.addTopic(auth, dto, ip(req));
  }

  @Put('topics/:id')
  @RequirePermission(SYLLABUS_PLAN)
  updateTopic(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTopicDto, @Req() req: Request) {
    return this.syllabus.updateTopic(auth, id, dto, ip(req));
  }

  @Delete('topics/:id')
  @RequirePermission(SYLLABUS_PLAN)
  removeTopic(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.syllabus.removeTopic(auth, id, ip(req));
  }

  @Put('plan/order')
  @RequirePermission(SYLLABUS_PLAN)
  reorder(@CurrentAuth() auth: AuthContext, @Body() dto: OrderDto, @Req() req: Request) {
    return this.syllabus.reorder(auth, dto.classId, dto.subjectId, dto.yearId, dto.topicIds, ip(req));
  }

  @Get('section')
  @RequirePermission(VIEW)
  section(@CurrentAuth() auth: AuthContext, @Query() q: SectionQueryDto) {
    return this.syllabus.section(auth, q.sectionId, q.subjectId, q.yearId);
  }

  @Put('coverage')
  cover(@CurrentAuth() auth: AuthContext, @Body() dto: CoverageDto, @Req() req: Request) {
    return this.syllabus.cover(auth, dto, ip(req));
  }

  @Delete('coverage')
  uncover(@CurrentAuth() auth: AuthContext, @Query() q: ClearCoverageQueryDto, @Req() req: Request) {
    return this.syllabus.uncover(auth, q.topicId, q.sectionId, ip(req));
  }

  @Get('report')
  @RequirePermission(VIEW)
  report(@Query() q: ReportQueryDto) {
    return this.syllabus.report(q.yearId, q.termId);
  }

  @Get('report.csv')
  @RequirePermission(VIEW)
  async reportCsv(@Query() q: ReportQueryDto, @Res() res: Response) {
    const file = await this.syllabus.reportCsv(q.yearId, q.termId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.body);
  }

  @Get('mine')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.syllabus.mine(auth);
  }

  /** The student portal: the signed-in student's class, subject by subject (FR-CM-05). */
  @Get('my-class')
  @RequirePermission('student.self.view')
  myClass(@CurrentAuth() auth: AuthContext) {
    return this.syllabus.myClass(auth);
  }
}

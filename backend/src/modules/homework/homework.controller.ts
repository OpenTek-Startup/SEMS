import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { AnswerDto, AssignmentDto, CreateAssignmentDto, GradeDto, ListAssignmentsQueryDto } from './dto/homework.dto';
import { HW_MANAGE, HomeworkService } from './homework.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/homework — homework and assignments (module "homework", SRS FR-AC-04).
 * Teachers (homework.assignment.manage) for the classes they teach;
 * homework.oversee for every class.
 *   GET    /homework                      work of my classes, with counts
 *   GET    /homework/classes              the classes and subjects I may set work for
 *   POST   /homework                      a new draft
 *   GET    /homework/:id                  the work and every student's answer
 *   PATCH  /homework/:id                  change it (not once closed)
 *   POST   /homework/:id/publish          students and parents see it
 *   POST   /homework/:id/close            no more answers
 *   DELETE /homework/:id                  only while nobody has answered
 *   PUT    /homework/:id/grades/:studentId  { score?, feedback? }
 * Students (student.self.view):
 *   GET    /homework/mine                 my work, to do first
 *   PUT    /homework/:id/answer           { text?, link? } hand in or replace
 * Parents (student.portal.view):
 *   GET    /homework/children             each child's work
 */
@Controller('homework')
@RequireModule('homework')
export class HomeworkController {
  constructor(private readonly homework: HomeworkService) {}

  @Get('mine')
  @RequirePermission('student.self.view')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.homework.mine(auth);
  }

  @Get('children')
  @RequirePermission('student.portal.view')
  children(@CurrentAuth() auth: AuthContext) {
    return this.homework.children(auth);
  }

  @Get('classes')
  @RequirePermission(HW_MANAGE)
  classes(@CurrentAuth() auth: AuthContext) {
    return this.homework.classes(auth);
  }

  @Get()
  @RequirePermission(HW_MANAGE)
  list(@CurrentAuth() auth: AuthContext, @Query() q: ListAssignmentsQueryDto) {
    return this.homework.list(auth, q);
  }

  @Post()
  @RequirePermission(HW_MANAGE)
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateAssignmentDto, @Req() req: Request) {
    return this.homework.create(auth, dto, ip(req));
  }

  @Get(':id')
  @RequirePermission(HW_MANAGE)
  detail(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.homework.detail(auth, id);
  }

  @Patch(':id')
  @RequirePermission(HW_MANAGE)
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignmentDto, @Req() req: Request) {
    return this.homework.update(auth, id, dto, ip(req));
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(HW_MANAGE)
  publish(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.homework.publish(auth, id, ip(req));
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(HW_MANAGE)
  close(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.homework.close(auth, id, ip(req));
  }

  @Delete(':id')
  @RequirePermission(HW_MANAGE)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.homework.remove(auth, id, ip(req));
  }

  @Put(':id/grades/:studentId')
  @RequirePermission(HW_MANAGE)
  grade(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('studentId', ParseUUIDPipe) studentId: string, @Body() dto: GradeDto) {
    return this.homework.grade(auth, id, studentId, dto);
  }

  @Put(':id/answer')
  @RequirePermission('student.self.view')
  answer(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AnswerDto) {
    return this.homework.submit(auth, id, dto);
  }
}

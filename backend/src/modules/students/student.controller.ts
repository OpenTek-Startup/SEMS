import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { CreateStudentDto, ListStudentsQueryDto, SetStudentStatusDto, UpdateStudentDto } from './dto/student.dto';
import { IsOptional, IsUUID } from 'class-validator';
import { StudentAccountsService } from './student-accounts.service';
import { StudentService } from './student.service';

export class StudentLoginsDto {
  /** only this section; leave out for every enrolled student */
  @IsOptional()
  @IsUUID('all', { message: 'sectionId must be an id.' })
  sectionId?: string;
}

const ip = (req: Request) => req.ip ?? null;
const VIEW = 'student.record.view';
const EDIT = 'student.record.edit';

/**
 * /api/students — student records of the current school.
 *   GET   /students?search=&status=&sectionId=&unplaced=true   list (sorted by name)
 *   GET   /students/:id                                       one record, with its enrollment history
 *   POST  /students                                           create
 *   PATCH /students/:id                                       edit
 *   PATCH /students/:id/status                                { status } active / inactive (has left); inactive disables the student's login
 *   POST  /students/logins    { sectionId? }                   logins for enrolled students who have none (secondary, university; FR-ID-02)
 *
 * Reading needs student.record.view; every change needs student.record.edit.
 */
@RequireModule('student')
@RequirePermission(VIEW)
@Controller('students')
export class StudentController {
  constructor(
    private readonly students: StudentService,
    private readonly accounts: StudentAccountsService,
  ) {}

  @Get()
  list(@Query() query: ListStudentsQueryDto) {
    return this.students.list(query);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.students.get(id);
  }

  @Post()
  @RequirePermission(EDIT)
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateStudentDto, @Req() req: Request) {
    return this.students.create(auth, dto, ip(req));
  }

  @Patch(':id')
  @RequirePermission(EDIT)
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStudentDto,
    @Req() req: Request,
  ) {
    return this.students.update(auth, id, dto, ip(req));
  }

  @Patch(':id/status')
  @RequirePermission(EDIT)
  async setStatus(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetStudentStatusDto,
    @Req() req: Request,
  ) {
    const result = await this.students.setStatus(auth, id, dto.status, ip(req));
    if (dto.status === 'inactive') await this.accounts.disableFor(id);
    return result;
  }

  @Post('logins')
  @RequirePermission(EDIT)
  logins(@CurrentAuth() auth: AuthContext, @Body() dto: StudentLoginsDto, @Req() req: Request) {
    return this.accounts.createMissing(auth, dto.sectionId, ip(req));
  }
}

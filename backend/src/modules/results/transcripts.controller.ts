import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, Public, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { PrerequisiteQueryDto, TranscriptCheckDto, TranscriptsQueryDto, TranscriptStudentDto, VoidTranscriptDto } from './dto/transcripts.dto';
import { TranscriptsService } from './transcripts.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/results — transcripts (FR-AC-05) and prerequisites (FR-AC-01), module "results".
 *   GET  /results/transcript?studentId=        the transcript as it stands (published results only)  (results.compute)
 *   POST /results/transcripts { studentId }    issue it: frozen, numbered, with a verification code  (results.transcript.issue)
 *   GET  /results/transcripts?studentId=       transcripts issued  (results.compute)
 *   GET  /results/transcripts/:id              one issued transcript, to print  (results.compute)
 *   POST /results/transcripts/:id/void { reason }   void it; never deleted  (results.transcript.issue)
 *   GET  /results/prerequisites?sectionId=&yearId=  students missing a required subject  (results.compute)
 */
@RequireModule('results')
@Controller('results')
export class TranscriptsController {
  constructor(private readonly transcripts: TranscriptsService) {}

  @Get('transcript')
  @RequirePermission('results.compute')
  live(@Query() q: TranscriptStudentDto) {
    return this.transcripts.live(q.studentId);
  }

  @Post('transcripts')
  @RequirePermission('results.transcript.issue')
  issue(@CurrentAuth() auth: AuthContext, @Body() dto: TranscriptStudentDto, @Req() req: Request) {
    return this.transcripts.issue(auth, dto.studentId, ip(req));
  }

  @Get('transcripts')
  @RequirePermission('results.compute')
  issued(@Query() q: TranscriptsQueryDto) {
    return this.transcripts.issued(q.studentId);
  }

  @Get('transcripts/:id')
  @RequirePermission('results.compute')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.transcripts.get(id);
  }

  @Post('transcripts/:id/void')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('results.transcript.issue')
  void(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidTranscriptDto, @Req() req: Request) {
    return this.transcripts.void(auth, id, dto.reason, ip(req));
  }

  @Get('prerequisites')
  @RequirePermission('results.compute')
  prerequisites(@Query() q: PrerequisiteQueryDto) {
    return this.transcripts.prerequisiteGaps(q.sectionId, q.yearId);
  }
}

/**
 * /api/public/transcripts — anyone holding a printed transcript (a
 * university, an employer) checks it without signing in.
 *   GET /public/transcripts/check?number=&code=   { valid, student, issuedOn, years, average, cgpa, voided } or { valid: false }
 */
@Controller('public/transcripts')
export class TranscriptCheckController {
  constructor(private readonly transcripts: TranscriptsService) {}

  @Public()
  @Get('check')
  check(@Query() q: TranscriptCheckDto) {
    return this.transcripts.check(q.number, q.code);
  }
}

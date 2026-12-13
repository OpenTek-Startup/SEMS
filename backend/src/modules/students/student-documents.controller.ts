import { Controller, Delete, Get, Headers, HttpException, HttpStatus, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { formatBytes, MAX_DOCUMENT_BYTES } from './document-rules';
import { StudentDocumentsService } from './student-documents.service';

const ip = (req: Request) => req.ip ?? null;

const tooLarge = () => new HttpException({ code: 'DOCUMENT_TOO_LARGE', message: `A document is at most ${formatBytes(MAX_DOCUMENT_BYTES)}.` }, HttpStatus.PAYLOAD_TOO_LARGE);

/**
 * Reads the uploaded file from the request body (sent as is, with its own
 * Content-Type), stopping as soon as it passes the limit.
 */
async function readFile(req: Request): Promise<Buffer> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > MAX_DOCUMENT_BYTES) throw tooLarge();
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer | string>) {
    const b = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    size += b.length;
    if (size > MAX_DOCUMENT_BYTES) throw tooLarge();
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}

/**
 * /api/students/:id/documents — the student dossier's documents (FR-ID-03).
 *   GET    /students/:id/documents          list (medical ones only with student.health.view) and the school's storage
 *   POST   /students/:id/documents?kind=&name=   the file as the body (PDF, PNG, JPEG; 3 MB)   (student.record.edit)
 *   GET    /students/:id/documents/:docId   the file
 *   DELETE /students/:id/documents/:docId   (student.record.edit)
 */
@RequireModule('student')
@Controller('students')
export class StudentDocumentsController {
  constructor(private readonly documents: StudentDocumentsService) {}

  @Get(':id/documents')
  @RequirePermission('student.record.view')
  list(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.documents.list(auth, id);
  }

  @Post(':id/documents')
  @RequirePermission('student.record.edit')
  async upload(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('kind') kind: string | undefined,
    @Query('name') name: string | undefined,
    @Headers('content-type') contentType: string | undefined,
    @Req() req: Request,
  ) {
    const bytes = await readFile(req);
    return this.documents.upload(auth, id, { kind: (kind ?? '').slice(0, 40), name: (name ?? '').slice(0, 300), contentType: contentType ?? '', bytes }, ip(req));
  }

  @Get(':id/documents/:docId')
  @RequirePermission('student.record.view')
  async content(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('docId', ParseUUIDPipe) docId: string, @Req() req: Request, @Res() res: Response) {
    const file = await this.documents.content(auth, id, docId, ip(req));
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Length', String(file.content.length));
    // Always downloaded, never shown inside the app's own origin.
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
    res.send(file.content);
  }

  @Delete(':id/documents/:docId')
  @RequirePermission('student.record.edit')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('docId', ParseUUIDPipe) docId: string, @Req() req: Request) {
    return this.documents.remove(auth, id, docId, ip(req));
  }
}

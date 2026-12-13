import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { storageOf } from '../platform/platform-rules';
import { checkUpload, cleanFileName, isMedical, KIND_LABEL, type DocumentKind, type Problem } from './document-rules';

const HEALTH_VIEW = 'student.health.view';
const HEALTH_EDIT = 'student.health.edit';

type Row = { id: string; studentId: string; kind: string; fileName: string; contentType: string; sizeBytes: number; sha256: string; uploadedByName: string; createdAt: Date };
const LIST_SELECT = { id: true, studentId: true, kind: true, fileName: true, contentType: true, sizeBytes: true, sha256: true, uploadedByName: true, createdAt: true } as const;

export interface DocumentView {
  id: string;
  kind: DocumentKind;
  kindLabel: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  uploadedBy: string;
  uploadedAt: string;
}

function fail(status: 400 | 403 | 404 | 409 | 413 | 415, problem: Problem): HttpException {
  if (status === 404) return new NotFoundException(problem);
  if (status === 403) return new ForbiddenException(problem);
  if (status === 409) return new ConflictException(problem);
  if (status === 413) return new HttpException(problem, HttpStatus.PAYLOAD_TOO_LARGE);
  if (status === 415) return new HttpException(problem, HttpStatus.UNSUPPORTED_MEDIA_TYPE);
  return new BadRequestException(problem);
}

/**
 * Documents of the student dossier (SRS FR-ID-03). Kept in the database
 * with their SHA-256; counted against the school's plan storage (FR-PL-02).
 * Medical documents are hidden without student.health.view, every opening of
 * one is audited, and their audit entries never name the file.
 */
@Injectable()
export class StudentDocumentsService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  async list(actor: AuthContext, studentId: string) {
    const tenantId = this.requireSchool();
    await this.student(studentId);
    const health = (await this.auth.permissionsOf(actor.userId)).has(HEALTH_VIEW);
    const rows = (await this.db.studentDocument.findMany({ where: { studentId }, select: LIST_SELECT })) as Row[];
    const visible = rows.filter((r) => health || !isMedical(r.kind));
    return {
      documents: visible.map(view).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt)),
      hiddenMedical: rows.length - visible.length,
      storage: await this.storage(tenantId),
    };
  }

  async upload(actor: AuthContext, studentId: string, input: { kind: string; name: string; contentType: string; bytes: Buffer }, ip: string | null) {
    const tenantId = this.requireSchool();
    const student = await this.student(studentId);
    if (isMedical(input.kind) && !(await this.auth.permissionsOf(actor.userId)).has(HEALTH_EDIT)) {
      throw fail(403, { code: 'HEALTH_PERMISSION', message: 'Medical documents need the permission to change health records.' });
    }
    const [count, storage] = await Promise.all([this.db.studentDocument.count({ where: { studentId } }) as Promise<number>, this.storage(tenantId)]);
    const checked = checkUpload({ kind: input.kind, declaredType: input.contentType, bytes: input.bytes, studentDocuments: count, usedBytes: storage.used, quotaBytes: storage.quota });
    if (!checked.ok) throw fail(checked.status, checked.problem);
    const user = (await this.db.user.findFirst({ where: { id: actor.userId }, select: { firstName: true, lastName: true } })) as { firstName: string; lastName: string } | null;
    const sha256 = createHash('sha256').update(input.bytes).digest('hex');
    const row = (await this.db.studentDocument.create({
      data: {
        tenantId,
        studentId,
        kind: input.kind,
        fileName: cleanFileName(input.name, checked.type),
        contentType: checked.type,
        sizeBytes: input.bytes.length,
        sha256,
        // Prisma 7 stores Bytes as a plain Uint8Array (not a Node Buffer)
        content: new Uint8Array(input.bytes),
        uploadedById: actor.userId,
        uploadedByName: user ? `${user.firstName} ${user.lastName}` : 'Unknown',
      },
      select: { id: true, fileName: true },
    })) as { id: string; fileName: string };
    await this.audit.record({
      action: 'student.document.added',
      tenantId,
      actorUserId: actor.userId,
      entity: 'student',
      entityId: studentId,
      detail: { student: student.name, document: row.id, kind: input.kind, sizeBytes: input.bytes.length, sha256, ...(isMedical(input.kind) ? {} : { fileName: row.fileName }) },
      ipAddress: ip,
    });
    return this.list(actor, studentId);
  }

  /** The file itself; opening a medical document is audited. */
  async content(actor: AuthContext, studentId: string, id: string, ip: string | null) {
    const tenantId = this.requireSchool();
    const row = (await this.db.studentDocument.findFirst({
      where: { id, studentId },
      select: { id: true, kind: true, fileName: true, contentType: true, content: true },
    })) as { id: string; kind: string; fileName: string; contentType: string; content: Uint8Array } | null;
    if (!row) throw fail(404, { code: 'DOCUMENT_NOT_FOUND', message: 'This document does not exist in this student file.' });
    if (isMedical(row.kind)) {
      if (!(await this.auth.permissionsOf(actor.userId)).has(HEALTH_VIEW)) throw fail(404, { code: 'DOCUMENT_NOT_FOUND', message: 'This document does not exist in this student file.' });
      await this.audit.record({ action: 'student.document.viewed', tenantId, actorUserId: actor.userId, entity: 'student', entityId: studentId, detail: { document: row.id, kind: row.kind }, ipAddress: ip });
    }
    return { fileName: row.fileName, contentType: row.contentType, content: Buffer.from(row.content) };
  }

  async remove(actor: AuthContext, studentId: string, id: string, ip: string | null) {
    const tenantId = this.requireSchool();
    const row = (await this.db.studentDocument.findFirst({ where: { id, studentId }, select: LIST_SELECT })) as Row | null;
    if (!row) throw fail(404, { code: 'DOCUMENT_NOT_FOUND', message: 'This document does not exist in this student file.' });
    if (isMedical(row.kind) && !(await this.auth.permissionsOf(actor.userId)).has(HEALTH_EDIT)) {
      throw fail(403, { code: 'HEALTH_PERMISSION', message: 'Medical documents need the permission to change health records.' });
    }
    await this.db.studentDocument.deleteMany({ where: { id } });
    await this.audit.record({
      action: 'student.document.removed',
      tenantId,
      actorUserId: actor.userId,
      entity: 'student',
      entityId: studentId,
      detail: { document: id, kind: row.kind, sha256: row.sha256, ...(isMedical(row.kind) ? {} : { fileName: row.fileName }) },
      ipAddress: ip,
    });
    return this.list(actor, studentId);
  }

  /** The school's storage: used by its documents, and what its plan allows. */
  async storage(tenantId: string): Promise<{ used: number; quota: number | null }> {
    const [files, tenant] = await Promise.all([
      this.db.studentDocument.findMany({ select: { sizeBytes: true } }) as Promise<{ sizeBytes: number }[]>,
      this.db.tenant.findUnique({ where: { id: tenantId }, select: { plan: true } }) as Promise<{ plan: string | null } | null>,
    ]);
    return { used: files.reduce((t, f) => t + f.sizeBytes, 0), quota: storageOf(tenant?.plan) };
  }

  private async student(id: string) {
    const s = (await this.db.student.findFirst({ where: { id }, select: { id: true, firstName: true, lastName: true } })) as { id: string; firstName: string; lastName: string } | null;
    if (!s) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'This student does not exist in your school.' });
    return { id: s.id, name: `${s.lastName} ${s.firstName}` };
  }

  private requireSchool(): string {
    const id = currentTenantId();
    if (!id) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return id;
  }
}

function view(r: Row): DocumentView {
  return {
    id: r.id,
    kind: r.kind as DocumentKind,
    kindLabel: KIND_LABEL[r.kind as DocumentKind] ?? r.kind,
    fileName: r.fileName,
    contentType: r.contentType,
    sizeBytes: r.sizeBytes,
    sha256: r.sha256,
    uploadedBy: r.uploadedByName,
    uploadedAt: new Date(r.createdAt).toISOString(),
  };
}

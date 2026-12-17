import { Injectable, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { AuditService } from '../../core/audit/audit.service';
import { AuthService } from '../../core/auth/auth.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { DataKeys } from '../../core/security/data-keys.service';
import { TENANT_OWNED_MODELS } from '../../core/tenancy/tenant-scope';
import { openHealth } from '../students/health-crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { EXPORT_FORMAT, EXPORT_VERSION, exportFileName, exportRow, NEVER_EXPORTED, withheldNotes, type Row } from './export-rules';

/** Rows read at a time, so a large table never sits in one query. */
const PAGE = 2000;
/** Tables without an `id` (link tables): small, read at once. */
const NO_ID = new Set(['TenantModule', 'UserRole', 'RolePermission', 'ClassSubject']);
const HEALTH_VIEW = 'student.health.view';

export interface SchoolExport {
  fileName: string;
  json: string;
  counts: Record<string, number>;
}

/**
 * Builds a school's data package (see export-rules.ts): every table the
 * school owns, read page by page, without secrets. Used by the Super Admin
 * (backup, migration, end of contract: confidential data left out) and by
 * the school's management (portability: confidential data included when
 * they may see health records). Every export is audited in the school.
 */
@Injectable()
export class TenantExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly keys: DataKeys,
  ) {}

  async build(tenantId: string, actor: AuthContext, by: 'platform' | 'school', ip: string | null): Promise<SchoolExport> {
    const school = (await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, slug: true, name: true, type: true, status: true, plan: true, createdAt: true },
    })) as { id: string; slug: string; name: string; type: string; status: string; plan: string | null; createdAt: Date } | null;
    if (!school) throw new NotFoundException({ code: 'SCHOOL_NOT_FOUND', message: 'No such school.' });

    const confidential = by === 'school' && (await this.auth.permissionsOf(actor.userId)).has(HEALTH_VIEW);
    const data: Record<string, Row[]> = {};
    const counts: Record<string, number> = {};
    for (const table of [...TENANT_OWNED_MODELS].sort()) {
      if (NEVER_EXPORTED.has(table)) continue;
      const rows: Row[] = [];
      for (const row of await this.readAll(table, tenantId)) {
        const kept = exportRow(table, row, confidential);
        // Health records are sealed at rest: the package carries them readable (only the school's own package has them).
        if (kept) rows.push(table === 'StudentHealth' ? openHealth(this.keys.key('health'), kept) : kept);
      }
      data[table] = rows;
      counts[table] = rows.length;
    }

    const now = new Date();
    const pkg = {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: now.toISOString(),
      exportedBy: by === 'platform' ? 'YESE platform (Super Admin)' : 'the school',
      school,
      confidentialIncluded: confidential,
      withheld: withheldNotes(confidential),
      counts,
      data,
    };
    await this.audit.record({
      action: 'tenant.exported',
      tenantId,
      actorUserId: actor.userId,
      entity: 'tenant',
      entityId: tenantId,
      detail: { by, confidentialIncluded: confidential, rows: Object.values(counts).reduce((t, n) => t + n, 0) },
      ipAddress: ip,
    });
    return { fileName: exportFileName(school.slug, now), json: JSON.stringify(pkg), counts };
  }

  /** Every row of one table for the school, page by page (by id). */
  private async readAll(table: string, tenantId: string): Promise<Row[]> {
    const delegate = (this.prisma as unknown as Record<string, { findMany(args: object): Promise<Row[]> }>)[table[0].toLowerCase() + table.slice(1)];
    if (!delegate) return [];
    if (NO_ID.has(table)) return delegate.findMany({ where: { tenantId } });
    const out: Row[] = [];
    for (let skip = 0; ; skip += PAGE) {
      const page = await delegate.findMany({ where: { tenantId }, orderBy: { id: 'asc' }, skip, take: PAGE });
      out.push(...page);
      // A short page is the last (more than a page: the store ignored take, so it was everything).
      if (page.length !== PAGE) break;
    }
    return out;
  }
}

/** Sends a data package as a JSON download. */
export function sendPackage(res: Response, pkg: { fileName: string; json: string }) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${pkg.fileName}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(pkg.json);
}

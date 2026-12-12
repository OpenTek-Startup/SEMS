import { Injectable } from '@nestjs/common';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay } from '../academic/academic-rules';
import { feesForClass, type FeeItemInput } from './finance-rules';
import { applyReductions, familyRanks, siblingPercent, type Award, type NetFees, type SiblingPolicy } from './reductions-rules';

export interface StudentNet extends NetFees {
  studentId: string;
  sectionId: string;
  classId: string;
  /** null when the student has no sibling enrolled this year; percent 0 without a sibling discount */
  sibling: { family: number; rank: number; size: number; percent: number } | null;
}

export interface YearNet {
  items: FeeItemInput[];
  policy: (SiblingPolicy & { updatedByName: string; updatedAt: string }) | null;
  /** every actively enrolled student of the year */
  students: Map<string, StudentNet>;
}

/**
 * What every student really owes for a year (SRS FR-FN-01): the fee items of
 * their class, minus their awards (scholarships, bursaries) and the school's
 * sibling discount. Balances, statements, receipts, reminders, the parent
 * portal and the debt aging all read from here, so they always agree.
 */
@Injectable()
export class NetFeesService {
  constructor(private readonly tdb: TenantPrismaService) {}

  private get db() {
    return this.tdb.db;
  }

  async forYear(yearId: string): Promise<YearNet> {
    const [items, enrollments, sections, awards, policyRow] = await Promise.all([
      this.items(yearId),
      this.db.enrollment.findMany({ where: { academicYearId: yearId, status: 'active' }, select: { studentId: true, sectionId: true } }) as Promise<{ studentId: string; sectionId: string }[]>,
      this.db.section.findMany({ select: { id: true, classId: true } }) as Promise<{ id: string; classId: string }[]>,
      this.awards(yearId),
      this.db.siblingDiscount.findFirst({
        where: { academicYearId: yearId },
        select: { secondPercent: true, thirdPercent: true, feeItemIds: true, updatedByName: true, updatedAt: true },
      }) as Promise<{ secondPercent: number; thirdPercent: number; feeItemIds: string[]; updatedByName: string; updatedAt: Date } | null>,
    ]);
    const classOf = new Map(sections.map((s) => [s.id, s.classId]));
    const policy = policyRow
      ? { secondPercent: policyRow.secondPercent, thirdPercent: policyRow.thirdPercent, feeItemIds: policyRow.feeItemIds ?? [], updatedByName: policyRow.updatedByName, updatedAt: new Date(policyRow.updatedAt).toISOString() }
      : null;
    const enrolled = enrollments.filter((e) => classOf.has(e.sectionId));
    const feesOf = new Map(enrolled.map((e) => [e.studentId, feesForClass(items, classOf.get(e.sectionId)!)]));

    let ranks = new Map<string, { family: number; rank: number; size: number }>();
    if (enrolled.length > 1) {
      const ids = enrolled.map((e) => e.studentId);
      const [students, links] = await Promise.all([
        this.db.student.findMany({ where: { id: { in: ids } }, select: { id: true, matricule: true, guardianPhone: true } }) as Promise<{ id: string; matricule: string; guardianPhone: string | null }[]>,
        this.db.guardianLink.findMany({ where: { studentId: { in: ids } }, select: { studentId: true, userId: true } }) as Promise<{ studentId: string; userId: string }[]>,
      ]);
      ranks = familyRanks(
        students.map((s) => ({
          studentId: s.id,
          matricule: s.matricule,
          gross: (feesOf.get(s.id) ?? []).reduce((t, f) => t + f.amount, 0),
          guardianUserIds: links.filter((l) => l.studentId === s.id).map((l) => l.userId),
          guardianPhone: s.guardianPhone,
        })),
      );
    }

    const out = new Map<string, StudentNet>();
    for (const e of enrolled) {
      const rank = ranks.get(e.studentId);
      const percent = rank ? siblingPercent(rank.rank, policy) : 0;
      const net = applyReductions(feesOf.get(e.studentId)!, awards.get(e.studentId) ?? [], percent > 0 ? { percent, feeItemIds: policy!.feeItemIds } : null);
      out.set(e.studentId, { studentId: e.studentId, sectionId: e.sectionId, classId: classOf.get(e.sectionId)!, sibling: rank ? { ...rank, percent } : null, ...net });
    }
    return { items, policy, students: out };
  }

  /**
   * One student's net fees in a class. An actively enrolled student is
   * looked up in the year (with the sibling discount); one who has left keeps
   * their awards but no longer counts as a sibling.
   */
  async forStudent(yearId: string, studentId: string, classId: string): Promise<StudentNet & { items: FeeItemInput[] }> {
    const year = await this.forYear(yearId);
    const found = year.students.get(studentId);
    if (found && found.classId === classId) return { ...found, items: year.items };
    const awards = (await this.awards(yearId, studentId)).get(studentId) ?? [];
    const net = applyReductions(feesForClass(year.items, classId), awards, null);
    return { studentId, sectionId: found?.sectionId ?? '', classId, sibling: null, items: year.items, ...net };
  }

  private async items(yearId: string): Promise<FeeItemInput[]> {
    const rows = (await this.db.feeItem.findMany({
      where: { academicYearId: yearId },
      select: { id: true, name: true, amount: true, dueDate: true, classId: true },
    })) as { id: string; name: string; amount: number; dueDate: Date | null; classId: string | null }[];
    return rows.map((r) => ({ id: r.id, name: r.name, amount: r.amount, dueDate: r.dueDate ? formatDay(new Date(r.dueDate)) : null, classId: r.classId }));
  }

  /** Awards in force (not revoked), oldest first, by student. */
  private async awards(yearId: string, studentId?: string): Promise<Map<string, Award[]>> {
    const rows = (await this.db.feeReduction.findMany({
      where: { academicYearId: yearId, revokedAt: null, ...(studentId ? { studentId } : {}) },
      select: { id: true, studentId: true, label: true, mode: true, value: true, feeItemId: true, createdAt: true },
    })) as { id: string; studentId: string; label: string; mode: 'percent' | 'fixed'; value: number; feeItemId: string | null; createdAt: Date }[];
    rows.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    const out = new Map<string, Award[]>();
    for (const r of rows) out.set(r.studentId, [...(out.get(r.studentId) ?? []), { id: r.id, label: r.label, mode: r.mode, value: r.value, feeItemId: r.feeItemId }]);
    return out;
  }
}

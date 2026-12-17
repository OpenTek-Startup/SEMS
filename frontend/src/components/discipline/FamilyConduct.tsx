"use client";

import { useGetStudentConductQuery } from "@/lib/api/disciplineApi";
import { useActiveModules } from "@/lib/modules/useModules";
import { RecordList, SummaryLine } from "@/components/discipline/ConductPanel";

/**
 * A child's conduct record in the parent portal and the student's own page
 * (FR-AC-08: "discipline logs" on the parent dashboard). Shows what the
 * school shares with the family; nothing when the school does not use
 * Discipline.
 */
export default function FamilyConduct({ studentId }: { studentId: string }) {
  const modules = useActiveModules();
  const on = modules.codes.has("discipline");
  const conduct = useGetStudentConductQuery(studentId, { skip: !on });
  if (!on || !conduct.data) return null;
  const c = conduct.data;
  return (
    <section className="mt-4">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Conduct</h3>
      {c.summary && (c.records.length > 0 ? <SummaryLine summary={c.summary} /> : null)}
      <RecordList records={c.records.slice(0, 10)} />
      {c.records.length > 10 && <p className="mt-1 text-xs text-muted">The 10 most recent of {c.records.length} records.</p>}
    </section>
  );
}

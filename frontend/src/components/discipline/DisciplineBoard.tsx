"use client";

import Link from "next/link";
import { useState } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { DISCIPLINE_KINDS, DISCIPLINE_KIND_LABEL, pointsText, useGetDisciplineLogQuery, type DisciplineKind } from "@/lib/api/disciplineApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { formatDay } from "@/components/academic/academicUi";
import { KindBadge } from "@/components/discipline/ConductPanel";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";
const labelClass = "block text-xs font-medium text-muted";

/**
 * /discipline — the school's discipline log (FR-AC-08): students suspended
 * now or soon, and every record, newest first, filtered by kind and dates.
 * A teacher who only logs sees their own records. Records are added from
 * the student's page.
 */
export default function DisciplineBoard() {
  const modules = useActiveModules();
  const canView = useCan(PERMISSIONS.disciplineView);
  const canLog = useCan(PERMISSIONS.disciplineLog);
  const canManage = useCan(PERMISSIONS.disciplineManage);
  const allowed = canView || canLog || canManage;
  const on = modules.codes.has("discipline");
  const [kind, setKind] = useState<DisciplineKind | "">("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [voided, setVoided] = useState(false);
  const log = useGetDisciplineLogQuery({ kind, from, to, voided }, { skip: !on || !allowed });

  let blocked: string | null = null;
  if (!modules.isLoading && !on) blocked = "The Discipline module is not active for your school.";
  else if (!allowed) blocked = "You do not have permission to see discipline records.";

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <h1 className="text-2xl font-semibold">Discipline</h1>
        <p className="mt-1 text-sm text-muted">
          Commendations, infractions, sanctions and suspensions. To add a record, open the student from Students &amp; guardians.
        </p>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : (
          <>
            {log.data && log.data.view === "school" && (
              <section aria-labelledby="suspended-title" className="mt-6 rounded-xl border border-line bg-white p-5">
                <h2 id="suspended-title" className="font-semibold">
                  Suspended now or soon
                </h2>
                {log.data.suspended.length === 0 ? (
                  <p className="mt-2 text-sm text-muted">No student is suspended.</p>
                ) : (
                  <ul className="mt-2 space-y-1 text-sm">
                    {log.data.suspended.map((s) => (
                      <li key={s.recordId}>
                        <Link href={`/students/${s.student.id}`} className="font-semibold text-brand hover:underline">
                          {s.student.fullName}
                        </Link>{" "}
                        <span className="text-muted">({s.student.matricule})</span> · {s.now ? "away until" : `from ${formatDay(s.startsOn)} to`} {formatDay(s.endsOn)}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <section aria-labelledby="log-title" className="mt-6 rounded-xl border border-line bg-white p-5">
              <h2 id="log-title" className="font-semibold">
                {log.data?.view === "mine" ? "Records you logged" : "Discipline log"}
              </h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-4">
                <label className={labelClass}>
                  Kind
                  <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as DisciplineKind | "")}>
                    <option value="">All</option>
                    {DISCIPLINE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {DISCIPLINE_KIND_LABEL[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={labelClass}>
                  From
                  <input className={inputClass} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </label>
                <label className={labelClass}>
                  To
                  <input className={inputClass} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </label>
                <label className="flex items-end gap-2 pb-2 text-sm">
                  <input type="checkbox" checked={voided} onChange={(e) => setVoided(e.target.checked)} />
                  Show voided records
                </label>
              </div>
              {log.error && (
                <p role="alert" className="mt-3 text-sm text-err">
                  {apiErrorMessage(log.error)}
                </p>
              )}
              {log.isLoading && <p className="mt-3 text-sm text-muted">Loading…</p>}
              {log.data &&
                (log.data.records.length === 0 ? (
                  <p className="mt-3 text-sm text-muted">No record for these filters.</p>
                ) : (
                  <div className="mt-3 overflow-x-auto rounded-lg border border-line">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-line bg-ground text-xs uppercase tracking-wider text-muted">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Date</th>
                          <th className="px-3 py-2 font-semibold">Student</th>
                          <th className="px-3 py-2 font-semibold">Record</th>
                          <th className="px-3 py-2 text-right font-semibold">Points</th>
                          <th className="px-3 py-2 font-semibold">Recorded by</th>
                        </tr>
                      </thead>
                      <tbody>
                        {log.data.records.map((r) => (
                          <tr key={r.id} className={`border-b border-line align-top last:border-0 ${r.voided ? "opacity-60" : ""}`}>
                            <td className="whitespace-nowrap px-3 py-2">{formatDay(r.occurredOn)}</td>
                            <td className="px-3 py-2">
                              <Link href={`/students/${r.student.id}`} className="font-medium text-brand hover:underline">
                                {r.student.fullName}
                              </Link>
                              <span className="block text-xs text-muted">{r.student.matricule}</span>
                            </td>
                            <td className="px-3 py-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <KindBadge kind={r.kind} label={r.kindLabel} />
                                <span className={r.voided ? "line-through" : ""}>{r.category}</span>
                                {r.severityLabel && <span className="text-xs text-muted">{r.severityLabel}</span>}
                                {r.staffOnly && <span className="rounded-full bg-ground px-2 py-0.5 text-xs text-muted">Staff only</span>}
                              </div>
                              {r.kind === "suspension" && r.startsOn && r.endsOn && (
                                <span className="block text-xs">
                                  {formatDay(r.startsOn)} to {formatDay(r.endsOn)}
                                </span>
                              )}
                              {r.voided && <span className="block text-xs text-err">Voided: {r.voided.reason}</span>}
                            </td>
                            <td className={`px-3 py-2 text-right font-mono ${r.points < 0 ? "text-err" : r.points > 0 ? "text-ok" : "text-muted"}`}>{pointsText(r.points)}</td>
                            <td className="px-3 py-2 text-xs">{r.recordedBy}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
            </section>
          </>
        )}
      </main>
    </div>
  );
}

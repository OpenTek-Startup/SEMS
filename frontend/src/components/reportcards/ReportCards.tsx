"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetReportCardsQuery, type ReportCardData } from "@/lib/api/resultsApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { formatGpa, SECONDARY_GRADING, useTier, vocabulary } from "@/lib/tiers";

const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "" : v.toFixed(2));

/** "Northfield Bilingual College" -> "NBC". */
function initials(name: string): string {
  const words = name.split(/\s+/).filter((w) => /^[A-Za-zÀ-ÿ]/.test(w));
  return (words.length > 1 ? words.map((w) => w[0]) : [name.slice(0, 2)]).join("").slice(0, 3).toUpperCase();
}

/** "Sequence 1" -> "Seq 1", "Continuous Assessment" -> "CA", "Final Exam" -> "Exam", for the narrow columns. */
const shortName = (name: string) =>
  name
    .replace(/^Sequence\s*/i, "Seq ")
    .replace(/^Continuous Assessment/i, "CA")
    .replace(/^Final Exam/i, "Exam");

/** Who signs, by kind of school. */
const SIGNATURES = {
  primary: ["Class teacher", "Parent / guardian", "Head teacher"],
  secondary: ["Class teacher", "Parent / guardian", "Principal"],
  university: ["Head of Department", "Registrar", "Dean"],
} as const;

/**
 * /results/report-cards/[termId]/[sectionId] — the report cards of a class
 * for a term (mockup 12), one A4 page per student, ready to print. They come
 * from the published results; before publication they are marked
 * PROVISIONAL across the page so they are not taken for official ones.
 */
export default function ReportCards() {
  const { termId, sectionId } = useParams<{ termId: string; sectionId: string }>();
  const canSee = useCan(PERMISSIONS.reportCards);
  const modules = useActiveModules();
  const active = modules.codes.has("results");
  const cards = useGetReportCardsQuery({ termId, sectionId }, { skip: !canSee || !active });
  const [only, setOnly] = useState<string>("all");
  const { words } = useTier();

  let blocked: string | null = null;
  if (!canSee) blocked = `You do not have permission to print ${words.cards.toLowerCase()}.`;
  else if (!modules.isLoading && !active) blocked = "The Results module is not active for your school.";

  const list = cards.data ?? [];
  const shown = only === "all" ? list : list.filter((c) => c.result.student.studentId === only);
  const first = list[0];

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8 print:max-w-none print:p-0">
        <div className="print:hidden">
          <Link href="/results" className="text-sm font-medium text-brand hover:underline">
            ← Results
          </Link>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-sm text-muted">{words.cards}</p>
              <h1 className="mt-1 text-[28px] leading-tight font-semibold">
                {first ? `${first.section.label} · ${first.term.name}` : words.cards}
              </h1>
              {first && (
                <p className="mt-1 text-sm text-muted">
                  {list.length} {list.length === 1 ? words.learner.toLowerCase() : words.learners.toLowerCase()} · {first.year.name} ·{" "}
                  {first.published ? (
                    <span className="font-semibold text-ok">published results</span>
                  ) : (
                    <span className="font-semibold text-warn">not published: provisional</span>
                  )}
                </p>
              )}
            </div>
            {list.length > 0 && (
              <div className="flex flex-wrap items-end gap-3">
                <label className="block text-xs font-medium text-muted">
                  Print
                  <select
                    value={only}
                    onChange={(e) => setOnly(e.target.value)}
                    className="mt-1 h-10 w-56 rounded-lg border border-line bg-white px-2 text-sm text-ink outline-none focus:border-brand"
                  >
                    <option value="all">
                      Every {words.learner.toLowerCase()} ({list.length})
                    </option>
                    {list.map((c) => (
                      <option key={c.result.student.studentId} value={c.result.student.studentId}>
                        {c.result.student.fullName}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark"
                >
                  Print {shown.length === 1 ? "this one" : `${shown.length} ${words.cards.toLowerCase()}`}
                </button>
              </div>
            )}
          </div>
          {first && !first.published && (
            <p className="mt-4 rounded-lg bg-warn-bg p-3 text-sm text-warn">
              These results are not published yet, so each {words.card.toLowerCase()} is printed with a PROVISIONAL mark. Publish
              the results on the Results page to print the official ones.
            </p>
          )}
        </div>

        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : cards.isLoading || modules.isLoading ? (
          <p className="mt-6 text-sm text-muted">Preparing the {words.cards.toLowerCase()}…</p>
        ) : cards.error ? (
          <p role="alert" className="mt-6 text-sm text-err">
            {apiErrorMessage(cards.error)}
          </p>
        ) : list.length === 0 ? (
          <p className="mt-6 rounded-lg bg-ground p-4 text-sm text-muted">
            No {words.learner.toLowerCase()} in this {words.group.toLowerCase()} for this {words.period.toLowerCase()}.
          </p>
        ) : (
          <div className="mt-6 space-y-8 print:mt-0 print:space-y-0">
            {shown.map((c) => (
              <ReportCard key={c.result.student.studentId} card={c} />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

function Box({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-md border border-ink/25 px-3 py-2 ${className}`}>
      <p className="text-[10px] font-semibold tracking-wider text-muted uppercase">{label}</p>
      <div className="mt-0.5">{children}</div>
    </div>
  );
}

/** One A4 report card. */
export function ReportCard({ card }: { card: ReportCardData }) {
  const r = card.result;
  // The grading the results were computed with; older published copies are secondary.
  const g = card.grading ?? SECONDARY_GRADING;
  const words = vocabulary(g.tier);
  const weighted = g.weighting !== "equal";
  const columns = [...new Set(r.subjects.flatMap((l) => (l.marks ?? []).map((m) => m.name)))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
  const classAverageOf = (subjectId: string) => card.subjectStats.find((s) => s.subjectId === subjectId)?.classAverage ?? null;
  const printed = new Date().toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "numeric" });

  return (
    <article
      aria-label={`${words.card} of ${r.student.fullName}`}
      className="relative mx-auto w-full max-w-[210mm] overflow-hidden rounded-lg border border-line bg-white p-8 text-[13px] text-ink shadow-sm print:max-w-none print:break-after-page print:rounded-none print:border-0 print:p-0 print:shadow-none"
    >
      {!card.published && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center text-[88px] font-black tracking-widest text-err/10 select-none"
          style={{ transform: "rotate(-30deg)" }}
        >
          PROVISIONAL
        </div>
      )}

      <div className="grid grid-cols-2 text-center text-[10px] leading-tight font-semibold tracking-wide uppercase">
        <p>
          Republic of Cameroon
          <br />
          <span className="font-normal normal-case italic">Peace – Work – Fatherland</span>
        </p>
        <p>
          République du Cameroun
          <br />
          <span className="font-normal normal-case italic">Paix – Travail – Patrie</span>
        </p>
      </div>

      <div className="mt-4 flex items-center gap-4 border-y-2 border-ink py-3">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-brand-dark text-sm font-bold text-white print:border print:border-ink print:bg-white print:text-ink">
          {initials(card.school.name)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-lg leading-tight font-bold">{card.school.name}</p>
        </div>
        <div className="text-right">
          <p className="text-base font-bold tracking-wide uppercase">
            {card.term.name} {words.card.toLowerCase()}
          </p>
          <p className="text-xs text-muted">Academic year {card.year.name}</p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 print:grid-cols-4">
        <Box label={words.learner}>
          <p className="font-semibold">{r.student.fullName}</p>
        </Box>
        <Box label="Matricule">
          <p className="font-mono">{r.student.matricule}</p>
        </Box>
        <Box label={words.group}>
          <p className="font-semibold">
            {card.section.label} · {card.stats.size} {words.learners.toLowerCase()}
          </p>
        </Box>
        <Box label="Results">
          <p className="font-semibold">{card.published ? "Published" : "Provisional"}</p>
        </Box>
      </div>

      <table className="mt-4 w-full border-collapse text-left text-[12px]">
        <thead>
          <tr className="bg-ground print:bg-transparent">
            <th className="border border-ink/30 px-2 py-1.5 font-semibold">{words.subject}</th>
            {columns.map((name) => (
              <th key={name} className="border border-ink/30 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">
                {shortName(name)}
              </th>
            ))}
            <th className="border border-ink/30 px-1.5 py-1.5 text-right font-semibold">Average /{g.scale}</th>
            {weighted && <th className="border border-ink/30 px-1.5 py-1.5 text-right font-semibold">{words.weight ?? "Coef"}</th>}
            {g.gpa ? (
              <>
                <th className="border border-ink/30 px-1.5 py-1.5 text-center font-semibold">Grade</th>
                <th className="border border-ink/30 px-1.5 py-1.5 text-right font-semibold">Points</th>
              </>
            ) : (
              weighted && <th className="border border-ink/30 px-1.5 py-1.5 text-right font-semibold">Avg × coef</th>
            )}
            {g.ranking && <th className="border border-ink/30 px-1.5 py-1.5 text-right font-semibold">Rank</th>}
            <th className="border border-ink/30 px-1.5 py-1.5 text-right font-semibold">{g.tier === "university" ? "Group avg" : "Class avg"}</th>
            <th className="border border-ink/30 px-2 py-1.5 font-semibold">{words.teacher}</th>
            <th className="border border-ink/30 px-2 py-1.5 font-semibold">Remark</th>
          </tr>
        </thead>
        <tbody>
          {r.subjects.map((l) => (
            <tr key={l.subjectId}>
              <td className="border border-ink/30 px-2 py-1">{l.name}</td>
              {columns.map((name) => {
                const m = l.marks?.find((x) => x.name === name);
                return (
                  <td key={name} className="border border-ink/30 px-1.5 py-1 text-right font-mono">
                    {m ? (m.absent ? "ABS" : fmt(m.mark)) : ""}
                  </td>
                );
              })}
              <td className="border border-ink/30 px-1.5 py-1 text-right font-mono font-semibold">{fmt(l.average)}</td>
              {weighted && <td className="border border-ink/30 px-1.5 py-1 text-right">{l.coefficient}</td>}
              {g.gpa ? (
                <>
                  <td className="border border-ink/30 px-1.5 py-1 text-center font-semibold">{l.letter ?? ""}</td>
                  <td className="border border-ink/30 px-1.5 py-1 text-right font-mono">
                    {l.gradePoints === null || l.gradePoints === undefined ? "" : l.gradePoints.toFixed(2)}
                  </td>
                </>
              ) : (
                weighted && <td className="border border-ink/30 px-1.5 py-1 text-right font-mono">{fmt(l.points)}</td>
              )}
              {g.ranking && <td className="border border-ink/30 px-1.5 py-1 text-right">{l.rank ?? ""}</td>}
              <td className="border border-ink/30 px-1.5 py-1 text-right font-mono text-muted">{fmt(classAverageOf(l.subjectId))}</td>
              <td className="border border-ink/30 px-2 py-1 text-[11px]">{l.teacher ?? ""}</td>
              <td className="border border-ink/30 px-2 py-1 text-[11px]">{l.appreciation ?? ""}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td className="border border-ink/30 px-2 py-1">Totals</td>
            {columns.map((name) => (
              <td key={name} className="border border-ink/30" />
            ))}
            <td className="border border-ink/30" />
            {weighted && <td className="border border-ink/30 px-1.5 py-1 text-right">{r.totalCoefficient}</td>}
            {g.gpa ? (
              <td className="border border-ink/30 px-1.5 py-1 text-right" colSpan={2}>
                {r.credits ? `${r.credits.earned} of ${r.credits.attempted} credits earned` : ""}
              </td>
            ) : (
              weighted && <td className="border border-ink/30 px-1.5 py-1 text-right font-mono">{fmt(r.totalPoints)}</td>
            )}
            <td className="border border-ink/30" colSpan={g.ranking ? 4 : 3} />
          </tr>
        </tbody>
      </table>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 print:grid-cols-4">
        <Box label={`${words.period} average`} className="border-2 border-ink">
          <p className="text-2xl font-bold">
            {r.average !== null ? r.average.toFixed(2) : "—"}
            <span className="text-sm font-normal text-muted"> /{g.scale}</span>
          </p>
        </Box>
        {g.gpa ? (
          <Box label="GPA">
            <p className="text-2xl font-bold">
              {formatGpa(r.gpa)}
              <span className="text-sm font-normal text-muted"> / 4.00</span>
            </p>
            {r.credits && (
              <p className="text-[11px] text-muted">
                {r.credits.earned} of {r.credits.attempted} credits earned
              </p>
            )}
          </Box>
        ) : g.ranking ? (
          <Box label="Rank">
            <p className="text-2xl font-bold">
              {r.rank ?? "—"}
              <span className="text-sm font-normal text-muted"> of {card.stats.classified}</span>
            </p>
          </Box>
        ) : (
          <Box label="Classified">
            <p className="text-2xl font-bold">{card.stats.classified}</p>
          </Box>
        )}
        <Box label={g.tier === "university" ? "Group average" : "Class average"}>
          <p className="text-lg font-semibold">{fmt(card.stats.classAverage) || "—"}</p>
          <p className="text-[11px] text-muted">
            Highest {fmt(card.stats.highest) || "—"} · Lowest {fmt(card.stats.lowest) || "—"}
          </p>
        </Box>
        <Box label="Overall remark">
          <p className="text-lg font-semibold">{r.appreciation ?? "Not classified"}</p>
          <p className="text-[11px] text-muted">
            {g.tier === "university"
              ? r.passed
                ? `${words.period} validated (${g.passMark}/${g.scale} or above)`
                : `${words.period} not validated (below ${g.passMark}/${g.scale})`
              : r.passed
                ? `At or above the pass mark (${g.passMark})`
                : `Below the pass mark (${g.passMark})`}
          </p>
        </Box>
      </div>

      {card.attendance && (
        <Box label={`Attendance this ${words.period.toLowerCase()}`} className="mt-4">
          <p>
            Absences: <strong>{card.attendance.absent}</strong> · Excused absences: <strong>{card.attendance.excused}</strong> · Late
            arrivals: <strong>{card.attendance.late}</strong>
            <span className="text-muted"> · {card.attendance.days} registers</span>
          </p>
        </Box>
      )}

      <Box label={g.tier === "university" ? "Remarks of the jury" : "Class teacher’s comment"} className="mt-4">
        <div className="h-14" />
      </Box>

      <div className="mt-6 grid grid-cols-3 gap-6 text-center text-[11px] text-muted">
        {SIGNATURES[g.tier].map((who) => (
          <div key={who}>
            <div className="h-12 border-b border-ink/40" />
            <p className="mt-1">{who}</p>
          </div>
        ))}
      </div>

      <p className="mt-6 flex flex-wrap justify-between gap-2 border-t border-ink/20 pt-2 text-[10px] text-muted">
        <span>
          Printed by YESE on {printed}{" "}
          {card.published && card.publishedAt
            ? `from the results published on ${new Date(card.publishedAt).toLocaleDateString()}`
            : `· PROVISIONAL, not an official ${words.card.toLowerCase()}`}
        </span>
        <span>
          {r.student.matricule} · {card.term.name} {card.year.name}
        </span>
      </p>
    </article>
  );
}

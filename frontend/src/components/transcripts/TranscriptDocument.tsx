"use client";

import type { ReactNode } from "react";
import type { Transcript } from "@/lib/api/transcriptsApi";

const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
const num = (n: number | null, scale?: number) => (n === null ? "—" : `${n.toFixed(2)}${scale ? ` / ${scale}` : ""}`);

/**
 * A transcript laid out for an A4 page: the school, the student, then every
 * academic year with its terms, subjects, average, rank and decision, and
 * the totals. Only published results are on it.
 */
export default function TranscriptDocument({ t, number, children }: { t: Transcript; number?: string; children?: ReactNode }) {
  const g = t.grading;
  return (
    <article className="relative mt-6 rounded-lg border border-line bg-white p-8 text-[13px] text-ink shadow-sm print:mt-0 print:rounded-none print:border-0 print:p-0 print:shadow-none">
      <div className="flex items-start justify-between gap-4 border-b-2 border-ink pb-3">
        <div>
          <p className="text-lg leading-tight font-bold">{t.school.name}</p>
          <p className="text-xs text-muted">Official transcript of academic results</p>
        </div>
        <div className="text-right">
          <p className="text-base font-bold tracking-wide uppercase">Transcript</p>
          {number && <p className="font-mono text-sm">{number}</p>}
          <p className="text-xs text-muted">{day(t.asOf)}</p>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-[9rem_minmax(0,1fr)] gap-y-1">
        <dt className="text-muted">Student</dt>
        <dd className="font-semibold">{t.student.fullName}</dd>
        <dt className="text-muted">Matricule</dt>
        <dd className="font-mono">{t.student.matricule}</dd>
        {t.student.dateOfBirth && (
          <>
            <dt className="text-muted">Born</dt>
            <dd>
              {day(t.student.dateOfBirth)}
              {t.student.placeOfBirth ? `, ${t.student.placeOfBirth}` : ""}
            </dd>
          </>
        )}
      </dl>

      {t.years.length === 0 && <p className="mt-6 text-sm text-muted">No published results yet.</p>}

      {t.years.map((y) => (
        <section key={y.year.id} className="mt-6 break-inside-avoid">
          <h3 className="border-b border-ink/40 pb-1 text-sm font-bold">
            {y.year.name} · {y.section}
          </h3>
          <table className="mt-2 w-full text-left">
            <thead className="text-[11px] tracking-wider text-muted uppercase">
              <tr>
                <th className="py-1 font-semibold">{g.gpa ? "Course" : "Subject"}</th>
                <th className="py-1 text-right font-semibold">{g.gpa ? "Credits" : "Coef."}</th>
                <th className="py-1 text-right font-semibold">Average</th>
                {g.gpa && <th className="py-1 text-right font-semibold">Grade</th>}
                <th className="py-1 text-right font-semibold">Result</th>
              </tr>
            </thead>
            <tbody>
              {y.subjects.map((s) => (
                <tr key={s.subjectId} className="border-t border-ink/10">
                  <td className="py-1">{s.name}</td>
                  <td className="py-1 text-right">{s.coefficient}</td>
                  <td className="py-1 text-right font-mono">{num(s.average)}</td>
                  {g.gpa && <td className="py-1 text-right">{s.letter ?? "—"}</td>}
                  <td className="py-1 text-right">{s.passed === null ? "—" : s.passed ? "Passed" : "Not passed"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted">
            {y.terms.map((x) => `${x.name}: ${num(x.average)}${x.rank ? ` (rank ${x.rank})` : ""}`).join(" · ")}
          </p>
          <p className="mt-1 font-semibold">
            Year average {num(y.average, g.scale)}
            {y.rank ? ` · rank ${y.rank} of ${y.classSize}` : ""}
            {g.gpa && y.gpa !== null ? ` · GPA ${y.gpa.toFixed(2)}` : ""}
            {y.credits ? ` · ${y.credits.earned} of ${y.credits.attempted} credits` : ""}
            {y.decision ? ` · ${y.decision === "promoted" ? "Promoted" : "To repeat"}` : ""}
          </p>
        </section>
      ))}

      {t.years.length > 0 && (
        <div className="mt-6 border-t-2 border-ink pt-2 font-bold">
          Overall: average of the years {num(t.totals.average, g.scale)}
          {t.totals.cgpa !== null ? ` · cumulative GPA ${t.totals.cgpa.toFixed(2)}` : ""}
          {t.totals.credits ? ` · ${t.totals.credits.earned} credits earned` : ""}
        </div>
      )}
      <p className="mt-3 text-[11px] text-muted">
        Averages are out of {g.scale}; the pass mark is {g.passMark}. Only results published by the school are shown.
      </p>
      {children}
    </article>
  );
}

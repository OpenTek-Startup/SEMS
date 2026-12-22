"use client";

import Link from "next/link";
import { useState } from "react";
import FigureStrip from "@/components/ui/FigureStrip";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { francs } from "@/lib/api/financeApi";
import { useGetChildrenHomeworkQuery } from "@/lib/api/homeworkApi";
import { useGetChildrenQuery, type Child } from "@/lib/api/portalApi";
import { useModuleActive } from "@/lib/modules/useModules";
import { WorkCards } from "@/components/homework/WorkCards";
import MobileMoneyPay from "@/components/finance/MobileMoneyPay";
import MomoHistory from "@/components/finance/MomoHistory";
import FamilyConduct from "@/components/discipline/FamilyConduct";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { formatGpa, vocabulary } from "@/lib/tiers";

const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toFixed(2));

/**
 * /my-children — the parent portal (FR-CM-05). A guardian sees each linked
 * child: published results term by term (with the report card), attendance
 * this year and school fees. Nothing in progress is shown: only what the
 * school has published.
 */
export default function MyChildren() {
  const canSee = useCan(PERMISSIONS.portalView);
  const children = useGetChildrenQuery(undefined, { skip: !canSee });

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
        <p className="text-sm text-muted">Parent portal</p>
        <h1 className="mt-1 text-[24px] leading-tight font-semibold">My children</h1>
        {!canSee ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            This page is for parents and guardians.
          </p>
        ) : children.isLoading ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : children.error ? (
          <p role="alert" className="mt-4 text-sm text-err">
            {apiErrorMessage(children.error)}
          </p>
        ) : (children.data ?? []).length === 0 ? (
          <p className="mt-4 rounded-lg bg-ground p-4 text-sm text-muted">
            No child is linked to your account yet. Ask the school to link your children to your email address.
          </p>
        ) : (
          <Family list={children.data!} />
        )}
      </main>
    </div>
  );
}

/**
 * The children, one at a time when there are several (a row of names to
 * switch), and on a phone a bar at the bottom to jump to each part.
 */
function Family({ list }: { list: Child[] }) {
  const [picked, setPicked] = useState(list[0]?.student.id ?? "");
  const child = list.find((c) => c.student.id === picked) ?? list[0];
  return (
    <div className="pb-16 md:pb-0">
      {list.length > 1 && (
        <div role="tablist" aria-label="Your children" className="mt-4 flex gap-2 overflow-x-auto">
          {list.map((c) => (
            <button
              key={c.student.id}
              type="button"
              role="tab"
              aria-selected={c.student.id === child.student.id}
              onClick={() => setPicked(c.student.id)}
              className={`h-9 shrink-0 rounded-md border px-3.5 text-sm whitespace-nowrap ${
                c.student.id === child.student.id
                  ? "border-nav bg-nav font-semibold text-white"
                  : "border-line bg-white text-ink hover:bg-ground"
              }`}
            >
              {c.student.fullName}
            </button>
          ))}
        </div>
      )}
      <div className="mt-4 space-y-5">
        <ChildCard key={child.student.id} child={child} />
        <ChildrenHomework only={child.student.id} />
      </div>
      <nav
        aria-label="Portal sections"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-line bg-white text-center text-xs md:hidden"
      >
        {[
          { href: "#top", label: "Home" },
          { href: "#results", label: "Results" },
          { href: "#fees", label: "Fees" },
          { href: "#homework", label: "Homework" },
        ].map((l) => (
          <a key={l.href} href={l.href} className="py-3 font-medium text-muted active:bg-ground">
            {l.label}
          </a>
        ))}
      </nav>
    </div>
  );
}

/** Each child's homework (module "homework"), read only. */
function ChildrenHomework({ only }: { only?: string }) {
  const active = useModuleActive("homework");
  const work = useGetChildrenHomeworkQuery(undefined, { skip: !active });
  if (!active || !work.data || work.data.length === 0) return null;
  return (
    <>
      {work.data
        .filter((c) => !only || c.student.id === only)
        .map((c) => (
        <section
          key={c.student.id}
          id="homework"
          aria-label={`Homework of ${c.student.fullName}`}
          className="scroll-mt-4 rounded-xl border border-line bg-white p-5"
        >
          <h2 className="text-[17px] font-semibold">Homework</h2>
          <WorkCards work={c.work} canAnswer={false} />
        </section>
      ))}
    </>
  );
}

/** One child (or, in the student portal, the student): results, attendance, fees. */
export function ChildCard({ child: c, reportHref }: { child: Child; reportHref?: (termId: string) => string }) {
  const tier = c.results?.find((t) => t.grading)?.grading?.tier ?? "secondary";
  const words = vocabulary(tier);
  const gpa = c.results?.some((t) => t.grading?.gpa) ?? false;
  const ranks = c.results?.some((t) => t.grading?.ranking ?? true) ?? true;
  return (
    <article id="top" aria-label={c.student.fullName} className="scroll-mt-4 rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-[20px] leading-tight font-semibold">{c.student.fullName}</h2>
          <p className="mt-0.5 text-sm text-muted">
            <span className="font-mono">{c.student.matricule}</span>
            {c.section ? ` · ${c.section.label}` : ` · not in a ${words.group.toLowerCase()} this year`}
            {c.year && ` · ${c.year.name}`}
          </p>
        </div>
        {c.relationship && <span className="rounded bg-ground px-1.5 py-0.5 text-xs text-muted">You: {c.relationship}</span>}
      </div>
      <ChildFigures child={c} />

      <div className="mt-4 grid gap-4 md:grid-cols-3">
        {c.results !== null && (
          <section id="results" className="scroll-mt-4 md:col-span-2">
            <h3 className="text-xs font-semibold text-muted">Results</h3>
            {c.results.length === 0 ? (
              <p className="mt-2 text-sm text-muted">No results published yet this year.</p>
            ) : (
              <div className="mt-2 overflow-x-auto rounded-lg border border-line">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line bg-ground text-xs text-muted">
                    <tr>
                      <th className="px-3 py-2 font-semibold">{words.period}</th>
                      <th className="px-3 py-2 text-right font-semibold">Average</th>
                      {gpa && <th className="px-3 py-2 text-right font-semibold">GPA</th>}
                      {ranks && <th className="px-3 py-2 text-right font-semibold">Rank</th>}
                      <th className="px-3 py-2 font-semibold">Remark</th>
                      <th className="px-3 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {c.results.map((t) => (
                      <tr key={t.termId} className="border-b border-line last:border-0">
                        <td className="px-3 py-1.5 font-medium">{t.name}</td>
                        <td className={`px-3 py-1.5 text-right font-mono font-semibold ${t.passed ? "" : "text-err"}`}>
                          {fmt(t.average)}
                          <span className="font-normal text-muted"> /{t.grading?.scale ?? 20}</span>
                        </td>
                        {gpa && <td className="px-3 py-1.5 text-right font-mono">{formatGpa(t.gpa)}</td>}
                        {ranks && (
                          <td className="px-3 py-1.5 text-right font-mono">{t.rank ? `${t.rank} / ${t.classified}` : "—"}</td>
                        )}
                        <td className="px-3 py-1.5 text-xs">{t.appreciation ?? "Not classified"}</td>
                        <td className="px-3 py-1.5 text-right">
                          <Link
                            href={reportHref ? reportHref(t.termId) : `/my-children/${c.student.id}/report-card/${t.termId}`}
                            className="text-xs font-semibold text-brand hover:underline"
                          >
                            {words.card}
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <div className="space-y-4">
          {c.attendance && (
            <section>
              <h3 className="text-xs font-semibold text-muted">Attendance this year</h3>
              {c.attendance.days === 0 ? (
                <p className="mt-2 text-sm text-muted">No register yet.</p>
              ) : (
                <p className="mt-2 text-sm">
                  <strong className={c.attendance.absent > 0 ? "text-err" : ""}>{c.attendance.absent}</strong> absent ·{" "}
                  {c.attendance.excused} excused · {c.attendance.late} late
                  <span className="block text-xs text-muted">
                    {c.attendance.rate}% present over {c.attendance.days} school days
                  </span>
                </p>
              )}
            </section>
          )}
          {c.fees && (
            <section id="fees" className="scroll-mt-4">
              <h3 className="text-xs font-semibold text-muted">School fees</h3>
              {(c.fees.reductions ?? []).length > 0 && (
                <ul className="mt-2 space-y-0.5 text-xs text-ok">
                  {c.fees.reductions!.map((r) => (
                    <li key={r.label} className="flex justify-between gap-2">
                      <span>{r.label}</span>
                      <span className="font-mono">− {francs(r.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {(c.fees.credit ?? 0) > 0 && (
                <p className="mt-2 text-xs text-warn">{francs(c.fees.credit)} paid beyond what is now due: ask the finance office about a refund.</p>
              )}
              {c.fees.due === 0 ? (
                <p className="mt-2 text-sm text-muted">Nothing due this year.</p>
              ) : (
                <>
                  <p className="mt-2 text-sm">
                    <strong className={c.fees.overdue > 0 ? "text-err" : c.fees.balance === 0 ? "text-ok" : ""}>
                      {c.fees.balance === 0 ? "Paid up" : `${francs(c.fees.balance)} still owed`}
                    </strong>
                    <span className="block text-xs text-muted">
                      {francs(c.fees.paid)} paid of {francs(c.fees.due)}
                      {c.fees.overdue > 0 && ` · ${francs(c.fees.overdue)} overdue`}
                    </span>
                  </p>
                  {c.fees.payments.length > 0 && (
                    <ul className="mt-2 space-y-0.5 text-xs">
                      {c.fees.payments.map((p) => (
                        <li key={p.receiptNumber} className="flex justify-between gap-2">
                          <span className="font-mono text-muted">
                            {p.receiptNumber} · {p.paidOn}
                          </span>
                          <span className="font-mono">{francs(p.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {c.fees.balance > 0 && <MobileMoneyPay studentId={c.student.id} />}
                  <MomoHistory studentId={c.student.id} />
                </>
              )}
            </section>
          )}
          {!c.attendance && !c.fees && c.results === null && <p className="text-sm text-muted">The school shares nothing more yet.</p>}
        </div>
      </div>
      <FamilyConduct studentId={c.student.id} />
    </article>
  );
}

/** Three figures at the top of a child's page: latest average, attendance, fees owed. */
function ChildFigures({ child: c }: { child: Child }) {
  const last = c.results && c.results.length > 0 ? c.results[c.results.length - 1] : null;
  const items: { label: string; value: string; note?: string; alert?: boolean }[] = [];
  if (last)
    items.push({
      label: `Average, ${last.name}`,
      value: `${fmt(last.average)} /${last.grading?.scale ?? 20}`,
      note: last.rank ? `Rank ${last.rank} of ${last.classified}` : (last.appreciation ?? undefined),
      alert: !last.passed,
    });
  if (c.attendance && c.attendance.days > 0)
    items.push({ label: "Present", value: `${c.attendance.rate}%`, note: `${c.attendance.absent} absent this year`, alert: c.attendance.absent > 0 && c.attendance.rate < 90 });
  if (c.fees && c.fees.due > 0)
    items.push({
      label: "Fees owed",
      value: c.fees.balance === 0 ? "Paid up" : francs(c.fees.balance),
      note: c.fees.overdue > 0 ? `${francs(c.fees.overdue)} overdue` : `${francs(c.fees.paid)} paid`,
      alert: c.fees.overdue > 0,
    });
  if (items.length === 0) return null;
  return <FigureStrip items={items} className="mt-4" />;
}

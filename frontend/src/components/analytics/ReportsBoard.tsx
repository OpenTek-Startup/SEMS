"use client";

import { useState } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetSectionsQuery } from "@/lib/api/academicApi";
import {
  csvQuery,
  useDownloadReportCsvMutation,
  useGetAgingReportQuery,
  useGetBalanceSheetQuery,
  useGetCashierReportQuery,
  type AgingKey,
  type Period,
} from "@/lib/api/analyticsApi";
import { francs } from "@/lib/api/financeApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { Field, Notice, formatDay, smallButton, type Message } from "@/components/academic/academicUi";

const selectClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";
const isoToday = () => new Date().toISOString().slice(0, 10);

const BUCKET_TONE: Record<AgingKey, string> = {
  current: "bg-ok",
  days1to30: "bg-brand",
  days31to60: "bg-warn",
  days61to90: "bg-err/70",
  over90: "bg-err",
};

type Tab = "cashier" | "aging" | "sheet";

/**
 * /reports — financial reports (module "analytics", SRS FR-FN-06), always live.
 * Cashier day: fee receipts and shop sales by cashier and method.
 * Fee aging: what each student still owes, by how late it is.
 * Revenue and expenditure: fees and shop takings against expenses, by day, week or month.
 */
export default function ReportsBoard() {
  const modules = useActiveModules();
  const active = modules.codes.has("analytics");
  const canView = useCan(PERMISSIONS.analyticsView);
  const [tab, setTab] = useState<Tab>("cashier");

  let blocked: string | null = null;
  if (!canView) blocked = "You do not have permission to see the financial reports.";
  else if (!modules.isLoading && !active) blocked = "The Financial reports module is not active for your school.";

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8 print:p-0">
        <p className="text-sm text-muted print:hidden">Finance</p>
        <h1 className="mt-1 text-[28px] leading-tight font-semibold">Financial reports</h1>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : (
          <>
            <div role="tablist" aria-label="Reports" className="mt-5 flex gap-1 border-b border-line print:hidden">
              {(
                [
                  { id: "cashier", label: "Cashier day" },
                  { id: "aging", label: "Fee aging" },
                  { id: "sheet", label: "Revenue & expenditure" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
                    tab === t.id ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div role="tabpanel" className="mt-5">
              {tab === "cashier" && <CashierTab />}
              {tab === "aging" && <AgingTab />}
              {tab === "sheet" && <SheetTab />}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function Failure({ error }: { error: unknown }) {
  return (
    <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
      {apiErrorMessage(error)}
    </p>
  );
}

function useCsv() {
  const [download, { isLoading }] = useDownloadReportCsvMutation();
  const [message, setMessage] = useState<Message>(null);
  async function save(path: string, filename: string) {
    setMessage(null);
    try {
      const text = await download(path).unwrap();
      const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }
  return { save, isLoading, message };
}

// ------------------------------------------------------------- cashier

function CashierTab() {
  const [from, setFrom] = useState(isoToday());
  const [to, setTo] = useState(isoToday());
  const report = useGetCashierReportQuery({ from, to }, { skip: !from || !to, pollingInterval: 60_000 });

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <Field label="From" type="date" value={from} onChange={setFrom} />
        <Field label="To" type="date" value={to} onChange={setTo} />
        <button type="button" onClick={() => window.print()} className={smallButton}>
          Print
        </button>
      </div>
      {report.isLoading ? (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      ) : report.error || !report.data ? (
        <Failure error={report.error} />
      ) : (
        <>
          <p className="mt-4 text-sm text-muted">
            {from === to ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`} · updated every minute
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-line bg-white p-4">
              <p className="text-xs text-muted">Taken in</p>
              <p className="mt-1 text-2xl font-semibold">{francs(report.data.total)}</p>
            </div>
            {report.data.byMethod.map((m) => (
              <div key={m.method} className="rounded-xl border border-line bg-white p-4">
                <p className="text-xs text-muted">{m.name}</p>
                <p className="mt-1 text-2xl font-semibold">{francs(m.amount)}</p>
              </div>
            ))}
          </div>
          {report.data.cashiers.length === 0 ? (
            <p className="mt-4 text-sm text-muted">Nothing taken in.</p>
          ) : (
            <>
              <div className="mt-4 overflow-x-auto rounded-xl border border-line bg-white">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="bg-ground text-left text-xs uppercase tracking-wide text-muted">
                      <th className="px-3 py-2">Cashier</th>
                      <th className="px-3 py-2 text-right">Receipts</th>
                      <th className="px-3 py-2 text-right">Fees</th>
                      <th className="px-3 py-2 text-right">Shop</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      <th className="px-3 py-2 text-right">Voided</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.data.cashiers.map((c) => (
                      <tr key={c.cashier} className="border-t border-line">
                        <td className="px-3 py-2 font-medium">{c.cashier}</td>
                        <td className="px-3 py-2 text-right">{c.count}</td>
                        <td className="px-3 py-2 text-right">{francs(c.fees)}</td>
                        <td className="px-3 py-2 text-right">{francs(c.shop)}</td>
                        <td className="px-3 py-2 text-right font-semibold">{francs(c.total)}</td>
                        <td className="px-3 py-2 text-right">{c.voided}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <h2 className="mt-6 text-lg font-semibold">Every receipt</h2>
              <ul className="mt-2 divide-y divide-line rounded-xl border border-line bg-white text-sm">
                {report.data.entries.map((e) => (
                  <li key={`${e.kind}:${e.number}`} className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2 ${e.voided ? "text-muted line-through" : ""}`}>
                    <span>
                      <span className="font-mono text-xs">{e.number}</span> · {e.kind === "fee" ? "Fees" : "Shop"}
                      {e.from ? ` · ${e.from}` : ""}
                      <span className="block text-xs text-muted">
                        {formatDay(e.day)} {new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {e.cashier} · {e.methodName}
                      </span>
                    </span>
                    <span className="font-semibold">{francs(e.amount)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

// --------------------------------------------------------------- aging

function AgingTab() {
  const sections = useGetSectionsQuery();
  const [sectionId, setSectionId] = useState("");
  const report = useGetAgingReportQuery({ sectionId: sectionId || undefined });
  const csv = useCsv();
  const owed = report.data?.totals.owed || 1;
  const buckets = report.data?.buckets ?? [];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <label className="block w-56 text-xs font-medium text-muted">
          Class
          <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className={selectClass}>
            <option value="">Every class</option>
            {(sections.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={csv.isLoading}
            onClick={() => void csv.save(`aging.csv?${csvQuery({ sectionId: sectionId || undefined })}`, `fee-aging-${isoToday()}.csv`)}
            className={smallButton}
          >
            Download CSV
          </button>
          <button type="button" onClick={() => window.print()} className={smallButton}>
            Print
          </button>
        </div>
      </div>
      <Notice message={csv.message} />
      {report.isLoading ? (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      ) : report.error || !report.data ? (
        <Failure error={report.error} />
      ) : (
        <>
          <p className="mt-4 text-sm text-muted">
            {report.data.year.name} · as of {formatDay(report.data.today)} · {report.data.totals.students} student{report.data.totals.students === 1 ? "" : "s"} owe{" "}
            {francs(report.data.totals.owed)}, of which {francs(report.data.totals.late)} is late
          </p>
          {report.data.totals.owed > 0 && (
            <div className="mt-3 flex h-4 overflow-hidden rounded-full bg-ground" aria-hidden>
              {report.data.buckets
                .filter((b) => b.amount > 0)
                .map((b) => (
                  <div key={b.key} className={BUCKET_TONE[b.key]} style={{ width: `${(b.amount / owed) * 100}%` }} title={`${b.name}: ${francs(b.amount)}`} />
                ))}
            </div>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {report.data.buckets.map((b) => (
              <div key={b.key} className="rounded-xl border border-line bg-white p-3">
                <p className="flex items-center gap-2 text-xs text-muted">
                  <span className={`inline-block h-2.5 w-2.5 rounded-full ${BUCKET_TONE[b.key]}`} />
                  {b.name}
                </p>
                <p className="mt-1 text-lg font-semibold">{francs(b.amount)}</p>
              </div>
            ))}
          </div>
          {report.data.students.length === 0 ? (
            <p className="mt-4 text-sm text-muted">Nobody owes anything.</p>
          ) : (
            <div className="mt-4 overflow-x-auto rounded-xl border border-line bg-white">
              <table className="w-full min-w-[860px] text-sm">
                <thead>
                  <tr className="bg-ground text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-3 py-2">Student</th>
                    <th className="px-3 py-2">Class</th>
                    {report.data.buckets.map((b) => (
                      <th key={b.key} className="px-3 py-2 text-right">
                        {b.name}
                      </th>
                    ))}
                    <th className="px-3 py-2 text-right">Owed</th>
                  </tr>
                </thead>
                <tbody>
                  {report.data.students.map((l) => (
                    <tr key={l.student.id} className="border-t border-line">
                      <td className="px-3 py-2">
                        <span className="font-medium">{l.student.fullName}</span>
                        <span className="block text-xs text-muted">{l.student.matricule}</span>
                      </td>
                      <td className="px-3 py-2">{l.section.label}</td>
                      {buckets.map((b) => (
                        <td key={b.key} className={`px-3 py-2 text-right ${l.aging[b.key] > 0 && b.key !== "current" ? "font-semibold" : "text-muted"}`}>
                          {l.aging[b.key] > 0 ? francs(l.aging[b.key]) : "—"}
                        </td>
                      ))}
                      <td className="px-3 py-2 text-right font-semibold">{francs(l.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// --------------------------------------------------------------- sheet

function SheetTab() {
  const [period, setPeriod] = useState<Period>("month");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(isoToday());
  const sheet = useGetBalanceSheetQuery({ from: from || undefined, to: to || undefined, period });
  const csv = useCsv();
  const label = (start: string) =>
    period === "month"
      ? new Date(`${start}T00:00:00Z`).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" })
      : period === "week"
        ? `Week of ${formatDay(start)}`
        : formatDay(start);
  const peak = Math.max(1, ...(sheet.data?.rows ?? []).flatMap((r) => [r.income, r.expenses]));

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block w-36 text-xs font-medium text-muted">
            By
            <select value={period} onChange={(e) => setPeriod(e.target.value as Period)} className={selectClass}>
              <option value="day">Day</option>
              <option value="week">Week</option>
              <option value="month">Month</option>
            </select>
          </label>
          <Field label="From (start of the year if empty)" type="date" value={from} onChange={setFrom} required={false} width="w-60" />
          <Field label="To" type="date" value={to} onChange={setTo} />
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={csv.isLoading}
            onClick={() =>
              void csv.save(`balance-sheet.csv?${csvQuery({ from: from || undefined, to: to || undefined, period })}`, `revenue-expenditure-${period}-${isoToday()}.csv`)
            }
            className={smallButton}
          >
            Download CSV
          </button>
          <button type="button" onClick={() => window.print()} className={smallButton}>
            Print
          </button>
        </div>
      </div>
      <Notice message={csv.message} />
      {sheet.isLoading ? (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      ) : sheet.error || !sheet.data ? (
        <Failure error={sheet.error} />
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-line bg-white p-4">
              <p className="text-xs text-muted">Revenue</p>
              <p className="mt-1 text-2xl font-semibold">{francs(sheet.data.totals.income)}</p>
              <p className="text-xs text-muted">
                {francs(sheet.data.totals.fees)} fees · {francs(sheet.data.totals.shop)} shop
              </p>
            </div>
            <div className="rounded-xl border border-line bg-white p-4">
              <p className="text-xs text-muted">Expenditure</p>
              <p className="mt-1 text-2xl font-semibold">{francs(sheet.data.totals.expenses)}</p>
            </div>
            <div className="rounded-xl border border-line bg-white p-4">
              <p className="text-xs text-muted">Balance</p>
              <p className={`mt-1 text-2xl font-semibold ${sheet.data.totals.net < 0 ? "text-err" : "text-ok"}`}>{francs(sheet.data.totals.net)}</p>
              <p className="text-xs text-muted">
                {formatDay(sheet.data.from)} – {formatDay(sheet.data.to)}
              </p>
            </div>
          </div>
          <div className="mt-4 overflow-x-auto rounded-xl border border-line bg-white">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="bg-ground text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-3 py-2">{period === "month" ? "Month" : period === "week" ? "Week" : "Day"}</th>
                  <th className="w-56 px-3 py-2">Revenue / expenditure</th>
                  <th className="px-3 py-2 text-right">Fees</th>
                  <th className="px-3 py-2 text-right">Shop</th>
                  <th className="px-3 py-2 text-right">Expenditure</th>
                  <th className="px-3 py-2 text-right">Net</th>
                  <th className="px-3 py-2 text-right">Running</th>
                </tr>
              </thead>
              <tbody>
                {sheet.data.rows.map((r) => (
                  <tr key={r.start} className="border-t border-line">
                    <td className="px-3 py-2 whitespace-nowrap">{label(r.start)}</td>
                    <td className="px-3 py-2">
                      <div className="h-2 rounded-full bg-ok" style={{ width: `${(r.income / peak) * 100}%` }} title={`Revenue ${francs(r.income)}`} />
                      <div className="mt-1 h-2 rounded-full bg-err" style={{ width: `${(r.expenses / peak) * 100}%` }} title={`Expenditure ${francs(r.expenses)}`} />
                    </td>
                    <td className="px-3 py-2 text-right">{francs(r.fees)}</td>
                    <td className="px-3 py-2 text-right">{francs(r.shop)}</td>
                    <td className="px-3 py-2 text-right">{francs(r.expenses)}</td>
                    <td className={`px-3 py-2 text-right font-semibold ${r.net < 0 ? "text-err" : ""}`}>{francs(r.net)}</td>
                    <td className={`px-3 py-2 text-right ${r.cumulative < 0 ? "text-err" : "text-muted"}`}>{francs(r.cumulative)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">Green: fees received and shop takings. Red: expenses paid. Voided receipts, sales and expenses are left out.</p>
        </>
      )}
    </div>
  );
}

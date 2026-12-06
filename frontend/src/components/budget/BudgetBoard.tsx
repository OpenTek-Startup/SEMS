"use client";

import { useState, type FormEvent } from "react";
import { apiErrorCode, apiErrorMessage } from "@/lib/api/baseApi";
import {
  useGetBudgetQuery,
  useGetExpensesQuery,
  useRecordExpenseMutation,
  useRemoveBudgetLineMutation,
  useSaveBudgetLineMutation,
  useVoidExpenseMutation,
  type AlertLevel,
  type BudgetLine,
  type BudgetOverview,
  type ExpenseCategory,
  type Standing,
} from "@/lib/api/budgetApi";
import { francs } from "@/lib/api/financeApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { Field, Notice, dangerButton, formatDay, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const selectClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";

const CATEGORIES: { value: ExpenseCategory; label: string }[] = [
  { value: "utilities", label: "Utilities" },
  { value: "supplies", label: "Supplies" },
  { value: "maintenance", label: "Maintenance" },
  { value: "transport", label: "Transport" },
  { value: "events", label: "Events" },
  { value: "equipment", label: "Equipment" },
  { value: "services", label: "Services" },
  { value: "other", label: "Other" },
];

const BAR: Record<AlertLevel, string> = { ok: "bg-brand", warning: "bg-warn", overdrawn: "bg-err" };
const TEXT: Record<AlertLevel, string> = { ok: "text-muted", warning: "text-warn", overdrawn: "text-err" };

type Tab = "budget" | "expenses";

/**
 * /budget — budgets and expenses (module "budget", SRS FR-FN-04).
 * Budget: each department's approved amount per category, what is spent,
 * and the alerts (80% spent, or over budget). Expenses: record what was
 * paid; an expense that would overdraw a line needs an approver and a reason.
 */
export default function BudgetBoard() {
  const modules = useActiveModules();
  const active = modules.codes.has("budget");
  const canView = useCan(PERMISSIONS.budgetView);
  const budget = useGetBudgetQuery(undefined, { skip: !active || !canView });
  const [tab, setTab] = useState<Tab>("budget");

  let blocked: string | null = null;
  if (!canView) blocked = "You do not have permission to see the budget.";
  else if (!modules.isLoading && !active) blocked = "The Budget module is not active for your school.";

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
        <p className="text-sm text-muted">Finance{budget.data ? ` · ${budget.data.year.name}` : ""}</p>
        <h1 className="mt-1 text-[28px] leading-tight font-semibold">Budget &amp; expenses</h1>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : budget.isLoading ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : budget.error || !budget.data ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {apiErrorMessage(budget.error)}
          </p>
        ) : (
          <>
            <Totals data={budget.data} />
            <div role="tablist" aria-label="Budget" className="mt-6 flex gap-1 border-b border-line">
              {(
                [
                  { id: "budget", label: "Budget lines" },
                  { id: "expenses", label: "Expenses" },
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
              {tab === "budget" ? <LinesTab data={budget.data} /> : <ExpensesTab data={budget.data} />}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function Meter({ s }: { s: Standing }) {
  return (
    <div>
      <div className="h-2 overflow-hidden rounded-full bg-ground">
        <div className={`h-full ${BAR[s.level]}`} style={{ width: `${Math.min(s.percent ?? (s.spent > 0 ? 100 : 0), 100)}%` }} />
      </div>
      <p className={`mt-1 text-xs ${TEXT[s.level]}`}>
        {s.percent === null ? "No budget" : `${s.percent}% spent`}
        {s.level === "overdrawn" ? ` · over by ${francs(-s.remaining)}` : ` · ${francs(s.remaining)} left`}
      </p>
    </div>
  );
}

function Totals({ data }: { data: BudgetOverview }) {
  return (
    <div className="mt-5 space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-line bg-white p-4">
          <p className="text-xs text-muted">Approved budget</p>
          <p className="mt-1 text-2xl font-semibold">{francs(data.totals.budget)}</p>
        </div>
        <div className="rounded-xl border border-line bg-white p-4">
          <p className="text-xs text-muted">Spent</p>
          <p className="mt-1 text-2xl font-semibold">{francs(data.totals.spent)}</p>
          <Meter s={data.totals} />
        </div>
        <div className="rounded-xl border border-line bg-white p-4">
          <p className="text-xs text-muted">Alerts</p>
          <p className="mt-1 text-2xl font-semibold">{data.alerts.length}</p>
          <p className="text-xs text-muted">
            {data.alerts.filter((a) => a.level === "overdrawn").length} over budget · {data.alerts.filter((a) => a.level === "warning").length} at 80% or more
          </p>
        </div>
      </div>
      {data.alerts.length > 0 && (
        <ul role="alert" className="space-y-1">
          {data.alerts.map((a) => (
            <li key={a.id} className={`rounded-lg px-3 py-2 text-sm ${a.level === "overdrawn" ? "bg-err-bg text-err" : "bg-warn-bg text-warn"}`}>
              <span className="font-medium">
                {a.department} · {a.categoryName}
              </span>
              {a.level === "overdrawn"
                ? `: over budget by ${francs(-a.remaining)} (${a.percent ?? "—"}% spent)`
                : `: ${a.percent}% spent, ${francs(a.remaining)} left`}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// --------------------------------------------------------------- lines

function LinesTab({ data }: { data: BudgetOverview }) {
  const canPlan = useCan(PERMISSIONS.budgetPlan);
  const [remove] = useRemoveBudgetLineMutation();
  const [editing, setEditing] = useState<BudgetLine | null>(null);
  const [message, setMessage] = useState<Message>(null);

  async function drop(id: string) {
    setMessage(null);
    try {
      await remove(id).unwrap();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <section className="space-y-4">
        <Notice message={message} />
        {data.departments.length === 0 && <p className="text-sm text-muted">No budget yet.{canPlan ? " Add the first line." : ""}</p>}
        {data.departments.map((d) => (
          <div key={d.department} className="rounded-xl border border-line bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <p className="font-semibold">{d.department}</p>
              <div className="w-64">
                <Meter s={d} />
              </div>
            </div>
            <table className="w-full text-sm">
              <tbody>
                {data.lines
                  .filter((l) => l.department === d.department)
                  .map((l) => (
                    <tr key={l.id} className="border-t border-line first:border-t-0">
                      <td className="px-4 py-2">
                        <span className="font-medium">{l.categoryName}</span>
                        {l.note && <span className="block text-xs text-muted">{l.note}</span>}
                      </td>
                      <td className="px-4 py-2 text-right">{francs(l.budget)}</td>
                      <td className="w-56 px-4 py-2">
                        <Meter s={l} />
                      </td>
                      {canPlan && (
                        <td className="px-4 py-2 text-right whitespace-nowrap">
                          <button type="button" onClick={() => setEditing(l)} className={smallButton}>
                            Change
                          </button>{" "}
                          <button
                            type="button"
                            onClick={() => void drop(l.id)}
                            disabled={l.expenses > 0}
                            title={l.expenses > 0 ? "Expenses are recorded against it; set it to 0 instead" : undefined}
                            className={dangerButton}
                          >
                            Remove
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ))}
      </section>
      {canPlan && (
        <LineForm key={editing?.id ?? "new"} line={editing} departments={data.departments.map((d) => d.department)} onDone={() => setEditing(null)} />
      )}
    </div>
  );
}

function LineForm({ line, departments, onDone }: { line: BudgetLine | null; departments: string[]; onDone: () => void }) {
  const [department, setDepartment] = useState(line?.department ?? "");
  const [category, setCategory] = useState<ExpenseCategory>(line?.category ?? "supplies");
  const [amount, setAmount] = useState(line ? String(line.budget) : "");
  const [note, setNote] = useState(line?.note ?? "");
  const [message, setMessage] = useState<Message>(null);
  const [save, { isLoading }] = useSaveBudgetLineMutation();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await save({ department, category, amount: Number(amount), note: note.trim() || null }).unwrap();
      setMessage({ kind: "ok", text: line ? "Budget changed." : "Budget line saved." });
      if (line) onDone();
      else {
        setAmount("");
        setNote("");
      }
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="h-fit space-y-3 rounded-xl border border-line bg-white p-4">
      <p className="font-semibold">{line ? `Change ${line.department} · ${line.categoryName}` : "Set a budget"}</p>
      <label className="block text-xs font-medium text-muted">
        Department
        <input list="budget-departments" value={department} onChange={(e) => setDepartment(e.target.value)} disabled={Boolean(line)} required className={selectClass} />
        <datalist id="budget-departments">
          {departments.map((d) => (
            <option key={d} value={d} />
          ))}
        </datalist>
      </label>
      <label className="block text-xs font-medium text-muted">
        Kind of expense
        <select value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)} disabled={Boolean(line)} className={selectClass}>
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <Field label="Approved amount (FCFA)" type="number" value={amount} onChange={setAmount} width="w-full" />
      <Field label="Note (optional)" value={note} onChange={setNote} width="w-full" required={false} />
      <p className="text-xs text-muted">Setting the same department and kind again changes its amount.</p>
      <Notice message={message} />
      <div className="flex gap-2">
        <button type="submit" disabled={isLoading} className={smallPrimaryButton}>
          {isLoading ? "Saving…" : "Save"}
        </button>
        {line && (
          <button type="button" onClick={onDone} className={smallButton}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

// ------------------------------------------------------------ expenses

function ExpensesTab({ data }: { data: BudgetOverview }) {
  const canRecord = useCan(PERMISSIONS.budgetRecord);
  const canVoid = useCan(PERMISSIONS.budgetPlan);
  const [lineId, setLineId] = useState("");
  const list = useGetExpensesQuery({ budgetLineId: lineId || undefined });
  const [voidExpense, { isLoading: voiding }] = useVoidExpenseMutation();
  const [message, setMessage] = useState<Message>(null);

  async function cancel(id: string, number: string) {
    const reason = window.prompt(`Why is ${number} voided?`);
    if (!reason) return;
    setMessage(null);
    try {
      await voidExpense({ id, reason }).unwrap();
      setMessage({ kind: "ok", text: `${number} voided.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <section>
        <label className="block w-72 text-xs font-medium text-muted">
          Budget line
          <select value={lineId} onChange={(e) => setLineId(e.target.value)} className={selectClass}>
            <option value="">All lines</option>
            {data.lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.department} · {l.categoryName}
              </option>
            ))}
          </select>
        </label>
        <Notice message={message} />
        {list.isLoading ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : list.error || !list.data ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {apiErrorMessage(list.error)}
          </p>
        ) : list.data.expenses.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No expense recorded.</p>
        ) : (
          <>
            <p className="mt-4 text-sm text-muted">
              {list.data.count} expense{list.data.count === 1 ? "" : "s"} · {francs(list.data.total)}
            </p>
            <div className="mt-2 overflow-x-auto rounded-xl border border-line bg-white">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="bg-ground text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-3 py-2">Number</th>
                    <th className="px-3 py-2">Paid on</th>
                    <th className="px-3 py-2">Line</th>
                    <th className="px-3 py-2">Paid to / for</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                    {canVoid && <th className="px-3 py-2" />}
                  </tr>
                </thead>
                <tbody>
                  {list.data.expenses.map((e) => (
                    <tr key={e.id} className={`border-t border-line ${e.voided ? "text-muted line-through" : ""}`}>
                      <td className="px-3 py-2 font-mono text-xs">{e.number}</td>
                      <td className="px-3 py-2">{formatDay(e.paidOn)}</td>
                      <td className="px-3 py-2">
                        {e.line.department} · {e.line.categoryName}
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-medium">{e.payee}</span>
                        <span className="block text-xs">
                          {e.description}
                          {e.reference ? ` · ${e.reference}` : ""}
                        </span>
                        {e.overdraft && <span className="block text-xs text-err no-underline">Over budget, approved: {e.overdraftReason}</span>}
                        {e.voided && <span className="block text-xs">Voided: {e.voided.reason}</span>}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">{francs(e.amount)}</td>
                      {canVoid && (
                        <td className="px-3 py-2 text-right">
                          {!e.voided && (
                            <button type="button" disabled={voiding} onClick={() => void cancel(e.id, e.number)} className={dangerButton}>
                              Void
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      {canRecord && <ExpenseForm data={data} />}
    </div>
  );
}

function ExpenseForm({ data }: { data: BudgetOverview }) {
  const canOverdraft = useCan(PERMISSIONS.budgetOverdraft);
  const today = new Date().toISOString().slice(0, 10);
  const [budgetLineId, setLine] = useState(data.lines[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [payee, setPayee] = useState("");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [overdraft, setOverdraft] = useState(false);
  const [overdraftReason, setReason] = useState("");
  const [message, setMessage] = useState<Message>(null);
  const [record, { isLoading }] = useRecordExpenseMutation();
  const line = data.lines.find((l) => l.id === budgetLineId);
  const wouldOverdraw = line !== undefined && Number(amount) > line.remaining;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const r = await record({
        budgetLineId,
        amount: Number(amount),
        paidOn,
        payee,
        description,
        reference: reference.trim() || null,
        ...(overdraft ? { allowOverdraft: true, overdraftReason } : {}),
      }).unwrap();
      setMessage({
        kind: "ok",
        text: `${r.number} recorded. ${r.standing.level === "overdrawn" ? "The line is now over budget." : r.standing.level === "warning" ? `The line is ${r.standing.percent}% spent.` : ""}`,
      });
      setAmount("");
      setPayee("");
      setDescription("");
      setReference("");
      setOverdraft(false);
      setReason("");
    } catch (err) {
      const text = apiErrorMessage(err);
      setMessage({ kind: "error", text: apiErrorCode(err) === "OVERDRAFT" && canOverdraft ? `${text} Tick “record it over budget” to approve it.` : text });
    }
  }

  if (data.lines.length === 0) return <p className="text-sm text-muted">Set a budget line before recording expenses.</p>;

  return (
    <form onSubmit={(e) => void submit(e)} className="h-fit space-y-3 rounded-xl border border-line bg-white p-4">
      <p className="font-semibold">Record an expense</p>
      <label className="block text-xs font-medium text-muted">
        Budget line
        <select value={budgetLineId} onChange={(e) => setLine(e.target.value)} className={selectClass}>
          {data.lines.map((l) => (
            <option key={l.id} value={l.id}>
              {l.department} · {l.categoryName} ({francs(Math.max(l.remaining, 0))} left)
            </option>
          ))}
        </select>
      </label>
      <div className="flex gap-3">
        <Field label="Amount (FCFA)" type="number" value={amount} onChange={setAmount} width="flex-1" />
        <Field label="Paid on" type="date" value={paidOn} onChange={setPaidOn} width="flex-1" />
      </div>
      <Field label="Paid to" value={payee} onChange={setPayee} width="w-full" placeholder="ENEO" />
      <Field label="For" value={description} onChange={setDescription} width="w-full" placeholder="Electricity, November" />
      <Field label="Invoice or receipt no. (optional)" value={reference} onChange={setReference} width="w-full" required={false} />
      {wouldOverdraw && (
        <div className="rounded-lg bg-err-bg p-3 text-sm text-err">
          This takes the line over its budget ({francs(Math.max(line.remaining, 0))} left).
          {canOverdraft ? (
            <>
              <label className="mt-2 flex items-center gap-2">
                <input type="checkbox" checked={overdraft} onChange={(e) => setOverdraft(e.target.checked)} /> Record it over budget
              </label>
              {overdraft && <Field label="Why the budget may be exceeded" value={overdraftReason} onChange={setReason} width="w-full" />}
            </>
          ) : (
            " It needs someone who may approve overdrafts."
          )}
        </div>
      )}
      <Notice message={message} />
      <button type="submit" disabled={isLoading || !budgetLineId} className={smallPrimaryButton}>
        {isLoading ? "Recording…" : "Record"}
      </button>
    </form>
  );
}

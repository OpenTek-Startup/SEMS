"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetClassesQuery, useGetSectionsQuery } from "@/lib/api/academicApi";
import {
  francs,
  methodLabel,
  PAYMENT_METHODS,
  useCreateFeeMutation,
  useDeleteFeeMutation,
  useGetBalancesQuery,
  useGetCollectionsQuery,
  useGetFeesQuery,
  useGetStatementQuery,
  useRecordPaymentMutation,
  useUpdateFeeMutation,
  useVoidPaymentMutation,
  type BalanceStatus,
  type Fee,
  type PaymentMethod,
} from "@/lib/api/financeApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { useTier } from "@/lib/tiers";
import { Notice, smallButton, smallPrimaryButton, dangerButton, type Message } from "@/components/academic/academicUi";
import { AwardsTab } from "./AwardsTab";
import { InvoicesTab } from "./InvoicesTab";
import MobileMoneyPay from "./MobileMoneyPay";
import { MobileMoneyTab } from "./MobileMoneyTab";
import { FeeLines, StudentAwards } from "./StudentAwards";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

type Tab = "balances" | "fees" | "awards" | "invoices" | "collections" | "momo";

/** Today as "YYYY-MM-DD" in the user's time zone. */
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const STATUS: Record<BalanceStatus, { text: string; cls: string }> = {
  paid: { text: "Paid up", cls: "bg-ok-bg text-ok" },
  partial: { text: "Part paid", cls: "bg-warn-bg text-warn" },
  unpaid: { text: "Nothing paid", cls: "bg-err-bg text-err" },
  nothing_due: { text: "Nothing due", cls: "bg-ground text-muted" },
};

function StatusPill({ status }: { status: BalanceStatus }) {
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS[status].cls}`}>{STATUS[status].text}</span>;
}

function Figures({ cards }: { cards: { label: string; value: string; note: string; alert?: boolean }[] }) {
  return (
    <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map((c) => (
        <div key={c.label} className="rounded-xl border border-line bg-white px-4 py-3.5">
          <p className="text-[13px] text-muted">{c.label}</p>
          <p className={`mt-0.5 text-xl font-semibold ${c.alert ? "text-err" : ""}`}>{c.value}</p>
          <p className="text-[13px] text-muted">{c.note}</p>
        </div>
      ))}
    </div>
  );
}

/**
 * /finance — school fees and payments (module "finance", SRS FR-FN-01 to 03, 06).
 * Balances: every enrolled student with what they owe and paid; a payment is
 * recorded from the student's statement and gives a numbered receipt.
 * Fees: the fee items of the year, per class or for every class.
 * Collections: the cashier's report, money received by day and method.
 */
export default function FinanceBoard() {
  const canView = useCan(PERMISSIONS.financeView);
  const canManageFees = useCan(PERMISSIONS.feesManage);
  const canRecord = useCan(PERMISSIONS.paymentRecord);
  const canVoid = useCan(PERMISSIONS.paymentVoid);
  const canReduce = useCan(PERMISSIONS.reductionManage);
  const canInvoice = useCan(PERMISSIONS.invoiceIssue);
  const modules = useActiveModules();
  const active = modules.codes.has("finance");
  const [tab, setTab] = useState<Tab>("balances");
  const fees = useGetFeesQuery(undefined, { skip: !canView || !active });

  let blocked: string | null = null;
  if (!canView) blocked = "You do not have permission to see the school's fees and payments.";
  else if (!modules.isLoading && !active) blocked = "The Finance module is not active for your school.";

  const tabs: { id: Tab; label: string }[] = [
    { id: "balances", label: "Balances & payments" },
    { id: "fees", label: "Fees of the year" },
    { id: "awards", label: "Scholarships & siblings" },
    { id: "invoices", label: "Invoices" },
    { id: "collections", label: "Collections" },
    { id: "momo", label: "Mobile Money" },
  ];

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
        <p className="text-sm text-muted">Finance{fees.data ? ` · ${fees.data.year.name}` : ""}</p>
        <h1 className="mt-1 text-[28px] leading-tight font-semibold">Fees &amp; payments</h1>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : modules.isLoading || fees.isLoading ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : fees.error ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {apiErrorMessage(fees.error)}
          </p>
        ) : (
          <>
            <div role="tablist" aria-label="Finance" className="mt-5 flex gap-1 border-b border-line">
              {tabs.map((t) => (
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
            <div role="tabpanel" className="mt-2">
              {tab === "balances" && <BalancesTab canRecord={canRecord} canVoid={canVoid} noFees={(fees.data?.fees.length ?? 0) === 0} />}
              {tab === "fees" && <FeesTab fees={fees.data?.fees ?? []} canManage={canManageFees} />}
              {tab === "awards" && <AwardsTab canManage={canReduce} />}
              {tab === "invoices" && <InvoicesTab canIssue={canInvoice} />}
              {tab === "collections" && <CollectionsTab />}
              {tab === "momo" && <MobileMoneyTab />}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

// ----------------------------------------------------------- balances

function BalancesTab({ canRecord, canVoid, noFees }: { canRecord: boolean; canVoid: boolean; noFees: boolean }) {
  const { words } = useTier();
  const sections = useGetSectionsQuery();
  const [sectionId, setSectionId] = useState("");
  const [search, setSearch] = useState("");
  const [only, setOnly] = useState<"all" | "owing" | "overdue">("all");
  const [picked, setPicked] = useState<string | null>(null);
  const balances = useGetBalancesQuery(sectionId || undefined);
  const b = balances.data;

  if (balances.isLoading) return <p className="mt-4 text-sm text-muted">Loading…</p>;
  if (balances.error || !b) {
    return (
      <p role="alert" className="mt-4 text-sm text-err">
        {balances.error ? apiErrorMessage(balances.error) : "Balances could not be loaded."}
      </p>
    );
  }
  const q = search.trim().toLowerCase();
  const rows = b.students.filter(
    (x) =>
      (only === "all" || (only === "owing" ? x.balance > 0 : x.overdue > 0)) &&
      (!q || x.student.fullName.toLowerCase().includes(q) || x.student.matricule.toLowerCase().includes(q)),
  );
  const t = b.totals;
  const reduced = b.students.reduce((sum, x) => sum + (x.reduced ?? 0), 0);
  const rate = t.due > 0 ? Math.round((t.paid / t.due) * 1000) / 10 : null;

  return (
    <>
      {noFees && (
        <p className="mt-4 rounded-lg bg-warn-bg p-3 text-sm text-warn">
          No fee is set for this year yet. Add the fees in the &ldquo;Fees of the year&rdquo; tab first.
        </p>
      )}
      <Figures
        cards={[
          {
            label: "Expected",
            value: francs(t.due),
            note: `${t.students} ${words.learners.toLowerCase()}${reduced > 0 ? ` · after ${francs(reduced)} of awards and discounts` : ""}`,
          },
          { label: "Collected", value: francs(t.paid), note: rate !== null ? `${rate}% of what is expected` : "—" },
          { label: "Still owed", value: francs(t.balance), note: `${t.paidUp} paid up · ${t.partial} part paid · ${t.unpaid} nothing paid` },
          { label: "Overdue", value: francs(t.overdue), note: "owed on fees already due", alert: t.overdue > 0 },
        ]}
      />

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <label className="block w-56 text-xs font-medium text-muted">
          {words.group}
          <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className={inputClass}>
            <option value="">Every {words.group.toLowerCase()}</option>
            {(sections.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block w-64 text-xs font-medium text-muted">
          Search
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or matricule" className={inputClass} />
        </label>
        <label className="block w-48 text-xs font-medium text-muted">
          Show
          <select value={only} onChange={(e) => setOnly(e.target.value as typeof only)} className={inputClass}>
            <option value="all">Everyone</option>
            <option value="owing">Still owing</option>
            <option value="overdue">Overdue</option>
          </select>
        </label>
      </div>

      <div className={`mt-4 grid gap-4 ${picked ? "xl:grid-cols-[minmax(0,1fr)_26rem]" : ""}`}>
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-ground text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">{words.learner}</th>
                <th className="px-3 py-2 font-semibold">{words.group}</th>
                <th className="px-3 py-2 text-right font-semibold">Due</th>
                <th className="px-3 py-2 text-right font-semibold">Paid</th>
                <th className="px-3 py-2 text-right font-semibold">Balance</th>
                <th className="px-3 py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-sm text-muted">
                    Nobody matches.
                  </td>
                </tr>
              ) : (
                rows.map((x) => (
                  <tr
                    key={x.student.id}
                    className={`cursor-pointer border-b border-line last:border-0 hover:bg-ground ${picked === x.student.id ? "bg-brand-tint" : ""}`}
                    onClick={() => setPicked(x.student.id)}
                  >
                    <td className="px-3 py-1.5">
                      <button type="button" className="text-left font-medium text-brand hover:underline" onClick={() => setPicked(x.student.id)}>
                        {x.student.fullName}
                      </button>
                      <span className="ml-1 font-mono text-xs text-muted">{x.student.matricule}</span>
                    </td>
                    <td className="px-3 py-1.5">{x.section.label}</td>
                    <td className="px-3 py-1.5 text-right font-mono">{francs(x.due)}</td>
                    <td className="px-3 py-1.5 text-right font-mono">{francs(x.paid)}</td>
                    <td className={`px-3 py-1.5 text-right font-mono font-semibold ${x.overdue > 0 ? "text-err" : ""}`}>{francs(x.balance)}</td>
                    <td className="px-3 py-1.5">
                      <StatusPill status={x.status} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {picked && <StudentPanel key={picked} studentId={picked} canRecord={canRecord} canVoid={canVoid} onClose={() => setPicked(null)} />}
      </div>
    </>
  );
}

/** One student's statement: fees, payments, and the payment form. */
function StudentPanel(props: { studentId: string; canRecord: boolean; canVoid: boolean; onClose: () => void }) {
  const statement = useGetStatementQuery(props.studentId);
  const canReduce = useCan(PERMISSIONS.reductionManage);
  const canInvoice = useCan(PERMISSIONS.invoiceIssue);
  const [message, setMessage] = useState<Message>(null);
  const [lastReceipt, setLastReceipt] = useState<string | null>(null);
  const s = statement.data;

  return (
    <aside aria-label="Statement" className="h-fit rounded-xl border border-line bg-white p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{s?.student.fullName ?? "…"}</h2>
          {s && (
            <p className="text-sm text-muted">
              {s.student.matricule} · {s.section?.label ?? "not in a class"} · {s.year.name}
            </p>
          )}
        </div>
        <button type="button" aria-label="Close" className="h-8 w-8 rounded text-muted hover:bg-ground" onClick={props.onClose}>
          ×
        </button>
      </div>
      {statement.isLoading && <p className="mt-2 text-sm text-muted">Loading…</p>}
      {statement.error && (
        <p role="alert" className="mt-2 text-sm text-err">
          {apiErrorMessage(statement.error)}
        </p>
      )}
      {s && (
        <>
          <div className="mt-3 flex items-baseline justify-between gap-2 rounded-lg bg-ground px-3 py-2">
            <span className="text-sm text-muted">Still owed</span>
            <span className={`text-lg font-semibold ${s.overdue > 0 ? "text-err" : ""}`}>{francs(s.balance)}</span>
          </div>
          <p className="mt-1 text-xs text-muted">
            {francs(s.paid)} paid of {francs(s.due)}
            {s.overdue > 0 && ` · ${francs(s.overdue)} overdue`}
          </p>

          {s.credit > 0 && (
            <p className="mt-2 rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">
              {francs(s.credit)} paid beyond what is now due (an award came after payment): refund it or carry it over.
            </p>
          )}

          <h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-muted">Fees</h3>
          <FeeLines s={s} />
          <StudentAwards s={s} canManage={canReduce} canInvoice={canInvoice} />

          <h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-muted">Payments</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {s.payments.length === 0 ? (
              <li className="text-muted">No payment yet.</li>
            ) : (
              s.payments.map((p) => (
                <li key={p.id} className={`flex items-start justify-between gap-3 ${p.voided ? "text-muted line-through" : ""}`}>
                  <span>
                    <Link href={`/finance/receipts/${p.id}`} className="font-mono text-xs text-brand hover:underline">
                      {p.receiptNumber}
                    </Link>{" "}
                    {p.paidOn} · {methodLabel(p.method)}
                    {p.voided && <span className="block text-xs no-underline">Voided: {p.voided.reason}</span>}
                  </span>
                  <span className="font-mono">{francs(p.amount)}</span>
                </li>
              ))
            )}
          </ul>

          <Notice message={message} />
          {lastReceipt && (
            <p className="mt-2 text-sm">
              <Link href={`/finance/receipts/${lastReceipt}`} className="font-semibold text-brand hover:underline">
                Open and print the receipt →
              </Link>
            </p>
          )}
          {props.canRecord && s.section && s.balance > 0 && (
            <PaymentForm
              studentId={s.student.id}
              balance={s.balance}
              onDone={(m, receiptId) => {
                setMessage(m);
                setLastReceipt(receiptId);
              }}
            />
          )}
          {props.canRecord && s.section && s.balance > 0 && <MobileMoneyPay studentId={s.student.id} desk />}
          {props.canVoid && s.payments.some((p) => !p.voided) && <VoidForm payments={s.payments.filter((p) => !p.voided)} onDone={setMessage} />}
        </>
      )}
    </aside>
  );
}

function PaymentForm(props: { studentId: string; balance: number; onDone: (m: Message, receiptId: string | null) => void }) {
  const [record, recording] = useRecordPaymentMutation();
  const [amount, setAmount] = useState(String(props.balance));
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(localToday);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const value = Number(amount.replace(/[\s.,]/g, ""));
    try {
      const receipt = await record({
        studentId: props.studentId,
        amount: value,
        method,
        reference: reference.trim() || undefined,
        paidOn,
      }).unwrap();
      props.onDone({ kind: "ok", text: `Receipt ${receipt.payment.receiptNumber}: ${francs(receipt.payment.amount)} received.` }, receipt.payment.id);
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 rounded-lg border border-line bg-ground p-3">
      <h3 className="text-sm font-semibold">Record a payment</h3>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="block text-xs font-medium text-muted">
          Amount (FCFA)
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" className={inputClass} required />
        </label>
        <label className="block text-xs font-medium text-muted">
          Method
          <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} className={inputClass}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium text-muted">
          Reference (optional)
          <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} placeholder="MoMo / bank ref" className={inputClass} />
        </label>
        <label className="block text-xs font-medium text-muted">
          Date
          <input type="date" value={paidOn} max={localToday()} onChange={(e) => setPaidOn(e.target.value)} className={inputClass} required />
        </label>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-err">
          {error}
        </p>
      )}
      <button type="submit" disabled={recording.isLoading} className={`${smallPrimaryButton} mt-3 w-full`}>
        {recording.isLoading ? "Saving…" : "Record and issue a receipt"}
      </button>
    </form>
  );
}

/** Void a payment recorded by mistake: it stays on record, no longer counted. */
function VoidForm(props: { payments: { id: string; receiptNumber: string; amount: number }[]; onDone: (m: Message) => void }) {
  const [voidPayment, voiding] = useVoidPaymentMutation();
  const [open, setOpen] = useState(false);
  const [id, setId] = useState(props.payments[0]?.id ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className={`${smallButton} mt-3`} onClick={() => setOpen(true)}>
        Void a payment…
      </button>
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    try {
      const r = await voidPayment({ id, reason }).unwrap();
      setOpen(false);
      setReason("");
      props.onDone({ kind: "ok", text: `Receipt ${r.payment.receiptNumber} voided. It stays on record and no longer counts.` });
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 rounded-lg border border-err/30 p-3">
      <h3 className="text-sm font-semibold text-err">Void a payment</h3>
      <p className="mt-0.5 text-xs text-muted">Payments are never deleted. A voided payment stays on record with your reason.</p>
      <label className="mt-2 block text-xs font-medium text-muted">
        Receipt
        <select value={id} onChange={(e) => setId(e.target.value)} className={inputClass}>
          {props.payments.map((p) => (
            <option key={p.id} value={p.id}>
              {p.receiptNumber} · {francs(p.amount)}
            </option>
          ))}
        </select>
      </label>
      <label className="mt-2 block text-xs font-medium text-muted">
        Reason (at least 10 characters)
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className={inputClass} required />
      </label>
      {error && (
        <p role="alert" className="mt-2 text-sm text-err">
          {error}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <button type="submit" disabled={voiding.isLoading} className={dangerButton}>
          {voiding.isLoading ? "Voiding…" : "Void it"}
        </button>
        <button type="button" className={smallButton} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// --------------------------------------------------------------- fees

function FeesTab({ fees, canManage }: { fees: Fee[]; canManage: boolean }) {
  const { words } = useTier();
  const classes = useGetClassesQuery();
  const [createFee, creating] = useCreateFeeMutation();
  const [classId, setClassId] = useState("");
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [message, setMessage] = useState<Message>(null);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    try {
      await createFee({
        classId: classId || null,
        name: name.trim(),
        amount: Number(amount.replace(/[\s.,]/g, "")),
        dueDate: dueDate || null,
      }).unwrap();
      setName("");
      setAmount("");
      setDueDate("");
      setMessage({ kind: "ok", text: "Fee added. Balances include it now." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  // Total a student of each class pays.
  const perClass = (classes.data ?? []).map((c) => ({
    name: c.name,
    total: fees.filter((f) => f.classId === null || f.classId === c.id).reduce((t, f) => t + f.amount, 0),
  }));

  return (
    <>
      <p className="mt-4 max-w-3xl text-sm text-muted">
        Each fee is for one {words.group.toLowerCase()} or for every {words.group.toLowerCase()}. A {words.learner.toLowerCase()} owes
        the fees of their {words.group.toLowerCase()} for the year; the due date decides what is overdue.
      </p>
      <Notice message={message} />
      {canManage && (
        <form onSubmit={add} className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-ground p-4">
          <label className="block w-52 text-xs font-medium text-muted">
            For
            <select value={classId} onChange={(e) => setClassId(e.target.value)} className={inputClass}>
              <option value="">Every {words.group.toLowerCase()}</option>
              {(classes.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block w-64 text-xs font-medium text-muted">
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tuition, 1st instalment" maxLength={80} className={inputClass} required />
          </label>
          <label className="block w-36 text-xs font-medium text-muted">
            Amount (FCFA)
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" className={inputClass} required />
          </label>
          <label className="block w-40 text-xs font-medium text-muted">
            Due date (optional)
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputClass} />
          </label>
          <button type="submit" disabled={creating.isLoading} className={smallPrimaryButton}>
            {creating.isLoading ? "Saving…" : "Add the fee"}
          </button>
        </form>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-ground text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">For</th>
                <th className="px-3 py-2 font-semibold">Fee</th>
                <th className="px-3 py-2 text-right font-semibold">Amount</th>
                <th className="px-3 py-2 font-semibold">Due</th>
                {canManage && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody>
              {fees.length === 0 ? (
                <tr>
                  <td colSpan={canManage ? 5 : 4} className="px-3 py-4 text-center text-muted">
                    No fee yet for this year.
                  </td>
                </tr>
              ) : (
                fees.map((f) => <FeeRow key={f.id} fee={f} canManage={canManage} onMessage={setMessage} />)
              )}
            </tbody>
          </table>
        </div>
        <div className="h-fit rounded-xl border border-line bg-white p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">For the year, per {words.learner.toLowerCase()}</h3>
          <dl className="mt-2 space-y-1 text-sm">
            {perClass.map((c) => (
              <div key={c.name} className="flex justify-between gap-3">
                <dt>{c.name}</dt>
                <dd className="font-mono">{francs(c.total)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </>
  );
}

function FeeRow({ fee, canManage, onMessage }: { fee: Fee; canManage: boolean; onMessage: (m: Message) => void }) {
  const [updateFee, updating] = useUpdateFeeMutation();
  const [deleteFee, deleting] = useDeleteFeeMutation();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(fee.name);
  const [amount, setAmount] = useState(String(fee.amount));
  const [dueDate, setDueDate] = useState(fee.dueDate ?? "");

  async function save() {
    try {
      await updateFee({ id: fee.id, name: name.trim(), amount: Number(amount.replace(/[\s.,]/g, "")), dueDate: dueDate || null }).unwrap();
      setEditing(false);
      onMessage({ kind: "ok", text: `${name.trim()} saved.` });
    } catch (err) {
      onMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function remove() {
    if (!window.confirm(`Remove "${fee.name}" (${fee.className})? Balances will no longer include it.`)) return;
    try {
      await deleteFee(fee.id).unwrap();
      onMessage({ kind: "ok", text: `${fee.name} removed.` });
    } catch (err) {
      onMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  if (editing) {
    return (
      <tr className="border-b border-line bg-ground last:border-0">
        <td className="px-3 py-1.5">{fee.className}</td>
        <td className="px-3 py-1.5">
          <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} className="h-9 w-full rounded border border-line px-2" />
        </td>
        <td className="px-3 py-1.5">
          <input aria-label="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" className="h-9 w-28 rounded border border-line px-2 text-right" />
        </td>
        <td className="px-3 py-1.5">
          <input aria-label="Due date" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="h-9 rounded border border-line px-2" />
        </td>
        <td className="px-3 py-1.5 text-right whitespace-nowrap">
          <button type="button" disabled={updating.isLoading} className={smallButton} onClick={() => void save()}>
            Save
          </button>{" "}
          <button type="button" className={smallButton} onClick={() => setEditing(false)}>
            Cancel
          </button>
        </td>
      </tr>
    );
  }
  return (
    <tr className="border-b border-line last:border-0">
      <td className="px-3 py-1.5">{fee.className}</td>
      <td className="px-3 py-1.5">{fee.name}</td>
      <td className="px-3 py-1.5 text-right font-mono">{francs(fee.amount)}</td>
      <td className="px-3 py-1.5 text-xs">{fee.dueDate ?? "—"}</td>
      {canManage && (
        <td className="px-3 py-1.5 text-right whitespace-nowrap">
          <button type="button" className={smallButton} onClick={() => setEditing(true)}>
            Edit
          </button>{" "}
          <button type="button" disabled={deleting.isLoading} className={dangerButton} onClick={() => void remove()}>
            Remove
          </button>
        </td>
      )}
    </tr>
  );
}

// -------------------------------------------------------- collections

function CollectionsTab() {
  const [from, setFrom] = useState(localToday);
  const [to, setTo] = useState(localToday);
  const c = useGetCollectionsQuery({ from, to });
  const data = c.data;

  return (
    <>
      <div className="mt-4 flex flex-wrap items-end gap-3 print:hidden">
        <label className="block w-44 text-xs font-medium text-muted">
          From
          <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className={inputClass} />
        </label>
        <label className="block w-44 text-xs font-medium text-muted">
          To
          <input type="date" value={to} min={from} max={localToday()} onChange={(e) => e.target.value && setTo(e.target.value)} className={inputClass} />
        </label>
        <button
          type="button"
          className={smallButton}
          onClick={() => {
            const d = new Date();
            d.setDate(1);
            setFrom(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`);
            setTo(localToday());
          }}
        >
          This month
        </button>
        <button type="button" className={smallButton} onClick={() => window.print()}>
          Print
        </button>
      </div>
      {c.isLoading && <p className="mt-4 text-sm text-muted">Loading…</p>}
      {c.error && (
        <p role="alert" className="mt-4 text-sm text-err">
          {apiErrorMessage(c.error)}
        </p>
      )}
      {data && (
        <>
          <Figures
            cards={[
              { label: "Received", value: francs(data.total), note: `${data.count} payment${data.count === 1 ? "" : "s"}` },
              { label: "Cash", value: francs(data.byMethod.cash), note: "to match the cash box" },
              { label: "Mobile money", value: francs(data.byMethod.mobile_money), note: "MTN MoMo, Orange Money" },
              {
                label: "Bank and other",
                value: francs(data.byMethod.bank_transfer + data.byMethod.card + data.byMethod.other),
                note: data.voided > 0 ? `${data.voided} voided, not counted` : "transfers, cards",
              },
            ]}
          />
          {data.byDay.length > 1 && (
            <div className="mt-4 overflow-x-auto rounded-xl border border-line bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line bg-ground text-xs uppercase tracking-wider text-muted">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Day</th>
                    <th className="px-3 py-2 text-right font-semibold">Payments</th>
                    <th className="px-3 py-2 text-right font-semibold">Received</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byDay.map((d) => (
                    <tr key={d.day} className="border-b border-line last:border-0">
                      <td className="px-3 py-1.5">{d.day}</td>
                      <td className="px-3 py-1.5 text-right font-mono">{d.count}</td>
                      <td className="px-3 py-1.5 text-right font-mono">{francs(d.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-4 overflow-x-auto rounded-xl border border-line bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-ground text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-3 py-2 font-semibold">Receipt</th>
                  <th className="px-3 py-2 font-semibold">Date</th>
                  <th className="px-3 py-2 font-semibold">Paid by</th>
                  <th className="px-3 py-2 font-semibold">Method</th>
                  <th className="px-3 py-2 text-right font-semibold">Amount</th>
                  <th className="px-3 py-2 font-semibold">Received by</th>
                </tr>
              </thead>
              <tbody>
                {data.payments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-center text-muted">
                      No payment in this period.
                    </td>
                  </tr>
                ) : (
                  data.payments.map((p) => (
                    <tr key={p.id} className={`border-b border-line last:border-0 ${p.voided ? "text-muted line-through" : ""}`}>
                      <td className="px-3 py-1.5">
                        <Link href={`/finance/receipts/${p.id}`} className="font-mono text-xs text-brand hover:underline">
                          {p.receiptNumber}
                        </Link>
                      </td>
                      <td className="px-3 py-1.5">{p.paidOn}</td>
                      <td className="px-3 py-1.5">{p.student}</td>
                      <td className="px-3 py-1.5">
                        {methodLabel(p.method)}
                        {p.reference && <span className="ml-1 font-mono text-xs text-muted">{p.reference}</span>}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono">{francs(p.amount)}</td>
                      <td className="px-3 py-1.5 text-xs">{p.voided ? `Voided by ${p.voided.by}` : p.recordedBy}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

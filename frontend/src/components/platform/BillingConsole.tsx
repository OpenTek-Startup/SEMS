"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  day,
  money,
  useGetBillingOverviewQuery,
  useGetPlatformInvoicesQuery,
  usePayPlatformInvoiceMutation,
  useRunBillingMutation,
  useSetSchoolBillingMutation,
  useVoidPlatformInvoiceMutation,
  type BillingCycle,
  type InvoiceFilter,
  type PlatformInvoice,
  type SchoolBilling,
} from "@/lib/api/billingApi";
import { useAppSelector } from "@/store/hooks";
import { Badge, Notice, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass = "h-9 rounded-lg border border-line bg-white px-2 text-sm";
const FILTERS: { value: InvoiceFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "overdue", label: "Overdue" },
  { value: "paid", label: "Paid" },
  { value: "void", label: "Voided" },
];

/**
 * Billing cycles (FR-PL-02), for the Super Admin: what each school pays and
 * how often, the invoices YESE has issued, and recording payments. Invoices
 * are issued by the daily run (or "Run billing now"); they are never deleted,
 * only paid with the payment's reference or voided with a reason.
 */
export default function BillingConsole() {
  const isSuperAdmin = useAppSelector((state) => !!state.auth.user?.isSuperAdmin);
  const overview = useGetBillingOverviewQuery(undefined, { skip: !isSuperAdmin });
  const [filter, setFilter] = useState<InvoiceFilter>("open");
  const invoices = useGetPlatformInvoicesQuery(filter, { skip: !isSuperAdmin });
  const [run, running] = useRunBillingMutation();
  const [message, setMessage] = useState<Message>(null);

  if (!isSuperAdmin) {
    return (
      <div className="flex flex-1 flex-col">
        <main className="mx-auto w-full max-w-5xl px-6 py-8">
          <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
            Only the platform Super Admin can see billing.
          </p>
        </main>
      </div>
    );
  }

  async function runNow() {
    setMessage(null);
    try {
      const r = await run().unwrap();
      const parts = [r.issued.length === 0 ? "No invoice was due." : `${r.issued.length} invoice${r.issued.length === 1 ? "" : "s"} issued.`];
      if (r.noPrice.length > 0) parts.push(`No price set (custom plan): ${r.noPrice.join(", ")}.`);
      if (r.busy.length > 0) parts.push(`Already being billed by another run: ${r.busy.join(", ")}.`);
      if (r.suspended.length > 0) parts.push(`Suspended for an invoice unpaid 30 days after its due date: ${r.suspended.join(", ")}.`);
      setMessage({ kind: r.noPrice.length > 0 ? "error" : "ok", text: parts.join(" ") });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  const totals = overview.data?.totals;
  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm text-muted">Platform</p>
            <h1 className="mt-1 text-[28px] leading-tight font-semibold">Billing</h1>
            <p className="mt-1 max-w-3xl text-sm text-muted">
              Each school is invoiced for its plan every month, quarter or year (a year costs ten months). Invoices are issued automatically once a day; trial
              schools and suspended schools are not invoiced. An invoice is due 14 days after its period starts; still unpaid 30 days after that, it suspends
              the school until it is paid (unless the school is exempted).
            </p>
          </div>
          <button type="button" className={smallPrimaryButton} disabled={running.isLoading} onClick={() => void runNow()}>
            {running.isLoading ? "Running…" : "Run billing now"}
          </button>
        </div>
        <Notice message={message} />

        {totals && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Total label="Open" value={money(totals.open.amount)} note={`${totals.open.count} invoice${totals.open.count === 1 ? "" : "s"}`} />
            <Total label="Overdue" value={money(totals.overdue.amount)} note={`${totals.overdue.count} invoice${totals.overdue.count === 1 ? "" : "s"}`} warn={totals.overdue.count > 0} />
            <Total label="Paid this year" value={money(totals.paidThisYear)} note="by payment date" />
          </div>
        )}

        <section className="rounded-xl border border-line bg-white p-5">
          <h2 className="font-semibold">Schools</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="py-2 pr-3 font-medium">School</th>
                  <th className="py-2 pr-3 font-medium">Plan</th>
                  <th className="py-2 pr-3 font-medium">Billed</th>
                  <th className="py-2 pr-3 font-medium">Per month</th>
                  <th className="py-2 pr-3 font-medium">Next invoice</th>
                  <th className="py-2 pr-3 font-medium">Owes</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(overview.data?.schools ?? []).map((s) => (
                  <SchoolRow key={s.school.id} school={s} onDone={setMessage} />
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-line bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">Invoices</h2>
            <div role="tablist" aria-label="Show" className="flex flex-wrap gap-1">
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  role="tab"
                  aria-selected={filter === f.value}
                  onClick={() => setFilter(f.value)}
                  className={`rounded-full px-3 py-1 text-xs font-medium ${filter === f.value ? "bg-brand text-white" : "bg-ground text-muted hover:text-ink"}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          {(invoices.data ?? []).length === 0 ? (
            <p className="mt-3 text-sm text-muted">{invoices.isLoading ? "Loading…" : "No invoices here."}</p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {(invoices.data ?? []).map((i) => (
                <InvoiceRow key={i.id} invoice={i} onDone={setMessage} />
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}

function Total({ label, value, note, warn }: { label: string; value: string; note: string; warn?: boolean }) {
  return (
    <div className={`rounded-xl border p-4 ${warn ? "border-err/30 bg-err-bg" : "border-line bg-white"}`}>
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-1 text-xl font-semibold ${warn ? "text-err" : ""}`}>{value}</p>
      <p className="text-xs text-muted">{note}</p>
    </div>
  );
}

function SchoolRow({ school: s, onDone }: { school: SchoolBilling; onDone: (m: Message) => void }) {
  const [editing, setEditing] = useState(false);
  const [cycle, setCycle] = useState<BillingCycle>(s.cycle);
  const [price, setPrice] = useState(s.price === null ? "" : String(s.price));
  const [autoSuspend, setAutoSuspend] = useState(s.autoSuspend);
  const [save, saving] = useSetSchoolBillingMutation();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const r = await save({ schoolId: s.school.id, cycle, price: price.trim() === "" ? null : Number(price), autoSuspend }).unwrap();
      setEditing(false);
      onDone({ kind: "ok", text: `${r.school.name}: billed ${r.cycleName.toLowerCase()}${r.monthly === null ? ", no price yet" : `, ${money(r.monthly)} a month`}. Applies from the next invoice.` });
    } catch (err) {
      onDone({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <>
      <tr>
        <td className="py-2 pr-3">
          {s.school.name}
          {s.status !== "active" && (
            <span className="ml-2">
              <Badge tone="muted">{s.suspendedReason === "overdue" ? "suspended: unpaid invoice" : s.status}</Badge>
            </span>
          )}
          {!s.autoSuspend && <span className="block text-xs text-muted">never suspended automatically</span>}
          {s.autoSuspend && s.autoSuspendPausedUntil && <span className="block text-xs text-muted">automatic suspension paused until {day(s.autoSuspendPausedUntil)}</span>}
        </td>
        <td className="py-2 pr-3">{s.planName}</td>
        <td className="py-2 pr-3">{s.cycleName}</td>
        <td className="py-2 pr-3">
          {s.monthly === null ? <span className="text-err">not set</span> : money(s.monthly)}
          {s.price !== null && <span className="ml-1 text-xs text-muted">(own price)</span>}
        </td>
        <td className="py-2 pr-3">{s.billedUntil ? day(s.billedUntil) : "next run"}</td>
        <td className="py-2 pr-3">
          {s.open.count === 0 ? (
            <span className="text-muted">nothing</span>
          ) : (
            <>
              {money(s.open.amount)}
              {s.overdue.count > 0 && <span className="ml-1 text-xs font-semibold text-err">{s.overdue.count} overdue</span>}
              {s.status === "active" && s.suspendsOn && <span className="block text-xs text-muted">suspends on {day(s.suspendsOn)} if unpaid</span>}
            </>
          )}
        </td>
        <td className="py-2 text-right">
          <button type="button" className={smallButton} onClick={() => setEditing(!editing)} aria-expanded={editing}>
            {editing ? "Cancel" : "Billing"}
          </button>
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={7} className="pb-3">
            <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-end gap-2 rounded-lg bg-ground p-3">
              <label className="text-xs text-muted">
                Billed
                <select className={`${inputClass} mt-1 block`} value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)}>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="yearly">Yearly (10 months)</option>
                </select>
              </label>
              <label className="text-xs text-muted">
                Own monthly price (XAF)
                <input className={`${inputClass} mt-1 block w-40`} type="number" min={0} step={1} placeholder="the plan's" value={price} onChange={(e) => setPrice(e.target.value)} />
              </label>
              <label className="flex items-center gap-2 self-center text-xs">
                <input type="checkbox" checked={autoSuspend} onChange={(e) => setAutoSuspend(e.target.checked)} />
                Suspend automatically when an invoice is unpaid 30 days after its due date
              </label>
              <button type="submit" className={smallPrimaryButton} disabled={saving.isLoading}>
                Save
              </button>
              <p className="w-full text-xs text-muted">Leave the price empty to use the plan&apos;s. Changes apply from the next invoice; issued invoices keep their amount.</p>
            </form>
          </td>
        </tr>
      )}
    </>
  );
}

function InvoiceRow({ invoice: i, onDone }: { invoice: PlatformInvoice; onDone: (m: Message) => void }) {
  const [action, setAction] = useState<"pay" | "void" | null>(null);
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState("");
  const [reason, setReason] = useState("");
  const [pay, paying] = usePayPlatformInvoiceMutation();
  const [voidIt, voiding] = useVoidPlatformInvoiceMutation();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      if (action === "pay") {
        await pay({ id: i.id, reference, paidOn: paidOn || undefined }).unwrap();
        onDone({ kind: "ok", text: `${i.number} marked paid.` });
      } else {
        await voidIt({ id: i.id, reason }).unwrap();
        onDone({ kind: "ok", text: `${i.number} voided.` });
      }
      setAction(null);
    } catch (err) {
      onDone({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <li className="py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-medium">
            <span className="font-mono">{i.number}</span>
            {i.school && <span> · {i.school.name}</span>}
          </p>
          <p className="text-xs text-muted">
            {i.planName}, {i.cycleName.toLowerCase()}: {day(i.periodStart)} to {day(i.periodLast)} · due {day(i.dueOn)}
            {i.suspendsOn && i.overdue && ` · suspends the school from ${day(i.suspendsOn)}`} · issued by {i.issuedByName}
          </p>
          {i.status === "paid" && (
            <p className="text-xs text-muted">
              Paid {i.paidOn ? day(i.paidOn) : ""} · <span className="font-mono">{i.paymentReference}</span> · recorded by {i.settledByName}
            </p>
          )}
          {i.status === "void" && (
            <p className="text-xs text-muted">
              Voided by {i.settledByName}: {i.voidReason}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono">{money(i.amount, i.currency)}</span>
          {i.status === "paid" ? <Badge tone="ok">Paid</Badge> : i.status === "void" ? <Badge tone="muted">Voided</Badge> : i.overdue ? <OverdueBadge /> : <Badge>Open</Badge>}
          {i.status === "open" && (
            <>
              <button type="button" className={smallButton} onClick={() => setAction(action === "pay" ? null : "pay")} aria-expanded={action === "pay"}>
                Mark paid
              </button>
              <button type="button" className={smallButton} onClick={() => setAction(action === "void" ? null : "void")} aria-expanded={action === "void"}>
                Void
              </button>
            </>
          )}
        </div>
      </div>
      {action && (
        <form onSubmit={(e) => void submit(e)} className="mt-2 flex flex-wrap items-end gap-2 rounded-lg bg-ground p-3">
          {action === "pay" ? (
            <>
              <label className="text-xs text-muted">
                Payment reference
                <input className={`${inputClass} mt-1 block w-56`} required minLength={3} maxLength={80} placeholder="Bank transfer, MoMo ID…" value={reference} onChange={(e) => setReference(e.target.value)} />
              </label>
              <label className="text-xs text-muted">
                Paid on (empty: today)
                <input className={`${inputClass} mt-1 block`} type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
              </label>
            </>
          ) : (
            <label className="text-xs text-muted">
              Reason for voiding
              <input className={`${inputClass} mt-1 block w-80`} required minLength={10} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
          <button type="submit" className={smallPrimaryButton} disabled={paying.isLoading || voiding.isLoading}>
            {action === "pay" ? "Record payment" : "Void invoice"}
          </button>
        </form>
      )}
    </li>
  );
}

function OverdueBadge() {
  return <span className="rounded-full bg-err-bg px-2 py-0.5 text-xs font-semibold text-err">Overdue</span>;
}

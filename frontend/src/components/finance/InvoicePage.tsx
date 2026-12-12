"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { francs } from "@/lib/api/financeApi";
import { useGetInvoiceQuery, useVoidInvoiceMutation } from "@/lib/api/reductionsApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { useTier } from "@/lib/tiers";
import { Notice, dangerButton, type Message } from "@/components/academic/academicUi";

const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

/**
 * /finance/invoices/[id] — one invoice, ready to print on an A4 page: the
 * fees of the year line by line with each award and discount, what was
 * already paid and what is owed. It shows what was owed on the day it was
 * issued; a voided invoice prints with VOID across it.
 */
export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const canView = useCan(PERMISSIONS.financeView);
  const canIssue = useCan(PERMISSIONS.invoiceIssue);
  const modules = useActiveModules();
  const active = modules.codes.has("finance");
  const invoice = useGetInvoiceQuery(id, { skip: !canView || !active });
  const { words } = useTier();
  const r = invoice.data;

  let blocked: string | null = null;
  if (!canView) blocked = "You do not have permission to see invoices.";
  else if (!modules.isLoading && !active) blocked = "The Finance module is not active for your school.";

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-8 print:max-w-none print:p-0">
        <div className="flex items-center justify-between gap-3 print:hidden">
          <Link href="/finance" className="text-sm font-medium text-brand hover:underline">
            ← Fees &amp; payments
          </Link>
          {r && (
            <button type="button" onClick={() => window.print()} className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark">
              Print the invoice
            </button>
          )}
        </div>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : invoice.isLoading || modules.isLoading ? (
          <p className="mt-6 text-sm text-muted">Loading…</p>
        ) : invoice.error ? (
          <p role="alert" className="mt-6 text-sm text-err">
            {apiErrorMessage(invoice.error)}
          </p>
        ) : r ? (
          <>
            {!r.voided && r.balanceNow !== r.balance && (
              <p className="mt-4 rounded-lg bg-ground p-3 text-sm print:hidden">
                Since this invoice, the balance has changed: {francs(r.balanceNow)} is owed today. Issue a new invoice to print the current figures.
              </p>
            )}
            <article
              aria-label={`Invoice ${r.number}`}
              className="relative mt-6 overflow-hidden rounded-lg border border-line bg-white p-8 text-[13px] text-ink shadow-sm print:mt-0 print:rounded-none print:border-0 print:p-0 print:shadow-none"
            >
              {r.voided && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center text-[110px] font-black tracking-widest text-err/15 select-none"
                  style={{ transform: "rotate(-25deg)" }}
                >
                  VOID
                </div>
              )}
              <div className="flex items-start justify-between gap-4 border-b-2 border-ink pb-3">
                <div>
                  <p className="text-lg leading-tight font-bold">{r.school.name}</p>
                  <p className="text-xs text-muted">Academic year {r.year.name}</p>
                </div>
                <div className="text-right">
                  <p className="text-base font-bold tracking-wide uppercase">Invoice</p>
                  <p className="font-mono text-sm">{r.number}</p>
                  <p className="text-xs text-muted">{day(r.issuedOn)}</p>
                </div>
              </div>

              <dl className="mt-4 grid grid-cols-[10rem_minmax(0,1fr)] gap-y-1.5">
                <dt className="text-muted">To the family of</dt>
                <dd>
                  <span className="font-semibold">{r.student.fullName}</span>
                  <span className="ml-2 font-mono text-xs text-muted">{r.student.matricule}</span>
                </dd>
                <dt className="text-muted">{words.group}</dt>
                <dd>{r.section || "—"}</dd>
              </dl>

              <table className="mt-5 w-full text-left">
                <thead className="border-b border-ink/40 text-[11px] tracking-wider text-muted uppercase">
                  <tr>
                    <th className="py-1.5 font-semibold">Fee</th>
                    <th className="py-1.5 font-semibold">Due</th>
                    <th className="py-1.5 text-right font-semibold">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {r.lines.map((l, i) => (
                    <tr key={i} className="border-b border-ink/10 align-top">
                      <td className="py-1.5">
                        {l.name}
                        {l.reductions.map((x, k) => (
                          <span key={k} className="block pl-3 text-xs text-muted">
                            {x.label}: − {francs(x.amount)}
                          </span>
                        ))}
                      </td>
                      <td className="py-1.5">{l.dueDate ? day(l.dueDate) : "—"}</td>
                      <td className="py-1.5 text-right font-mono">
                        {l.net !== l.amount && <span className="block text-xs text-muted line-through">{francs(l.amount)}</span>}
                        {francs(l.net)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="mt-4 ml-auto w-72 space-y-1">
                {r.reduced > 0 && (
                  <>
                    <p className="flex justify-between">
                      <span className="text-muted">Fees before reductions</span>
                      <span className="font-mono">{francs(r.gross)}</span>
                    </p>
                    <p className="flex justify-between">
                      <span className="text-muted">Scholarships and discounts</span>
                      <span className="font-mono">− {francs(r.reduced)}</span>
                    </p>
                  </>
                )}
                <p className="flex justify-between font-semibold">
                  <span>Fees of the year</span>
                  <span className="font-mono">{francs(r.net)}</span>
                </p>
                <p className="flex justify-between">
                  <span className="text-muted">Already paid</span>
                  <span className="font-mono">− {francs(r.paid)}</span>
                </p>
                <p className="flex justify-between border-t-2 border-ink pt-1 text-base font-bold">
                  <span>Amount owed</span>
                  <span className="font-mono">{francs(r.balance)}</span>
                </p>
                {r.overdue > 0 && <p className="text-right text-xs font-semibold text-err">of which {francs(r.overdue)} is already past due</p>}
              </div>

              {r.voided && (
                <p className="mt-4 rounded-lg bg-err-bg p-3 text-sm text-err">
                  Voided on {new Date(r.voided.at).toLocaleDateString()} by {r.voided.by}: {r.voided.reason}. This invoice is not valid.
                </p>
              )}

              <p className="mt-6 text-[11px] text-muted">
                Pay at the school&apos;s finance office, by mobile money or by bank transfer, quoting the invoice number and the matricule. Every payment is given a numbered receipt.
              </p>
              <div className="mt-8 grid grid-cols-2 gap-8 text-center text-[11px] text-muted">
                <div>
                  <div className="h-12 border-b border-ink/40" />
                  <p className="mt-1">Issued by {r.issuedBy}</p>
                </div>
                <div>
                  <div className="h-12 border-b border-ink/40" />
                  <p className="mt-1">School stamp</p>
                </div>
              </div>
            </article>
            {canIssue && !r.voided && <VoidInvoice id={r.id} />}
          </>
        ) : null}
      </main>
    </div>
  );
}

function VoidInvoice({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<Message>(null);
  const [voidIt, { isLoading }] = useVoidInvoiceMutation();

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await voidIt({ id, reason }).unwrap();
      setOpen(false);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="mt-4 print:hidden">
      {open ? (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <label className="block flex-1 text-xs font-medium text-muted">
            Reason for voiding (at least 10 characters)
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              minLength={10}
              maxLength={300}
              className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink"
            />
          </label>
          <button type="submit" className={dangerButton} disabled={isLoading}>
            Void the invoice
          </button>
        </form>
      ) : (
        <button type="button" className={dangerButton} onClick={() => setOpen(true)}>
          Void this invoice
        </button>
      )}
      <Notice message={message} />
    </div>
  );
}

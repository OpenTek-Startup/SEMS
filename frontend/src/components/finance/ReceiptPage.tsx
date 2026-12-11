"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { francs, methodLabel, useGetReceiptQuery } from "@/lib/api/financeApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { useTier } from "@/lib/tiers";

/**
 * /finance/receipts/[id] — one payment receipt, ready to print (half an A4
 * page). A voided payment prints with VOID across it and the reason, so it
 * cannot be passed off as a valid receipt.
 */
export default function ReceiptPage() {
  const { id } = useParams<{ id: string }>();
  const canView = useCan(PERMISSIONS.financeView);
  const modules = useActiveModules();
  const active = modules.codes.has("finance");
  const receipt = useGetReceiptQuery(id, { skip: !canView || !active });
  const { words } = useTier();
  const r = receipt.data;

  let blocked: string | null = null;
  if (!canView) blocked = "You do not have permission to see receipts.";
  else if (!modules.isLoading && !active) blocked = "The Finance module is not active for your school.";

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-8 print:max-w-none print:p-0">
        <div className="flex items-center justify-between gap-3 print:hidden">
          <Link href="/finance" className="text-sm font-medium text-brand hover:underline">
            ← Fees &amp; payments
          </Link>
          {r && (
            <button
              type="button"
              onClick={() => window.print()}
              className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark"
            >
              Print the receipt
            </button>
          )}
        </div>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : receipt.isLoading || modules.isLoading ? (
          <p className="mt-6 text-sm text-muted">Loading…</p>
        ) : receipt.error ? (
          <p role="alert" className="mt-6 text-sm text-err">
            {apiErrorMessage(receipt.error)}
          </p>
        ) : r ? (
          <article
            aria-label={`Receipt ${r.payment.receiptNumber}`}
            className="relative mt-6 overflow-hidden rounded-lg border border-line bg-white p-8 text-[13px] text-ink shadow-sm print:mt-0 print:rounded-none print:border-0 print:p-0 print:shadow-none"
          >
            {r.payment.voided && (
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
                <p className="text-base font-bold tracking-wide uppercase">Payment receipt</p>
                <p className="font-mono text-sm">{r.payment.receiptNumber}</p>
              </div>
            </div>

            <dl className="mt-4 grid grid-cols-[10rem_minmax(0,1fr)] gap-y-2">
              <dt className="text-muted">Date</dt>
              <dd>{new Date(`${r.payment.paidOn}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}</dd>
              <dt className="text-muted">Received from</dt>
              <dd>
                <span className="font-semibold">{r.student.fullName}</span>
                <span className="ml-2 font-mono text-xs text-muted">{r.student.matricule}</span>
              </dd>
              <dt className="text-muted">{words.group}</dt>
              <dd>{r.section?.label ?? "—"}</dd>
              <dt className="text-muted">Amount</dt>
              <dd className="text-2xl font-bold">{francs(r.payment.amount)}</dd>
              <dt className="text-muted">Paid by</dt>
              <dd>
                {methodLabel(r.payment.method)}
                {r.payment.reference && <span className="ml-2 font-mono text-xs">ref. {r.payment.reference}</span>}
              </dd>
              <dt className="text-muted">For</dt>
              <dd>School fees {r.year.name}</dd>
            </dl>

            <div className="mt-5 grid grid-cols-3 gap-2 rounded-lg border border-ink/20 p-3 text-center">
              <div>
                <p className="text-[10px] font-semibold tracking-wider text-muted uppercase">Fees of the year</p>
                <p className="font-mono font-semibold">{francs(r.balance.due)}</p>
              </div>
              <div>
                <p className="text-[10px] font-semibold tracking-wider text-muted uppercase">Paid to date</p>
                <p className="font-mono font-semibold">{francs(r.balance.paid)}</p>
              </div>
              <div>
                <p className="text-[10px] font-semibold tracking-wider text-muted uppercase">Still owed</p>
                <p className="font-mono font-semibold">{francs(r.balance.balance)}</p>
              </div>
            </div>

            {r.payment.voided && (
              <p className="mt-4 rounded-lg bg-err-bg p-3 text-sm text-err">
                Voided on {new Date(r.payment.voided.at).toLocaleDateString()} by {r.payment.voided.by}: {r.payment.voided.reason}. This
                receipt is not valid.
              </p>
            )}

            <div className="mt-8 grid grid-cols-2 gap-8 text-center text-[11px] text-muted">
              <div>
                <div className="h-12 border-b border-ink/40" />
                <p className="mt-1">Received by {r.payment.recordedBy}</p>
              </div>
              <div>
                <div className="h-12 border-b border-ink/40" />
                <p className="mt-1">School stamp</p>
              </div>
            </div>
            {r.verification && (
              <div className="mt-6 rounded-lg border border-ink/30 p-3 text-[11px]">
                <p>
                  Verification code: <span className="font-mono text-sm font-bold tracking-wider">{r.verification.code}</span>
                </p>
                <p className="mt-1 text-muted">
                  Anyone can check this receipt against the school&apos;s records at{" "}
                  <span className="font-mono">
                    {typeof window === "undefined" ? "" : window.location.origin}/verify-receipt
                  </span>{" "}
                  with the receipt number and this code. If the amount shown there differs from this paper, the paper was altered.
                </p>
              </div>
            )}
            <p className="mt-6 border-t border-ink/20 pt-2 text-[10px] text-muted">
              Printed by YESE on {new Date().toLocaleDateString()}. Keep this receipt: it is your proof of payment.
            </p>
          </article>
        ) : null}
      </main>
    </div>
  );
}

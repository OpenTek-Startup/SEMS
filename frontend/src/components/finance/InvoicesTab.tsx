"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetSectionsQuery } from "@/lib/api/academicApi";
import { francs } from "@/lib/api/financeApi";
import { useGetInvoicesQuery, useIssueInvoicesMutation } from "@/lib/api/reductionsApi";
import { useTier } from "@/lib/tiers";
import { Notice, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

/**
 * "Invoices": issue an invoice to every family of a class at once (those who
 * still owe, or everyone), and the invoices of the year. One student's
 * invoice is issued from their statement.
 */
export function InvoicesTab({ canIssue }: { canIssue: boolean }) {
  const { words } = useTier();
  const sections = useGetSectionsQuery();
  const [sectionId, setSectionId] = useState("");
  const [includePaid, setIncludePaid] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const invoices = useGetInvoicesQuery(sectionId ? { sectionId } : undefined);
  const [issue, { isLoading }] = useIssueInvoicesMutation();

  async function run(e: FormEvent) {
    e.preventDefault();
    if (!sectionId) return;
    try {
      const r = await issue({ sectionId, includePaid }).unwrap();
      setMessage({
        kind: "ok",
        text: r.issued.length === 0 ? "Nobody in this class owes anything: no invoice issued." : `${r.issued.length} invoice${r.issued.length === 1 ? "" : "s"} issued (${r.issued[0].number} to ${r.issued[r.issued.length - 1].number}).`,
      });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="mt-4">
      <form onSubmit={run} className="flex flex-wrap items-end gap-3">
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
        {canIssue && (
          <>
            <label className="flex items-center gap-2 pb-2 text-sm">
              <input type="checkbox" checked={includePaid} onChange={(e) => setIncludePaid(e.target.checked)} /> Also those who have paid everything
            </label>
            <button type="submit" className={smallPrimaryButton} disabled={!sectionId || isLoading}>
              {isLoading ? "Issuing…" : "Issue invoices for this class"}
            </button>
          </>
        )}
      </form>
      <Notice message={message} />
      {invoices.isLoading ? (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      ) : invoices.error ? (
        <p role="alert" className="mt-4 text-sm text-err">
          {apiErrorMessage(invoices.error)}
        </p>
      ) : (invoices.data?.invoices ?? []).length === 0 ? (
        <p className="mt-4 text-sm text-muted">No invoice issued yet.</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Number</th>
                <th className="px-3 py-2 font-medium">Issued</th>
                <th className="px-3 py-2 font-medium">Student</th>
                <th className="px-3 py-2 font-medium">{words.group}</th>
                <th className="px-3 py-2 text-right font-medium">Fees</th>
                <th className="px-3 py-2 text-right font-medium">Owed then</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {invoices.data!.invoices.map((i) => (
                <tr key={i.id} className={i.voided ? "text-muted line-through" : ""}>
                  <td className="px-3 py-2">
                    <Link href={`/finance/invoices/${i.id}`} className="font-mono text-xs text-brand hover:underline">
                      {i.number}
                    </Link>
                  </td>
                  <td className="px-3 py-2">{i.issuedOn}</td>
                  <td className="px-3 py-2">{i.student.fullName}</td>
                  <td className="px-3 py-2">{i.section}</td>
                  <td className="px-3 py-2 text-right font-mono">{francs(i.net)}</td>
                  <td className="px-3 py-2 text-right font-mono">{francs(i.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

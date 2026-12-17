"use client";

import { francs } from "@/lib/api/financeApi";
import { useGetStudentMomoRequestsQuery, type MomoRequest } from "@/lib/api/mobileMoneyApi";

const STATUS: Record<MomoRequest["status"], { label: string; tone: string }> = {
  pending: { label: "Waiting for approval", tone: "text-warn" },
  successful: { label: "Received", tone: "text-ok" },
  failed: { label: "Did not go through", tone: "text-err" },
  expired: { label: "Not approved in time", tone: "text-err" },
};

/**
 * A student's Mobile Money payments for the parent or student portal: the
 * ones waiting for approval, received (with the receipt) and not completed
 * (with the reason). Shows nothing when there are none or when Mobile Money
 * is not used by the school.
 */
export default function MomoHistory({ studentId }: { studentId: string }) {
  const { data } = useGetStudentMomoRequestsQuery(studentId);
  if (!data || data.length === 0) return null;
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-sm font-medium">Mobile Money payments ({data.length})</summary>
      <ul className="mt-2 space-y-2 text-sm">
        {data.map((r) => (
          <li key={r.id} className="flex flex-wrap justify-between gap-2">
            <span>
              <span className={`font-medium ${STATUS[r.status].tone}`}>{STATUS[r.status].label}</span>
              <span className="block text-xs text-muted">
                {new Date(r.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {r.operatorLabel}{r.operator === "card" ? "" : ` ${r.payer}`}
                {r.receipt && ` · receipt ${r.receipt.receiptNumber}`}
                {r.simulated && " · test (no money moved)"}
              </span>
              {(r.status === "failed" || r.status === "expired") && r.failureReason && <span className="block text-xs text-muted">{r.failureReason}</span>}
            </span>
            <span className="font-mono">{francs(r.amount)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

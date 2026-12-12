"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { francs, type Statement } from "@/lib/api/financeApi";
import {
  REDUCTION_KINDS,
  useGetInvoicesQuery,
  useGetReductionsQuery,
  useGrantReductionMutation,
  useIssueInvoicesMutation,
  useRevokeReductionMutation,
  type Reduction,
  type ReductionKind,
} from "@/lib/api/reductionsApi";
import { Notice, dangerButton, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

/** The fees of a student after awards and the sibling discount, line by line. */
export function FeeLines({ s }: { s: Statement }) {
  if (s.lines.length === 0) return <p className="mt-1 text-sm text-muted">No fee for this class.</p>;
  return (
    <ul className="mt-1 space-y-1 text-sm">
      {s.lines.map((l) => (
        <li key={l.feeItemId}>
          <div className="flex justify-between gap-3">
            <span>
              {l.name}
              {l.dueDate && <span className="ml-1 text-xs text-muted">due {l.dueDate}</span>}
            </span>
            <span className="font-mono">
              {l.net !== l.amount && <span className="mr-2 text-xs text-muted line-through">{francs(l.amount)}</span>}
              {francs(l.net)}
            </span>
          </div>
          {l.reductions.map((r) => (
            <p key={r.source} className="flex justify-between gap-3 pl-3 text-xs text-ok">
              <span>{r.label}</span>
              <span className="font-mono">− {francs(r.amount)}</span>
            </p>
          ))}
        </li>
      ))}
      {s.reduced > 0 && (
        <li className="flex justify-between gap-3 border-t border-line pt-1 text-xs text-muted">
          <span>Before reductions {francs(s.gross)}</span>
          <span>Reductions − {francs(s.reduced)}</span>
        </li>
      )}
    </ul>
  );
}

/**
 * The awards of one student (scholarships, bursaries…) with grant and revoke,
 * and the invoices issued to the family, in the statement panel.
 */
export function StudentAwards({ s, canManage, canInvoice }: { s: Statement; canManage: boolean; canInvoice: boolean }) {
  const awards = useGetReductionsQuery({ studentId: s.student.id, all: true });
  const invoices = useGetInvoicesQuery({ studentId: s.student.id });
  const [message, setMessage] = useState<Message>(null);
  const [granting, setGranting] = useState(false);
  const [issue, issuing] = useIssueInvoicesMutation();
  const router = useRouter();
  const list = awards.data?.reductions ?? [];

  async function invoice() {
    try {
      const r = await issue({ studentId: s.student.id }).unwrap();
      router.push(`/finance/invoices/${r.issued[0].id}`);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <>
      {s.sibling && s.sibling.percent > 0 && (
        <p className="mt-3 rounded-lg bg-ok-bg px-3 py-2 text-xs text-ok">
          Child {s.sibling.rank} of {s.sibling.size} in the family: {s.sibling.percent}% sibling discount.
        </p>
      )}
      <h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-muted">Scholarships &amp; bursaries</h3>
      {list.length === 0 ? (
        <p className="mt-1 text-sm text-muted">None.</p>
      ) : (
        <ul className="mt-1 space-y-2 text-sm">
          {list.map((r) => (
            <AwardRow key={r.id} award={r} canManage={canManage} onMessage={setMessage} />
          ))}
        </ul>
      )}
      {canManage && s.section && !granting && (
        <button type="button" className={`${smallButton} mt-2`} onClick={() => setGranting(true)}>
          Grant an award
        </button>
      )}
      {granting && <GrantForm s={s} onDone={(m) => { setMessage(m); if (m?.kind === "ok") setGranting(false); }} onCancel={() => setGranting(false)} />}

      <h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-muted">Invoices</h3>
      {(invoices.data?.invoices ?? []).length === 0 ? (
        <p className="mt-1 text-sm text-muted">No invoice issued yet.</p>
      ) : (
        <ul className="mt-1 space-y-0.5 text-sm">
          {invoices.data!.invoices.map((i) => (
            <li key={i.id} className={`flex justify-between gap-3 ${i.voided ? "text-muted line-through" : ""}`}>
              <Link href={`/finance/invoices/${i.id}`} className="font-mono text-xs text-brand hover:underline">
                {i.number}
              </Link>
              <span className="text-xs">
                {i.issuedOn} · {francs(i.balance)} owed then
              </span>
            </li>
          ))}
        </ul>
      )}
      {canInvoice && s.section && s.due > 0 && (
        <button type="button" className={`${smallButton} mt-2`} onClick={invoice} disabled={issuing.isLoading}>
          {issuing.isLoading ? "Issuing…" : "Issue an invoice"}
        </button>
      )}
      <Notice message={message} />
    </>
  );
}

function AwardRow({ award: r, canManage, onMessage }: { award: Reduction; canManage: boolean; onMessage: (m: Message) => void }) {
  const [revoking, setRevoking] = useState(false);
  const [reason, setReason] = useState("");
  const [revoke, { isLoading }] = useRevokeReductionMutation();

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await revoke({ id: r.id, reason }).unwrap();
      onMessage({ kind: "ok", text: `${r.label} revoked.` });
      setRevoking(false);
    } catch (err) {
      onMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <li className={r.revoked ? "text-muted" : ""}>
      <div className="flex justify-between gap-3">
        <span className={r.revoked ? "line-through" : "font-medium"}>
          {r.label} <span className="text-xs font-normal text-muted">({r.kindLabel})</span>
        </span>
        <span className="font-mono text-xs">{r.revoked ? "revoked" : `− ${francs(r.amount)}`}</span>
      </div>
      <p className="text-xs text-muted">
        {r.mode === "percent" ? `${r.value}%` : francs(r.value)} on {r.feeItem ? r.feeItem.name : "all fees"} · granted {r.grantedOn} by {r.grantedBy}
        {r.reason ? ` · ${r.reason}` : ""}
      </p>
      {r.revoked && <p className="text-xs">Revoked by {r.revoked.by}: {r.revoked.reason}</p>}
      {canManage && !r.revoked && !revoking && (
        <button type="button" className="text-xs text-err underline" onClick={() => setRevoking(true)}>
          Revoke
        </button>
      )}
      {revoking && (
        <form onSubmit={submit} className="mt-1 flex flex-wrap items-end gap-2">
          <label className="block flex-1 text-xs font-medium text-muted">
            Reason (at least 10 characters)
            <input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={10} maxLength={300} className={inputClass} />
          </label>
          <button type="submit" className={dangerButton} disabled={isLoading}>
            Revoke
          </button>
          <button type="button" className="text-xs text-muted underline" onClick={() => setRevoking(false)}>
            Cancel
          </button>
        </form>
      )}
    </li>
  );
}

function GrantForm({ s, onDone, onCancel }: { s: Statement; onDone: (m: Message) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<ReductionKind>("scholarship");
  const [label, setLabel] = useState("");
  const [mode, setMode] = useState<"percent" | "fixed">("percent");
  const [value, setValue] = useState("");
  const [feeItemId, setFeeItemId] = useState("");
  const [reason, setReason] = useState("");
  const [grant, { isLoading }] = useGrantReductionMutation();

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await grant({ studentId: s.student.id, kind, label: label.trim(), mode, value: Number(value), feeItemId: feeItemId || null, reason: reason.trim() || undefined }).unwrap();
      onDone({ kind: "ok", text: `${r.label} granted: ${francs(r.amount)} off this year.` });
    } catch (err) {
      onDone({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={submit} className="mt-2 space-y-2 rounded-lg border border-line p-3">
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs font-medium text-muted">
          Kind
          <select value={kind} onChange={(e) => setKind(e.target.value as ReductionKind)} className={inputClass}>
            {REDUCTION_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium text-muted">
          Name
          <input value={label} onChange={(e) => setLabel(e.target.value)} required minLength={2} maxLength={80} placeholder="Excellence scholarship" className={inputClass} />
        </label>
        <label className="block text-xs font-medium text-muted">
          As
          <select value={mode} onChange={(e) => setMode(e.target.value as "percent" | "fixed")} className={inputClass}>
            <option value="percent">A percentage</option>
            <option value="fixed">An amount in francs</option>
          </select>
        </label>
        <label className="block text-xs font-medium text-muted">
          {mode === "percent" ? "Percent" : "Francs"}
          <input type="number" min={1} max={mode === "percent" ? 100 : undefined} value={value} onChange={(e) => setValue(e.target.value)} required className={inputClass} />
        </label>
      </div>
      <label className="block text-xs font-medium text-muted">
        On
        <select value={feeItemId} onChange={(e) => setFeeItemId(e.target.value)} className={inputClass}>
          <option value="">All the student&apos;s fees</option>
          {s.lines.map((l) => (
            <option key={l.feeItemId} value={l.feeItemId}>
              {l.name} ({francs(l.amount)})
            </option>
          ))}
        </select>
      </label>
      <label className="block text-xs font-medium text-muted">
        Reason or decision (optional)
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className={inputClass} />
      </label>
      <div className="flex gap-2">
        <button type="submit" className={smallPrimaryButton} disabled={isLoading}>
          Grant
        </button>
        <button type="button" className="text-sm text-muted underline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

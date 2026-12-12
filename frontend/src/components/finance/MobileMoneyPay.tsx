"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { francs } from "@/lib/api/financeApi";
import {
  mobileMoneyApi,
  useGetMomoOptionsQuery,
  useGetMomoRequestQuery,
  useLazyGetOperatorOfQuery,
  useStartMomoMutation,
  type MomoOperator,
  type MomoRequest,
} from "@/lib/api/mobileMoneyApi";
import { Notice, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";
const labelClass = "block text-xs font-medium text-muted";

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * Paying school fees by Mobile Money (FR-FN-03), for a parent or student in
 * the portal and for the bursar at the desk ("desk": the prompt goes to the
 * parent's phone). Nothing shows when the school does not take Mobile Money.
 * While the payer has not answered, the page asks again every few seconds.
 */
export default function MobileMoneyPay({ studentId, desk = false }: { studentId: string; desk?: boolean }) {
  const options = useGetMomoOptionsQuery(studentId);
  const [startedId, setStartedId] = useState<string | null>(null);
  const [closedId, setClosedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const o = options.data;
  const waitingId = o?.pending?.id ?? null;
  const activeId = startedId ?? (waitingId && waitingId !== closedId ? waitingId : null);
  // The last answer (from the cache) decides whether to keep asking: polling stops once the request has an answer.
  const cached = mobileMoneyApi.endpoints.getMomoRequest.useQueryState(activeId ?? "", { skip: !activeId }).data;
  const answered = Boolean(cached && cached.status !== "pending" && (cached.status !== "successful" || cached.receipt));
  const request = useGetMomoRequestQuery(activeId ?? "", { skip: !activeId, pollingInterval: activeId && !answered ? 4000 : 0 });
  const current = activeId ? request.data : undefined;

  if (!o?.open) return null;

  const close = () => {
    setClosedId(activeId);
    setStartedId(null);
  };

  return (
    <div className="mt-3 rounded-lg border border-line p-3">
      {current ? (
        <RequestCard request={current} desk={desk} onClose={close} />
      ) : formOpen ? (
        <PayForm
          studentId={studentId}
          balance={o.balance}
          min={o.min}
          max={o.max}
          operators={o.operators}
          simulated={o.simulated}
          desk={desk}
          onStarted={(r) => {
            setStartedId(r.id);
            setFormOpen(false);
          }}
          onCancel={() => setFormOpen(false)}
        />
      ) : o.balance > 0 ? (
        <button type="button" className={smallPrimaryButton} onClick={() => setFormOpen(true)}>
          {desk ? "Send a Mobile Money request" : "Pay with Mobile Money"}
        </button>
      ) : null}
      {request.error && activeId && (
        <p role="alert" className="mt-2 text-xs text-err">
          {apiErrorMessage(request.error)}
        </p>
      )}
    </div>
  );
}

function RequestCard({ request: r, desk, onClose }: { request: MomoRequest; desk: boolean; onClose: () => void }) {
  if (r.status === "pending") {
    return (
      <div role="status" aria-live="polite">
        <p className="text-sm font-semibold">
          Waiting for approval: {francs(r.amount)} from {r.payer} ({r.operatorLabel})
        </p>
        <p className="mt-1 text-xs text-muted">
          {desk ? "Ask the payer to approve" : "Approve"} the payment on the phone by entering the Mobile Money PIN. If no prompt appears, open the Mobile Money menu to find
          payments waiting for approval. This updates by itself; the request expires at {time(r.expiresAt)}.
        </p>
        {r.simulated && <p className="mt-1 text-xs text-warn">Demonstration: no money moves. It is approved by itself in a few seconds.</p>}
        <span className="mt-2 inline-block h-2 w-24 animate-pulse rounded-full bg-brand/40" aria-hidden />
      </div>
    );
  }
  if (r.status === "successful") {
    return (
      <div role="status">
        <p className="text-sm font-semibold text-ok">Paid: {francs(r.amount)} by {r.operatorLabel}.</p>
        <p className="mt-1 text-xs text-muted">
          {r.receipt ? `Receipt ${r.receipt.receiptNumber}` : "The receipt is being made…"}
          {r.transactionId && ` · transaction ${r.transactionId}`}
          {r.simulated && " · demonstration"}
        </p>
        <button type="button" className={`${smallButton} mt-2`} onClick={onClose}>
          Done
        </button>
      </div>
    );
  }
  return (
    <div role="alert">
      <p className="text-sm font-semibold text-err">
        {r.status === "expired" ? "Not approved in time" : "Not paid"}: {francs(r.amount)} from {r.payer}
      </p>
      <p className="mt-1 text-xs text-muted">{r.failureReason ?? "The payment did not go through."} Nothing was taken.</p>
      <button type="button" className={`${smallButton} mt-2`} onClick={onClose}>
        Try again
      </button>
    </div>
  );
}

function PayForm(props: {
  studentId: string;
  balance: number;
  min: number;
  max: number;
  operators: { code: MomoOperator; label: string }[];
  simulated: boolean;
  desk: boolean;
  onStarted: (r: MomoRequest) => void;
  onCancel: () => void;
}) {
  const [start, starting] = useStartMomoMutation();
  const [guess] = useLazyGetOperatorOfQuery();
  const [amount, setAmount] = useState(String(props.balance));
  const [phone, setPhone] = useState("");
  const [operator, setOperator] = useState<MomoOperator>(props.operators[0]?.code ?? "mtn");
  const [message, setMessage] = useState<Message>(null);

  async function suggest() {
    if (phone.replace(/\D/g, "").length < 9) return;
    const r = await guess(phone).unwrap().catch(() => null);
    if (r?.operator && props.operators.some((o) => o.code === r.operator)) setOperator(r.operator);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const r = await start({ studentId: props.studentId, amount: Number(amount), phone, operator }).unwrap();
      props.onStarted(r);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={submit}>
      <h4 className="text-sm font-semibold">{props.desk ? "Mobile Money request to the payer's phone" : "Pay with Mobile Money"}</h4>
      <p className="mt-1 text-xs text-muted">
        Still owed: {francs(props.balance)}. You can pay part of it ({francs(props.min)} at least).
      </p>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        <label className={labelClass}>
          Amount (FCFA)
          <input className={inputClass} type="number" required min={props.min} max={props.max} step={1} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className={labelClass}>
          Mobile Money number
          <input
            className={inputClass}
            required
            inputMode="tel"
            autoComplete="tel"
            placeholder="677 12 34 56"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            onBlur={() => void suggest()}
          />
        </label>
        <fieldset>
          <legend className={labelClass}>Operator</legend>
          <div className="mt-2 flex flex-wrap gap-3 text-sm">
            {props.operators.map((o) => (
              <label key={o.code} className="flex items-center gap-1">
                <input type="radio" name="operator" value={o.code} checked={operator === o.code} onChange={() => setOperator(o.code)} />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      {props.simulated && <p className="mt-2 text-xs text-warn">Demonstration mode: no money moves. Numbers ending in 00 are declined, in 99 never answered.</p>}
      <div className="mt-3 flex gap-2">
        <button type="submit" className={smallPrimaryButton} disabled={starting.isLoading}>
          {starting.isLoading ? "Sending…" : `Send the request for ${francs(Number(amount) || 0)}`}
        </button>
        <button type="button" className={smallButton} onClick={props.onCancel}>
          Cancel
        </button>
      </div>
      <Notice message={message} />
    </form>
  );
}

"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { francs } from "@/lib/api/financeApi";
import {
  MOMO_STATUS_LABEL,
  useCheckMomoRequestsMutation,
  useGetMomoAccountQuery,
  useGetMomoRequestsQuery,
  useSetMomoAccountMutation,
  useTestMomoAccountMutation,
  type MomoAccount,
  type MomoProvider,
  type MomoStatus,
} from "@/lib/api/mobileMoneyApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { Badge, Notice, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";
const labelClass = "block text-xs font-medium text-muted";

const TONE: Record<MomoStatus, "ok" | "brand" | "muted"> = { successful: "ok", pending: "brand", failed: "muted", expired: "muted" };
const when = (iso: string) => new Date(iso).toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Finance → Mobile Money (FR-FN-03): every request with its status and
 * receipt, the totals received, a "check now" for requests still waiting,
 * and, for finance.mobile_money.manage, the school's provider and keys.
 */
export function MobileMoneyTab() {
  const canManage = useCan(PERMISSIONS.mobileMoneyManage);
  const [status, setStatus] = useState<MomoStatus | "">("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const list = useGetMomoRequestsQuery({ status, from, to });
  const [check, checking] = useCheckMomoRequestsMutation();
  const [message, setMessage] = useState<Message>(null);
  const d = list.data;

  async function checkNow() {
    try {
      const r = await check().unwrap();
      setMessage({ kind: "ok", text: r.checked === 0 ? "No request is waiting." : `${r.checked} request(s) checked with the provider, ${r.changed} changed.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="mt-6 space-y-6">
      {canManage && <AccountPanel />}
      <section aria-labelledby="momo-list" className="rounded-xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="momo-list" className="font-semibold">
              Mobile Money payments
            </h2>
            <p className="mt-1 text-sm text-muted">Each approved request becomes a normal receipt. Requests not approved within 15 minutes expire; nothing is taken.</p>
          </div>
          <button type="button" className={smallButton} onClick={() => void checkNow()} disabled={checking.isLoading}>
            {checking.isLoading ? "Checking…" : "Check waiting requests now"}
          </button>
        </div>
        <div className="mt-4 flex flex-wrap gap-3">
          <label className={labelClass}>
            Status
            <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as MomoStatus | "")}>
              <option value="">All</option>
              {(Object.keys(MOMO_STATUS_LABEL) as MomoStatus[]).map((k) => (
                <option key={k} value={k}>
                  {MOMO_STATUS_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className={labelClass}>
            From
            <input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className={labelClass}>
            To
            <input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        <Notice message={message} />
        {list.error && (
          <p role="alert" className="mt-3 text-sm text-err">
            {apiErrorMessage(list.error)}
          </p>
        )}
        {d && (
          <>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-4">
              <Stat label="Received" value={francs(d.totals.received)} hint={`${d.totals.count.successful} payment(s)`} />
              <Stat label="Waiting" value={francs(d.totals.pending)} hint={`${d.totals.count.pending} request(s)`} />
              <Stat label="Not paid" value={String(d.totals.count.failed)} hint="declined or refused" />
              <Stat label="Expired" value={String(d.totals.count.expired)} hint="not approved in time" />
            </dl>
            {d.requests.length === 0 ? (
              <p className="mt-4 text-sm text-muted">No Mobile Money payment yet.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted">
                      <th className="py-1 pr-3 font-medium">When</th>
                      <th className="py-1 pr-3 font-medium">Student</th>
                      <th className="py-1 pr-3 font-medium">Payer</th>
                      <th className="py-1 pr-3 text-right font-medium">Amount</th>
                      <th className="py-1 pr-3 font-medium">Status</th>
                      <th className="py-1 font-medium">Receipt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {d.requests.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 pr-3 text-xs text-muted">{when(r.createdAt)}</td>
                        <td className="py-2 pr-3">
                          {r.student.fullName} <span className="text-xs text-muted">{r.student.matricule}</span>
                        </td>
                        <td className="py-2 pr-3 text-xs">
                          {r.operator === "card" ? r.operatorLabel : `${r.payer} · ${r.operatorLabel}`}
                          <span className="block text-muted">
                            {r.requestedVia === "desk" ? `at the desk by ${r.requestedBy}` : `portal, ${r.requestedBy}`}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-right font-mono">{francs(r.amount)}</td>
                        <td className="py-2 pr-3">
                          <Badge tone={TONE[r.status]}>{MOMO_STATUS_LABEL[r.status]}</Badge>
                          {r.simulated && <span className="ml-1 text-xs text-warn">demo</span>}
                          {r.failureReason && r.status !== "successful" && <span className="block text-xs text-muted">{r.failureReason}</span>}
                        </td>
                        <td className="py-2 text-xs">
                          {r.receipt ? (
                            <Link href={`/finance/receipts/${r.receipt.paymentId}`} className="font-mono text-brand hover:underline">
                              {r.receipt.receiptNumber}
                            </Link>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                          {r.transactionId && <span className="block font-mono text-muted">{r.transactionId}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-lg bg-ground p-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 font-semibold">{value}</dd>
      <dd className="text-xs text-muted">{hint}</dd>
    </div>
  );
}

/** The school's provider and keys. Keys are never shown again once saved: only a hint. */
function AccountPanel() {
  const account = useGetMomoAccountQuery();
  if (account.error) {
    return (
      <p role="alert" className="text-sm text-err">
        {apiErrorMessage(account.error)}
      </p>
    );
  }
  if (!account.data) return <p className="text-sm text-muted">Loading…</p>;
  return <AccountForm key={account.data.updatedAt ?? "new"} account={account.data} />;
}

function AccountForm({ account }: { account: MomoAccount }) {
  const [save, saving] = useSetMomoAccountMutation();
  const [test, testing] = useTestMomoAccountMutation();
  const [provider, setProvider] = useState<MomoProvider>(account.provider ?? (account.simulatorAllowed ? "simulator" : "mtn_momo"));
  const [environment, setEnvironment] = useState(account.environment);
  const [enabled, setEnabled] = useState(account.enabled);
  const [portal, setPortal] = useState(account.portal);
  const [keys, setKeys] = useState({ apiUser: "", apiKey: "", subscriptionKey: "" });
  const [message, setMessage] = useState<Message>(null);
  const mtn = provider === "mtn_momo";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = keys.apiUser || keys.apiKey || keys.subscriptionKey;
    try {
      await save({ provider, environment: mtn ? environment : "sandbox", enabled, portal, ...(mtn && typed ? keys : {}) }).unwrap();
      setKeys({ apiUser: "", apiKey: "", subscriptionKey: "" });
      setMessage({ kind: "ok", text: "Mobile Money settings saved." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function tryKeys() {
    try {
      const r = await test().unwrap();
      setMessage({ kind: r.ok ? "ok" : "error", text: r.message });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-line bg-white p-5">
      <h2 className="font-semibold">The school&apos;s online payment account</h2>
      <p className="mt-1 text-sm text-muted">
        Payments go straight to the school&apos;s own merchant account. MTN Mobile Money takes MTN numbers; the simulator also shows Orange Money and bank cards
        (cards from the parent or student portal only). {account.updatedBy && `Last changed by ${account.updatedBy}.`}
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className={labelClass}>
          Provider
          <select className={inputClass} value={provider} onChange={(e) => setProvider(e.target.value as MomoProvider)}>
            <option value="mtn_momo">MTN Mobile Money (Collections API)</option>
            {account.simulatorAllowed && <option value="simulator">Simulator: MTN, Orange Money and cards (demonstration, no money)</option>}
          </select>
        </label>
        {mtn && (
          <label className={labelClass}>
            Environment
            <select className={inputClass} value={environment} onChange={(e) => setEnvironment(e.target.value as "sandbox" | "production")}>
              <option value="sandbox">Sandbox (MTN test platform)</option>
              <option value="production">Production (real money)</option>
            </select>
          </label>
        )}
        <div className="flex flex-col justify-end gap-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Take Mobile Money payments
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={portal} onChange={(e) => setPortal(e.target.checked)} />
            Parents and students may pay from the portal
          </label>
        </div>
      </div>
      {mtn && (
        <fieldset className="mt-4 rounded-lg border border-line p-4">
          <legend className="px-1 text-xs font-medium text-muted">
            MTN keys {account.keysSet ? `(saved, API user ${account.keyHint}; leave empty to keep them)` : "(required)"}
          </legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className={labelClass}>
              API user
              <input className={inputClass} autoComplete="off" value={keys.apiUser} onChange={(e) => setKeys({ ...keys, apiUser: e.target.value })} />
            </label>
            <label className={labelClass}>
              API key
              <input className={inputClass} type="password" autoComplete="new-password" value={keys.apiKey} onChange={(e) => setKeys({ ...keys, apiKey: e.target.value })} />
            </label>
            <label className={labelClass}>
              Collections subscription key
              <input
                className={inputClass}
                type="password"
                autoComplete="new-password"
                value={keys.subscriptionKey}
                onChange={(e) => setKeys({ ...keys, subscriptionKey: e.target.value })}
              />
            </label>
          </div>
          <p className="mt-2 text-xs text-muted">
            The keys are stored encrypted and never shown again.{" "}
            {account.callbackUrl ? `MTN calls back at ${account.callbackUrl}/…` : "Set PUBLIC_API_URL on the server so MTN can call back; until then the page asks MTN itself."}
          </p>
        </fieldset>
      )}
      {provider === "simulator" && (
        <p className="mt-3 text-xs text-warn">The simulator moves no money: requests are approved by themselves after a few seconds (numbers ending in 00 are declined, in 99 never answered).</p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="submit" className={smallPrimaryButton} disabled={saving.isLoading}>
          {saving.isLoading ? "Saving…" : "Save"}
        </button>
        {account.provider === "mtn_momo" && account.keysSet && (
          <button type="button" className={smallButton} onClick={() => void tryKeys()} disabled={testing.isLoading}>
            {testing.isLoading ? "Testing…" : "Test the saved keys"}
          </button>
        )}
      </div>
      <Notice message={message} />
    </form>
  );
}

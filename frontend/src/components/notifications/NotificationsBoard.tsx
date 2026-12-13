"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useGetBroadcastQuery,
  useGetBroadcastsQuery,
  useGetChannelsQuery,
  useGetCreditsQuery,
  useSendAbsenceAlertsMutation,
  useSendBroadcastMutation,
  useSendFeeRemindersMutation,
  type SendResult,
} from "@/lib/api/notificationsApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { Badge, Notice, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";
const CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", sms: "SMS", email: "Email" };
const STATUS: Record<string, { label: string; tone: "ok" | "brand" | "muted" }> = {
  sent: { label: "Sent", tone: "ok" },
  failed: { label: "Failed", tone: "brand" },
  in_app: { label: "In the app only", tone: "muted" },
};
const today = () => new Date().toISOString().slice(0, 10);
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** "Sent to 12: 10 by WhatsApp, SMS or email, 1 failed, 1 in the app only." */
function summary(r: SendResult): string {
  const parts = [`Sent to ${r.recipients}`];
  const out = [`${r.sent} reached by WhatsApp, SMS or email`];
  if (r.failed) out.push(`${r.failed} failed on every channel`);
  if (r.inAppOnly) out.push(`${r.inAppOnly} in the app only`);
  let text = `${parts.join("")}: ${out.join(", ")}.`;
  if (r.skipped) text += ` ${r.skipped} already had this alert.`;
  if (r.unreachable?.length) text += ` No guardian contact for: ${r.unreachable.join(", ")}.`;
  if (r.credits) {
    text += ` ${r.credits.used} message credit${r.credits.used === 1 ? "" : "s"} used, ${r.credits.left} left.`;
    if (r.credits.left === 0) text += " No credit left: WhatsApp and SMS are skipped until YESE support tops up.";
    else if (r.credits.low) text += " Credit is running low: ask YESE support to top up.";
  }
  return text;
}

/**
 * /notifications — the priority notification dispatcher (module
 * "notifications", SRS FR-CM-03): notices to everyone, staff or parents;
 * absence alerts and fee reminders to guardians; and, for every send, what
 * happened recipient by recipient (WhatsApp first, then SMS, then email).
 */
export default function NotificationsBoard() {
  const modules = useActiveModules();
  const canBroadcast = useCan(PERMISSIONS.notifyBroadcast);
  const canAlert = useCan(PERMISSIONS.notifyAlerts);
  const channels = useGetChannelsQuery();
  const history = useGetBroadcastsQuery();
  const [open, setOpen] = useState<string | null>(null);

  if (!modules.isLoading && !modules.codes.has("notifications")) {
    return (
      <main className="mx-auto w-full max-w-7xl px-6 py-8">
        <h1 className="text-[28px] font-semibold">Notifications</h1>
        <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
          The Notifications module is not active for your school.
        </p>
      </main>
    );
  }

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-6 py-8">
        <div>
          <p className="text-sm text-muted">Administration</p>
          <h1 className="mt-1 text-[28px] leading-tight font-semibold">Notifications</h1>
          <p className="mt-1 text-sm text-muted">
            Everything sent lands in each person&apos;s bell. Emergency notices, absence alerts and fee reminders also go out by WhatsApp, then SMS, then email if the
            channel before fails.
          </p>
        </div>

        <CreditsCard />

        {channels.data && (
          <div className="flex flex-wrap gap-2">
            {channels.data.channels.map((c) => (
              <span key={c.channel} className={`rounded-full px-3 py-1 text-xs font-medium ${c.configured ? "bg-ok-bg text-ok" : "bg-ground text-muted"}`}>
                {CHANNEL[c.channel]}: {c.configured ? "set up" : "not set up"}
              </span>
            ))}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          {canBroadcast && <NoticeForm />}
          {canAlert && <AlertsPanel />}
        </div>

        <section>
          <h2 className="text-lg font-semibold">What was sent</h2>
          {history.isLoading ? (
            <p className="mt-2 text-sm text-muted">Loading…</p>
          ) : history.error ? (
            <p role="alert" className="mt-2 text-sm text-warn">
              {apiErrorMessage(history.error)}
            </p>
          ) : (history.data ?? []).length === 0 ? (
            <p className="mt-2 text-sm text-muted">Nothing sent yet.</p>
          ) : (
            <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-white">
              <table className="w-full text-sm">
                <thead className="bg-ground text-left text-xs text-muted">
                  <tr>
                    <th className="px-4 py-2">When</th>
                    <th className="px-4 py-2">What</th>
                    <th className="px-4 py-2">To</th>
                    <th className="px-4 py-2 text-right">Recipients</th>
                    <th className="px-4 py-2 text-right">Reached outside</th>
                    <th className="px-4 py-2 text-right">Failed</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {(history.data ?? []).map((b) => (
                    <tr key={b.id} className="border-t border-line align-top">
                      <td className="px-4 py-2 whitespace-nowrap">{when(b.at)}</td>
                      <td className="px-4 py-2">
                        <span className="block text-xs text-muted">{b.categoryName}</span>
                        <span className="font-medium">{b.title}</span>
                        <span className="block text-xs text-muted">by {b.sentBy}</span>
                      </td>
                      <td className="px-4 py-2">{b.audience}</td>
                      <td className="px-4 py-2 text-right">{b.recipients}</td>
                      <td className="px-4 py-2 text-right">{b.sent}</td>
                      <td className={`px-4 py-2 text-right ${b.failed ? "font-semibold text-err" : ""}`}>{b.failed}</td>
                      <td className="px-4 py-2 text-right">
                        <button type="button" onClick={() => setOpen(open === b.id ? null : b.id)} className={smallButton}>
                          {open === b.id ? "Hide" : "Details"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {open && <Deliveries key={open} id={open} />}
        </section>
      </main>
    </div>
  );
}

function NoticeForm() {
  const [send, sending] = useSendBroadcastMutation();
  const [form, setForm] = useState({ category: "general" as "general" | "emergency", audience: "everyone", title: "", body: "" });
  const [message, setMessage] = useState<Message>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const r = await send(form).unwrap();
      setMessage({ kind: "ok", text: summary(r) });
      setForm({ ...form, title: "", body: "" });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-line bg-white p-5">
      <h2 className="text-lg font-semibold">Send a notice</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-muted">
          Kind
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as "general" | "emergency" })} className={inputClass}>
            <option value="general">Announcement (in the app)</option>
            <option value="emergency">Emergency (also WhatsApp, SMS, email)</option>
          </select>
        </label>
        <label className="block text-xs font-medium text-muted">
          To
          <select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} className={inputClass}>
            <option value="everyone">Everyone</option>
            <option value="staff">Staff</option>
            <option value="parents">Parents</option>
          </select>
        </label>
      </div>
      <label className="block text-xs font-medium text-muted">
        Title
        <input required maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputClass} />
      </label>
      <label className="block text-xs font-medium text-muted">
        Message ({form.body.length}/1000; keep it short for SMS)
        <textarea
          required
          rows={4}
          maxLength={1000}
          value={form.body}
          onChange={(e) => setForm({ ...form, body: e.target.value })}
          className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink"
        />
      </label>
      <button type="submit" disabled={sending.isLoading} className={smallPrimaryButton}>
        {sending.isLoading ? "Sending…" : form.category === "emergency" ? "Send the emergency notice" : "Send"}
      </button>
      <Notice message={message} />
    </form>
  );
}

function AlertsPanel() {
  const [absences, sendingAbsences] = useSendAbsenceAlertsMutation();
  const [fees, sendingFees] = useSendFeeRemindersMutation();
  const [day, setDay] = useState(today());
  const [message, setMessage] = useState<Message>(null);

  async function run(job: () => Promise<SendResult>) {
    setMessage(null);
    try {
      setMessage({ kind: "ok", text: summary(await job()) });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-line bg-white p-5">
      <h2 className="text-lg font-semibold">Alerts to guardians</h2>
      <div>
        <p className="text-sm">Absence alerts: the guardians of every student marked absent on the day.</p>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="block text-xs font-medium text-muted">
            Day
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={`${inputClass} w-44`} />
          </label>
          <button type="button" disabled={sendingAbsences.isLoading} onClick={() => run(() => absences(day).unwrap())} className={smallPrimaryButton}>
            Send absence alerts
          </button>
        </div>
      </div>
      <div>
        <p className="text-sm">Fee reminders: the guardians of every student with fees past their due date.</p>
        <button type="button" disabled={sendingFees.isLoading} onClick={() => run(() => fees().unwrap())} className={`${smallPrimaryButton} mt-2`}>
          Send fee reminders
        </button>
      </div>
      <p className="text-xs text-muted">Each alert goes to the same guardian at most once (fee reminders: once a day).</p>
      <Notice message={message} />
    </div>
  );
}

function Deliveries({ id }: { id: string }) {
  const detail = useGetBroadcastQuery(id);
  if (detail.isLoading) return <p className="mt-3 text-sm text-muted">Loading…</p>;
  if (detail.error || !detail.data) {
    return (
      <p role="alert" className="mt-3 text-sm text-warn">
        {apiErrorMessage(detail.error)}
      </p>
    );
  }
  const { broadcast, deliveries } = detail.data;
  return (
    <div className="mt-3 rounded-xl border border-brand/40 bg-white p-4">
      <p className="font-semibold">{broadcast.title}</p>
      <p className="mt-1 text-sm whitespace-pre-wrap text-ink/80">{broadcast.body}</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-1.5 pr-4">Recipient</th>
              <th className="py-1.5 pr-4">About</th>
              <th className="py-1.5 pr-4">Result</th>
              <th className="py-1.5 pr-4">Tried</th>
            </tr>
          </thead>
          <tbody>
            {deliveries.map((d, i) => (
              <tr key={i} className="border-t border-line align-top">
                <td className="py-1.5 pr-4">{d.recipient}</td>
                <td className="py-1.5 pr-4">{d.student ?? "—"}</td>
                <td className="py-1.5 pr-4">
                  <Badge tone={STATUS[d.status]?.tone ?? "muted"}>{STATUS[d.status]?.label ?? d.status}</Badge>
                  {d.channel && (
                    <span className="ml-2 text-xs text-muted">
                      {CHANNEL[d.channel]} {d.address}
                    </span>
                  )}
                </td>
                <td className="py-1.5 pr-4 text-xs text-muted">
                  {d.attempts.length === 0
                    ? "No outside channel"
                    : d.attempts.map((a) => `${CHANNEL[a.channel]} ${a.ok ? "✓" : `✗ (${a.error ?? "failed"})`}`).join(" → ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const MOVEMENT: Record<string, string> = { opening: "Opening balance", top_up: "Top-up", adjustment: "Correction", usage: "Sent" };

/** The school's WhatsApp and SMS credits (FR-PL-04): balance, what each costs, the latest movements. */
function CreditsCard() {
  const credits = useGetCreditsQuery().data;
  if (!credits) return null;
  return (
    <section aria-labelledby="credits-title" className={`rounded-xl border p-5 ${credits.low ? "border-warn/40 bg-warn-bg" : "border-line bg-white"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="credits-title" className="font-semibold">
          Message credits: {credits.balance.toLocaleString("en-GB")}
        </h2>
        <span className="text-xs text-muted">
          WhatsApp {credits.costs.whatsapp} credit · SMS {credits.costs.sms} credit · e-mail free
        </span>
      </div>
      {credits.low && (
        <p className="mt-1 text-sm text-warn">
          {credits.balance === 0 ? "No credit left: WhatsApp and SMS are skipped and messages go by e-mail only." : "Credit is running low."} Ask YESE support to top up.
        </p>
      )}
      {credits.movements.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium">Latest movements</summary>
          <ul className="mt-2 space-y-1 text-sm">
            {credits.movements.map((m) => (
              <li key={m.id} className="flex flex-wrap justify-between gap-2">
                <span>
                  {MOVEMENT[m.kind] ?? m.kind}
                  {m.note && <span className="text-muted"> · {m.note}</span>}
                  {m.reference && <span className="font-mono text-xs text-muted"> · {m.reference}</span>}
                  <span className="block text-xs text-muted">
                    {new Date(m.createdAt).toLocaleString()} · {m.byName}
                  </span>
                </span>
                <span className={`font-mono ${m.amount < 0 ? "text-err" : "text-ok"}`}>
                  {m.amount > 0 ? "+" : ""}
                  {m.amount} → {m.balanceAfter}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

"use client";

import { formatBytes } from "@/lib/api/studentFileApi";
import { useState, type FormEvent } from "react";
import { useLogoutMutation } from "@/lib/api/authApi";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useEndSupportSessionMutation,
  useGetPlansQuery,
  useGetSchoolPeopleQuery,
  useGetSupportSessionsQuery,
  useGetUsageQuery,
  useGetPlatformCreditsQuery,
  useAddCreditsMutation,
  useSetPlanMutation,
  useStartSupportMutation,
  type PlanCode,
  type SchoolUsage,
} from "@/lib/api/supportApi";
import { DEV_TENANT_SWITCH } from "@/lib/config";

const inputClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";
const buttonClass = "h-9 rounded-lg border border-line bg-white px-3 text-sm font-medium hover:bg-ground disabled:opacity-50";
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Where a support ticket is opened: in development and the hosted demo the
 * same address with the school in the link; in production the school's own
 * subdomain (admin.yese.app -> northfield.yese.app). The ticket travels in
 * the fragment, never sent to a server.
 */
/** How a support session ended, in words ("Ended (ended)" said nothing). */
const ENDED: Record<string, string> = {
  ended: "Ended by the support person",
  ended_by_platform: "Ended from the platform",
  expired: "Ended: time ran out",
  ticket_unused: "Not used: the link expired",
  user_unavailable: "Ended: the account was disabled",
};
function endedLabel(reason: string | null | undefined): string {
  return reason ? (ENDED[reason] ?? `Ended (${reason.replaceAll("_", " ")})`) : "Ended";
}

function supportUrl(slug: string, ticket: string): string {
  const hash = `#school=${encodeURIComponent(slug)}&ticket=${encodeURIComponent(ticket)}`;
  if (DEV_TENANT_SWITCH) return `/support${hash}`;
  const { protocol, host } = window.location;
  const parent = host.split(".").slice(1).join(".");
  return `${protocol}//${slug}.${parent}/support${hash}`;
}

/** Plans and student quotas (FR-PL-02) and support sessions (FR-PL-03), in the platform console. */
export default function PlansAndSupport() {
  const usage = useGetUsageQuery();
  const sessions = useGetSupportSessionsQuery(undefined, { pollingInterval: 30_000 });
  const [endSession] = useEndSupportSessionMutation();
  const [entering, setEntering] = useState<SchoolUsage | null>(null);

  return (
    <>
      <section className="mt-6 rounded-xl border border-line bg-white p-5">
        <h2 className="font-semibold">Plans, quotas and support</h2>
        <p className="mt-1 text-sm text-muted">
          A school cannot enroll more students in a year than its plan allows. To help a school, enter it as one of its users: you state why, it lasts at most an hour, it is
          read-only unless you allow changes, and the school sees every step in its audit log.
        </p>
        {usage.error && (
          <p role="alert" className="mt-3 text-sm text-err">
            {apiErrorMessage(usage.error)}
          </p>
        )}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-2 pr-3 font-medium">School</th>
                <th className="py-2 pr-3 font-medium">Plan</th>
                <th className="py-2 pr-3 font-medium">Students this year</th>
                <th className="py-2 font-medium">
                  <span className="sr-only">Support</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(usage.data ?? []).map((u) => (
                <PlanRow key={u.school.id} usage={u} onEnter={() => setEntering(u)} />
              ))}
            </tbody>
          </table>
        </div>
        {entering && <EnterForm school={entering} onClose={() => setEntering(null)} />}
      </section>

      <CreditsPanel />

      <section className="mt-6 rounded-xl border border-line bg-white p-5">
        <h2 className="font-semibold">Support sessions</h2>
        {(sessions.data ?? []).length === 0 ? (
          <p className="mt-2 text-sm text-muted">None yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line text-sm">
            {sessions.data!.map((x) => (
              <li key={x.id} className="flex flex-wrap items-start justify-between gap-3 py-2">
                <span>
                  <span className="font-medium">{x.school.name}</span> as {x.as.name} · by {x.by} · {x.readOnly ? "read-only" : "changes allowed"}
                  <span className="block text-xs text-muted">
                    {when(x.createdAt)} → {when(x.endsAt)} · {x.reason}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <span className={`text-xs font-semibold ${x.state === "active" ? "text-err" : "text-muted"}`}>
                    {x.state === "active" ? "Active" : x.state === "waiting" ? "Link not used yet" : endedLabel(x.endedReason)}
                  </span>
                  {x.state !== "ended" && (
                    <button type="button" className={buttonClass} onClick={() => void endSession(x.id)}>
                      End now
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function PlanRow({ usage: u, onEnter }: { usage: SchoolUsage; onEnter: () => void }) {
  const plans = useGetPlansQuery();
  const [plan, setPlan] = useState<PlanCode>(u.plan);
  const [quota, setQuota] = useState(u.studentQuota === null ? "" : String(u.studentQuota));
  const [error, setError] = useState<string | null>(null);
  const [save, { isLoading }] = useSetPlanMutation();
  const full = u.studentQuota !== null && u.enrolled >= u.studentQuota;
  const near = u.studentQuota !== null && u.enrolled >= u.studentQuota * 0.9;

  async function apply() {
    setError(null);
    try {
      await save({ schoolId: u.school.id, plan, ...(plan === "custom" ? { studentQuota: quota.trim() ? Number(quota) : null } : {}) }).unwrap();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  return (
    <tr className="align-top">
      <td className="py-2 pr-3">
        <span className="font-medium">{u.school.name}</span>
        <span className="block text-xs text-muted">{u.school.slug}</span>
      </td>
      <td className="py-2 pr-3">
        <div className="flex flex-wrap items-center gap-2">
          <select value={plan} onChange={(e) => setPlan(e.target.value as PlanCode)} className="h-9 rounded-lg border border-line bg-white px-2 text-sm" aria-label={`Plan of ${u.school.name}`}>
            {(plans.data ?? []).map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
                {p.code === "custom" ? "" : p.studentQuota === null ? " (no limit)" : ` (${p.studentQuota})`}
              </option>
            ))}
          </select>
          {plan === "custom" && (
            <input
              type="number"
              min={1}
              value={quota}
              onChange={(e) => setQuota(e.target.value)}
              placeholder="no limit"
              className="h-9 w-28 rounded-lg border border-line bg-white px-2 text-sm"
              aria-label="Student quota"
            />
          )}
          {(plan !== u.plan || (plan === "custom" && quota !== (u.studentQuota === null ? "" : String(u.studentQuota)))) && (
            <button type="button" className={buttonClass} onClick={() => void apply()} disabled={isLoading}>
              Save
            </button>
          )}
        </div>
        {error && <p className="mt-1 text-xs text-err">{error}</p>}
      </td>
      <td className={`py-2 pr-3 ${full ? "font-semibold text-err" : near ? "text-warn" : ""}`}>
        {u.enrolled}
        {u.studentQuota !== null ? ` of ${u.studentQuota}` : " (no limit)"}
        {u.year && <span className="block text-xs font-normal text-muted">{u.year}</span>}
        {u.storageUsed !== undefined && (
          <span className="block text-xs font-normal text-muted">
            Storage {formatBytes(u.storageUsed)}
            {u.storageQuota ? ` of ${formatBytes(u.storageQuota)}` : ""}
          </span>
        )}
      </td>
      <td className="py-2 text-right">
        <button type="button" className={buttonClass} onClick={onEnter}>
          Enter as…
        </button>
      </td>
    </tr>
  );
}

function EnterForm({ school, onClose }: { school: SchoolUsage; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const people = useGetSchoolPeopleQuery({ schoolId: school.school.id, search });
  const [userId, setUserId] = useState("");
  const [reason, setReason] = useState("");
  const [minutes, setMinutes] = useState("30");
  const [allowChanges, setAllowChanges] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [start, { isLoading }] = useStartSupportMutation();
  const [logout] = useLogoutMutation();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const t = await start({ schoolId: school.school.id, userId, reason: reason.trim(), minutes: Number(minutes), allowChanges }).unwrap();
      // Same address (development, hosted demo): the support session replaces the platform sign-in in this browser.
      if (DEV_TENANT_SWITCH) await logout().unwrap().catch(() => undefined);
      window.location.assign(supportUrl(t.school.slug, t.ticket));
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  return (
    <form onSubmit={submit} className="mt-5 space-y-3 rounded-lg border border-err/40 p-4">
      <h3 className="font-semibold">Enter {school.school.name}</h3>
      <label className="block text-xs font-medium text-muted">
        Find the person
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or email" className={inputClass} />
      </label>
      <label className="block text-xs font-medium text-muted">
        See YESE as
        <select value={userId} onChange={(e) => setUserId(e.target.value)} required className={inputClass}>
          <option value="">Choose…</option>
          {(people.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.email}
              {p.roles.length ? ` · ${p.roles.join(", ")}` : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-xs font-medium text-muted">
        Reason (the school reads it in its audit log)
        <input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={15} maxLength={300} placeholder="The bursar cannot see the December receipts" className={inputClass} />
      </label>
      <div className="flex flex-wrap items-end gap-4">
        <label className="block w-36 text-xs font-medium text-muted">
          For (minutes)
          <input type="number" min={5} max={60} value={minutes} onChange={(e) => setMinutes(e.target.value)} required className={inputClass} />
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={allowChanges} onChange={(e) => setAllowChanges(e.target.checked)} /> Allow changes (otherwise read-only)
        </label>
      </div>
      <p className="text-xs text-muted">
        You need your second factor on. {DEV_TENANT_SWITCH ? "You will be signed out of the platform in this browser while you are in the school." : "The school opens on its own address."}
      </p>
      {error && (
        <p role="alert" className="text-sm text-err">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={isLoading} className="h-10 rounded-lg bg-err px-4 text-sm font-semibold text-white disabled:opacity-50">
          {isLoading ? "Opening…" : "Enter the school"}
        </button>
        <button type="button" className={buttonClass} onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * Message credits of every school (FR-PL-04): a top-up needs the payment's
 * reference; a correction needs a reason. Both go on the school's ledger and
 * in its audit log.
 */
function CreditsPanel() {
  const credits = useGetPlatformCreditsQuery();
  const [add, adding] = useAddCreditsMutation();
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState({ kind: "top_up" as "top_up" | "adjustment", amount: "", reference: "", note: "" });
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>, schoolId: string, name: string) {
    event.preventDefault();
    try {
      const r = await add({ schoolId, kind: form.kind, amount: Number(form.amount), reference: form.reference.trim() || null, note: form.note.trim() || null }).unwrap();
      setOpen(null);
      setForm({ kind: "top_up", amount: "", reference: "", note: "" });
      setMessage({ kind: "ok", text: `${name} now has ${r.balance.toLocaleString("en-GB")} credits.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <section className="mt-6 rounded-xl border border-line bg-white p-5">
      <h2 className="font-semibold">Message credits</h2>
      <p className="mt-1 text-sm text-muted">One credit per WhatsApp or SMS message; e-mail is free. Without credit a school&apos;s messages go by e-mail only.</p>
      {message && <p className={`mt-2 text-sm ${message.kind === "error" ? "text-err" : "text-ok"}`}>{message.text}</p>}
      <ul className="mt-3 divide-y divide-line text-sm">
        {(credits.data ?? []).map((c) => (
          <li key={c.school.id} className="py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {c.school.name}
                <span className={`ml-2 font-mono ${c.low ? "font-semibold text-err" : ""}`}>{c.balance.toLocaleString("en-GB")}</span>
                {c.low && <span className="ml-1 text-xs text-err">low</span>}
              </span>
              <button type="button" className={buttonClass} onClick={() => setOpen(open === c.school.id ? null : c.school.id)}>
                {open === c.school.id ? "Cancel" : "Top up or correct"}
              </button>
            </div>
            {open === c.school.id && (
              <form onSubmit={(e) => void submit(e, c.school.id, c.school.name)} className="mt-2 flex flex-wrap items-end gap-2">
                <select className="h-9 rounded-lg border border-line bg-white px-2 text-sm" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as "top_up" | "adjustment" })} aria-label="Kind">
                  <option value="top_up">Top-up</option>
                  <option value="adjustment">Correction</option>
                </select>
                <input className="h-9 w-28 rounded-lg border border-line px-2 text-sm" type="number" step={1} placeholder="Credits" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} aria-label="Credits" required />
                {form.kind === "top_up" ? (
                  <input className="h-9 w-48 rounded-lg border border-line px-2 text-sm" placeholder="Payment reference" maxLength={80} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} aria-label="Payment reference" required />
                ) : (
                  <input className="h-9 w-64 rounded-lg border border-line px-2 text-sm" placeholder="Reason (10+ characters)" maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} aria-label="Reason" required />
                )}
                <button type="submit" className={buttonClass} disabled={adding.isLoading}>
                  Save
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

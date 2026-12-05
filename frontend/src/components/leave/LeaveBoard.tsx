"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useActOnLeaveMutation,
  useGetCoverPlanQuery,
  useGetLeavePolicyQuery,
  useGetLeaveQuery,
  useGetLeaveRequestsQuery,
  useGetMyLeaveQuery,
  useRequestLeaveMutation,
  useSaveLeavePolicyMutation,
  useSetCoverMutation,
  type LeaveAction,
  type LeaveBalance,
  type LeaveRequest,
  type LeaveStatus,
  type LeaveType,
  type PolicyLine,
} from "@/lib/api/leaveApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { useTier } from "@/lib/tiers";
import { Badge, Field, Notice, dangerButton, formatDay, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

const WEEKDAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const STATUS: Record<LeaveStatus, { label: string; tone: "brand" | "ok" | "muted" }> = {
  pending: { label: "Waiting for review", tone: "brand" },
  recommended: { label: "Waiting for approval", tone: "brand" },
  approved: { label: "Approved", tone: "ok" },
  rejected: { label: "Refused", tone: "muted" },
  cancelled: { label: "Cancelled", tone: "muted" },
};

type Tab = "mine" | "requests" | "entitlements";

/**
 * /leave — staff leave (module "leave", SRS FR-HR-01 and FR-HR-02).
 * My leave: balances, asking for leave, your requests and the lessons you cover.
 * Requests: every request of the school, reviewed then approved; for an
 * approved leave, the missed lessons and a free teacher for each.
 * Entitlements: working days a year per type of leave.
 */
export default function LeaveBoard() {
  const modules = useActiveModules();
  const active = modules.codes.has("leave");
  const canReview = useCan(PERMISSIONS.leaveReview);
  const canApprove = useCan(PERMISSIONS.leaveApprove);
  const canCover = useCan(PERMISSIONS.leaveCover);
  const manager = canReview || canApprove || canCover;
  const [tab, setTab] = useState<Tab>("mine");

  const tabs: { id: Tab; label: string }[] = [
    { id: "mine", label: "My leave" },
    ...(manager ? [{ id: "requests" as const, label: "Requests" }] : []),
    { id: "entitlements", label: "Entitlements" },
  ];

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <p className="text-sm text-muted">People</p>
        <h1 className="mt-1 text-[28px] leading-tight font-semibold">Staff leave</h1>
        {!modules.isLoading && !active ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            The Staff leave module is not active for your school.
          </p>
        ) : (
          <>
            <div role="tablist" aria-label="Leave" className="mt-5 flex gap-1 border-b border-line">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
                    tab === t.id ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div role="tabpanel" className="mt-5">
              {tab === "mine" && <MyLeaveTab />}
              {tab === "requests" && manager && <RequestsTab />}
              {tab === "entitlements" && <EntitlementsTab />}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

// -------------------------------------------------------------- shared

function StatusBadge({ status }: { status: LeaveStatus }) {
  return <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>;
}

function dates(r: LeaveRequest): string {
  return r.startDate === r.endDate ? formatDay(r.startDate) : `${formatDay(r.startDate)} – ${formatDay(r.endDate)}`;
}

function Balances({ balances }: { balances: LeaveBalance[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {balances
        .filter((b) => b.entitlement !== null || b.taken > 0 || b.waiting > 0)
        .map((b) => (
          <div key={b.type} className="rounded-xl border border-line bg-white p-4">
            <p className="text-sm font-medium">{b.name}</p>
            <p className="mt-1 text-2xl font-semibold">
              {b.remaining === null ? "—" : Math.max(b.remaining, 0)}
              <span className="ml-1 text-xs font-normal text-muted">{b.entitlement === null ? "no limit" : `of ${b.entitlement} days left`}</span>
            </p>
            <p className="mt-1 text-xs text-muted">
              {b.taken} taken{b.waiting > 0 ? ` · ${b.waiting} waiting for a decision` : ""}
            </p>
          </div>
        ))}
    </div>
  );
}

function History({ request }: { request: LeaveRequest }) {
  return (
    <div className="mt-1 space-y-0.5 text-xs text-muted">
      {request.review && (
        <p>
          Reviewed by {request.review.by ?? "—"}
          {request.review.note ? `: “${request.review.note}”` : ""}
        </p>
      )}
      {request.decision && (
        <p>
          Decided by {request.decision.by ?? "—"}
          {request.decision.note ? `: “${request.decision.note}”` : ""}
        </p>
      )}
    </div>
  );
}

// ------------------------------------------------------------- my leave

function MyLeaveTab() {
  const mine = useGetMyLeaveQuery();
  const policy = useGetLeavePolicyQuery();
  const [act, { isLoading: acting }] = useActOnLeaveMutation();
  const [message, setMessage] = useState<Message>(null);

  if (mine.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (mine.error) {
    return (
      <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
        {apiErrorMessage(mine.error)}
      </p>
    );
  }
  const data = mine.data;
  if (!data?.staff) {
    return (
      <p className="rounded-lg bg-ground p-4 text-sm text-muted">
        Your account is not linked to a staff record, so you cannot ask for leave. Ask the school administrator to link it (Staff → your record →
        Account).
      </p>
    );
  }

  async function cancel(id: string) {
    setMessage(null);
    try {
      await act({ id, action: "cancel" }).unwrap();
      setMessage({ kind: "ok", text: "Request cancelled." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="space-y-6">
      <section>
        <h2 className="text-lg font-semibold">
          {data.staff.name} <span className="text-sm font-normal text-muted">· leave year {data.year?.name}</span>
        </h2>
        <div className="mt-3">
          <Balances balances={data.balances} />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <section>
          <h2 className="text-lg font-semibold">My requests</h2>
          <Notice message={message} />
          {data.requests.length === 0 ? (
            <p className="mt-3 text-sm text-muted">You have not asked for leave yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-white">
              {data.requests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                  <div>
                    <p className="font-medium">
                      {r.typeName} <span className="font-normal text-muted">· {r.days} working day{r.days === 1 ? "" : "s"}</span>
                    </p>
                    <p className="text-sm">{dates(r)}</p>
                    <p className="mt-1 text-sm text-muted">{r.reason}</p>
                    <History request={r} />
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <StatusBadge status={r.status} />
                    {(r.status === "pending" || r.status === "recommended") && (
                      <button type="button" disabled={acting} onClick={() => void cancel(r.id)} className={dangerButton}>
                        Cancel
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {data.covering.length > 0 && (
            <>
              <h2 className="mt-6 text-lg font-semibold">Lessons you cover</h2>
              <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-white text-sm">
                {data.covering.map((c) => (
                  <li key={`${c.date}:${c.period}:${c.section}`} className="flex justify-between gap-3 px-4 py-2">
                    <span>
                      {formatDay(c.date)} · period {c.period}
                    </span>
                    <span>
                      <span className="font-medium">{c.subject}</span> {c.section} <span className="text-muted">for {c.for}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        <RequestForm policy={policy.data ?? []} />
      </div>
    </div>
  );
}

function RequestForm({ policy }: { policy: PolicyLine[] }) {
  const [type, setType] = useState<LeaveType>("annual");
  const [startDate, setStart] = useState("");
  const [endDate, setEnd] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<Message>(null);
  const [send, { isLoading }] = useRequestLeaveMutation();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const r = await send({ type, startDate, endDate: endDate || startDate, reason }).unwrap();
      setMessage({ kind: "ok", text: `Request sent: ${r.days} working day${r.days === 1 ? "" : "s"}. It is now waiting for review.` });
      setStart("");
      setEnd("");
      setReason("");
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="h-fit rounded-xl border border-line bg-white p-5">
      <h2 className="text-lg font-semibold">Ask for leave</h2>
      <label className="mt-3 block text-xs font-medium text-muted">
        Type
        <select value={type} onChange={(e) => setType(e.target.value as LeaveType)} className={inputClass}>
          {policy.map((p) => (
            <option key={p.type} value={p.type}>
              {p.name}
              {p.days === null ? "" : ` (${p.days} days a year)`}
            </option>
          ))}
        </select>
      </label>
      <div className="mt-3 flex gap-3">
        <Field label="First day" type="date" value={startDate} onChange={setStart} width="flex-1" />
        <Field label="Last day" type="date" value={endDate} onChange={setEnd} width="flex-1" required={false} />
      </div>
      <label className="mt-3 block text-xs font-medium text-muted">
        Reason
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
          maxLength={500}
          rows={3}
          className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
        />
      </label>
      <p className="mt-2 text-xs text-muted">Only working days (Monday to Friday) are counted. Sick leave can be recorded up to 30 days after the fact.</p>
      <Notice message={message} />
      <button type="submit" disabled={isLoading} className={`mt-4 w-full ${smallPrimaryButton}`}>
        {isLoading ? "Sending…" : "Send the request"}
      </button>
    </form>
  );
}

// ------------------------------------------------------------- requests

function RequestsTab() {
  const [status, setStatus] = useState("open");
  const list = useGetLeaveRequestsQuery({ status: status || undefined });
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_440px]">
      <section>
        <label className="block w-60 text-xs font-medium text-muted">
          Show
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setOpenId(null);
            }}
            className={inputClass}
          >
            <option value="open">Waiting for a decision</option>
            <option value="approved">Approved</option>
            <option value="rejected">Refused</option>
            <option value="cancelled">Cancelled</option>
            <option value="">All requests</option>
          </select>
        </label>
        {list.isLoading ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : list.error ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {apiErrorMessage(list.error)}
          </p>
        ) : (list.data ?? []).length === 0 ? (
          <p className="mt-4 text-sm text-muted">No request here.</p>
        ) : (
          <ul className="mt-4 divide-y divide-line rounded-xl border border-line bg-white">
            {(list.data ?? []).map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(r.id)}
                  className={`flex w-full flex-wrap items-start justify-between gap-2 p-4 text-left hover:bg-ground ${openId === r.id ? "bg-brand/5" : ""}`}
                >
                  <span>
                    <span className="block font-medium">{r.staff.name}</span>
                    <span className="block text-sm">
                      {r.typeName} · {dates(r)} · {r.days} day{r.days === 1 ? "" : "s"}
                    </span>
                  </span>
                  <StatusBadge status={r.status} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {openId && <RequestPanel key={openId} id={openId} />}
    </div>
  );
}

function RequestPanel({ id }: { id: string }) {
  const detail = useGetLeaveQuery(id);
  const [act, { isLoading }] = useActOnLeaveMutation();
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<Message>(null);

  if (detail.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (detail.error || !detail.data) {
    return (
      <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
        {apiErrorMessage(detail.error)}
      </p>
    );
  }
  const { request: r, balances, can } = detail.data;
  const balance = balances.find((b) => b.type === r.type);

  async function run(action: LeaveAction) {
    setMessage(null);
    try {
      await act({ id, action, note: note.trim() || undefined }).unwrap();
      setNote("");
      setMessage({ kind: "ok", text: { recommend: "Recommended for approval.", approve: "Leave approved.", reject: "Leave refused.", cancel: "Leave cancelled." }[action] });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  const anyAction = can.recommend || can.approve || can.reject || can.cancel;
  return (
    <aside className="space-y-4">
      <div className="rounded-xl border border-line bg-white p-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-lg font-semibold">{r.staff.name}</p>
            <p className="text-sm">
              {r.typeName} · {dates(r)}
            </p>
            <p className="text-sm text-muted">
              {r.days} working day{r.days === 1 ? "" : "s"}
              {balance && balance.remaining !== null ? ` · ${Math.max(balance.remaining, 0)} left after the requests in progress` : ""}
            </p>
          </div>
          <StatusBadge status={r.status} />
        </div>
        <p className="mt-3 rounded-lg bg-ground p-3 text-sm">{r.reason}</p>
        <History request={r} />
        {anyAction && (
          <>
            <label className="mt-4 block text-xs font-medium text-muted">
              Note {can.reject ? "(required to refuse)" : "(optional)"}
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={inputClass} />
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              {can.recommend && (
                <button type="button" disabled={isLoading} onClick={() => void run("recommend")} className={smallPrimaryButton}>
                  Recommend
                </button>
              )}
              {can.approve && (
                <button type="button" disabled={isLoading} onClick={() => void run("approve")} className={smallPrimaryButton}>
                  Approve
                </button>
              )}
              {can.reject && (
                <button type="button" disabled={isLoading} onClick={() => void run("reject")} className={dangerButton}>
                  Refuse
                </button>
              )}
              {can.cancel && (
                <button type="button" disabled={isLoading} onClick={() => void run("cancel")} className={smallButton}>
                  {r.status === "approved" ? "Revoke" : "Cancel"}
                </button>
              )}
            </div>
          </>
        )}
        <Notice message={message} />
      </div>
      {r.status === "approved" && <CoverPanel id={id} canEdit={can.cover} />}
    </aside>
  );
}

function CoverPanel({ id, canEdit }: { id: string; canEdit: boolean }) {
  const { words } = useTier();
  const plan = useGetCoverPlanQuery(id);
  const [setCover, { isLoading }] = useSetCoverMutation();
  const [message, setMessage] = useState<Message>(null);

  if (plan.isLoading) return <p className="text-sm text-muted">Loading the lessons to cover…</p>;
  if (plan.error || !plan.data) {
    return (
      <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
        {apiErrorMessage(plan.error)}
      </p>
    );
  }
  const lessons = plan.data.lessons;
  const missing = lessons.filter((l) => !l.substitute).length;

  async function choose(date: string, slotId: string, substituteStaffMemberId: string) {
    setMessage(null);
    try {
      await setCover({ id, date, slotId, substituteStaffMemberId: substituteStaffMemberId || null }).unwrap();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="rounded-xl border border-line bg-white p-5">
      <p className="font-semibold">Lessons to cover</p>
      <p className="text-xs text-muted">
        {lessons.length === 0
          ? "No lesson of the timetable falls in this leave."
          : missing === 0
            ? "Every lesson has a substitute."
            : `${missing} of ${lessons.length} lesson${lessons.length === 1 ? "" : "s"} still without a substitute.`}
      </p>
      <Notice message={message} />
      {lessons.length > 0 && (
        <ul className="mt-3 divide-y divide-line text-sm">
          {lessons.map((l) => (
            <li key={`${l.date}:${l.slotId}`} className="py-2">
              <div className="flex justify-between gap-2">
                <span>
                  {WEEKDAYS[l.day]} {formatDay(l.date)} · period {l.period}
                  {l.time ? <span className="text-muted"> ({l.time})</span> : null}
                </span>
                <span>
                  <span className="font-medium">{l.subject.code}</span> {l.section.label}
                </span>
              </div>
              {canEdit ? (
                <select
                  value={l.substitute?.id ?? ""}
                  disabled={isLoading}
                  onChange={(e) => void choose(l.date, l.slotId, e.target.value)}
                  aria-label={`Substitute for ${l.subject.code} ${l.section.label} on ${l.date}, period ${l.period}`}
                  className={`${inputClass} h-9`}
                >
                  <option value="">{l.candidates.length === 0 && !l.substitute ? `No free ${words.teacher.toLowerCase()}` : "No substitute yet"}</option>
                  {l.substitute && !l.candidates.some((c) => c.id === l.substitute?.id) && <option value={l.substitute.id}>{l.substitute.name}</option>}
                  {l.candidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.sameSubject ? ` · teaches ${l.subject.code}` : ""} · {c.lessonsThatDay} lesson{c.lessonsThatDay === 1 ? "" : "s"} that day
                    </option>
                  ))}
                </select>
              ) : (
                <p className={`mt-1 text-xs ${l.substitute ? "text-muted" : "text-warn"}`}>{l.substitute ? `Covered by ${l.substitute.name}` : "No substitute yet"}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// --------------------------------------------------------- entitlements

function EntitlementsTab() {
  const canEdit = useCan(PERMISSIONS.leavePolicy);
  const policy = useGetLeavePolicyQuery();
  if (policy.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (policy.error || !policy.data) {
    return (
      <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
        {apiErrorMessage(policy.error)}
      </p>
    );
  }
  return <PolicyForm key={JSON.stringify(policy.data)} lines={policy.data} canEdit={canEdit} />;
}

function PolicyForm({ lines, canEdit }: { lines: PolicyLine[]; canEdit: boolean }) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((l) => [l.type, l.days === null ? "" : String(l.days)])),
  );
  const [message, setMessage] = useState<Message>(null);
  const [save, { isLoading }] = useSaveLeavePolicyMutation();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await save(lines.map((l) => ({ type: l.type, days: values[l.type] === "" ? null : Number(values[l.type]) }))).unwrap();
      setMessage({ kind: "ok", text: "Entitlements saved." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="max-w-xl">
      <p className="text-sm text-muted">Working days a year for each type of leave. A request cannot go over what is left. Empty: no yearly limit.</p>
      <div className="mt-3 divide-y divide-line rounded-xl border border-line bg-white">
        {lines.map((l) => (
          <div key={l.type} className="flex items-center justify-between gap-3 px-4 py-2">
            <span className="text-sm">
              {l.name} {l.isDefault && <span className="text-xs text-muted">(default)</span>}
            </span>
            <input
              type="number"
              min={0}
              max={366}
              value={values[l.type] ?? ""}
              disabled={!canEdit}
              placeholder="no limit"
              onChange={(e) => setValues((v) => ({ ...v, [l.type]: e.target.value }))}
              aria-label={`${l.name}, days a year`}
              className="h-9 w-28 rounded-lg border border-line px-2 text-right text-sm"
            />
          </div>
        ))}
      </div>
      {canEdit && (
        <>
          <Notice message={message} />
          <button type="submit" disabled={isLoading} className={`mt-4 ${smallPrimaryButton}`}>
            {isLoading ? "Saving…" : "Save entitlements"}
          </button>
        </>
      )}
    </form>
  );
}

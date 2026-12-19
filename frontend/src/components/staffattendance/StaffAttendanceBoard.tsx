"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useCheckInMutation,
  useCheckOutMutation,
  useGetAttendancePolicyQuery,
  useGetAttendanceReportQuery,
  useGetMyAttendanceQuery,
  useGetStaffRegisterQuery,
  useSaveAttendancePolicyMutation,
  useSaveStaffRegisterMutation,
  type AttendancePolicy,
  type RegisterDay,
  type RegisterLine,
  type StaffDayStatus,
  type Summary,
} from "@/lib/api/staffAttendanceApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { Badge, Field, Notice, formatDay, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const STATUSES: { value: StaffDayStatus; label: string }[] = [
  { value: "present", label: "Present" },
  { value: "late", label: "Late" },
  { value: "absent", label: "Absent" },
  { value: "excused", label: "Excused" },
  { value: "leave", label: "On leave" },
];

const TONE: Record<StaffDayStatus, "brand" | "ok" | "muted"> = {
  present: "ok",
  late: "brand",
  absent: "muted",
  excused: "muted",
  leave: "muted",
};

type Tab = "me" | "register" | "report" | "day";

const pct = (v: number | null) => (v === null ? "—" : `${v}%`);
const hours = (m: number | null) => (m === null ? "—" : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`);

/**
 * /staff-attendance — staff check-in and check-out (module "staffattendance", SRS FR-HR-04).
 * Me: check in and out on the school's clock, and your last 30 days.
 * Register: the office keeps the day for everyone. Report: metrics of a period.
 * Working day: the start time, grace period and end used for lateness.
 */
export default function StaffAttendanceBoard() {
  const modules = useActiveModules();
  const active = modules.codes.has("staffattendance");
  const canRecord = useCan(PERMISSIONS.staffAttendanceRecord);
  const canReport = useCan(PERMISSIONS.staffAttendanceReport);
  const [tab, setTab] = useState<Tab>("me");
  const tabs: { id: Tab; label: string }[] = [
    { id: "me", label: "My attendance" },
    ...(canRecord ? [{ id: "register" as const, label: "Daily register" }] : []),
    ...(canReport ? [{ id: "report" as const, label: "Report" }] : []),
    { id: "day", label: "Working day" },
  ];

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <p className="text-sm text-muted">People</p>
        <h1 className="mt-1 text-[24px] leading-tight font-semibold">Staff attendance</h1>
        {!modules.isLoading && !active ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            The Staff attendance module is not active for your school.
          </p>
        ) : (
          <>
            <div role="tablist" aria-label="Staff attendance" className="mt-5 flex gap-1 border-b border-line">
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
              {tab === "me" && <MeTab />}
              {tab === "register" && canRecord && <RegisterTab />}
              {tab === "report" && canReport && <ReportTab />}
              {tab === "day" && <PolicyTab />}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function SummaryCards({ s }: { s: Summary }) {
  const cards = [
    { label: "Days recorded", value: String(s.recorded) },
    { label: "On time", value: pct(s.punctuality), hint: `${s.present} on time, ${s.late} late` },
    { label: "Attendance", value: pct(s.attendance), hint: `${s.absent} absent` },
    { label: "Average arrival", value: s.averageCheckIn ?? "—", hint: `${hours(s.averageMinutes)} a day` },
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((c) => (
        <div key={c.label} className="rounded-xl border border-line bg-white p-4">
          <p className="text-xs text-muted">{c.label}</p>
          <p className="mt-1 text-2xl font-semibold">{c.value}</p>
          {c.hint && <p className="text-xs text-muted">{c.hint}</p>}
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ me

function MeTab() {
  const me = useGetMyAttendanceQuery();
  const [checkIn, { isLoading: checkingIn }] = useCheckInMutation();
  const [checkOut, { isLoading: checkingOut }] = useCheckOutMutation();
  const [message, setMessage] = useState<Message>(null);

  if (me.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (me.error || !me.data) {
    return (
      <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
        {apiErrorMessage(me.error)}
      </p>
    );
  }
  const data = me.data;
  if (!data.staff) {
    return (
      <p className="rounded-lg bg-ground p-4 text-sm text-muted">
        Your account is not linked to a staff record, so you cannot check in. Ask the school administrator to link it.
      </p>
    );
  }
  const today = data.today.record;

  async function run(action: "in" | "out") {
    setMessage(null);
    try {
      const r = action === "in" ? await checkIn().unwrap() : await checkOut().unwrap();
      setMessage({
        kind: "ok",
        text: action === "in" ? `Checked in at ${r.checkIn}${r.status === "late" ? " (late)" : ""}.` : `Checked out at ${r.checkOut}.`,
      });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-line bg-white p-5">
        <p className="text-sm text-muted">
          {formatDay(data.today.date)} · school time {data.today.time} · the day starts at {data.policy.startTime}
        </p>
        <p className="mt-1 text-lg font-semibold">{data.staff.name}</p>
        {data.today.onLeave ? (
          <p className="mt-2 text-sm">You are on approved leave today.</p>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {today?.checkIn ? (
              <span className="text-sm">
                In at <span className="font-semibold">{today.checkIn}</span>
                {today.checkOut ? (
                  <>
                    {" "}
                    · out at <span className="font-semibold">{today.checkOut}</span>
                  </>
                ) : null}{" "}
                <Badge tone={TONE[today.status]}>{today.statusName}</Badge>
              </span>
            ) : today ? (
              <span className="text-sm">
                The office recorded you as <Badge tone={TONE[today.status]}>{today.statusName}</Badge>
              </span>
            ) : null}
            {!today?.checkIn && (!today || today.status === "present" || today.status === "late") && (
              <button type="button" onClick={() => void run("in")} disabled={checkingIn} className={smallPrimaryButton}>
                {checkingIn ? "Checking in…" : "Check in now"}
              </button>
            )}
            {today?.checkIn && !today.checkOut && (
              <button type="button" onClick={() => void run("out")} disabled={checkingOut} className={smallPrimaryButton}>
                {checkingOut ? "Checking out…" : "Check out now"}
              </button>
            )}
          </div>
        )}
        <Notice message={message} />
      </section>
      {data.summary && (
        <section>
          <h2 className="text-lg font-semibold">Last 30 days</h2>
          <div className="mt-3">
            <SummaryCards s={data.summary} />
          </div>
        </section>
      )}
      {data.recent.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line bg-white text-sm">
          {data.recent.map((r) => (
            <li key={r.date} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
              <span>{formatDay(r.date)}</span>
              <span className="text-muted">
                {r.checkIn ?? "—"} → {r.checkOut ?? "—"}
              </span>
              <Badge tone={TONE[r.status]}>{r.statusName}</Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------ register

function RegisterTab() {
  const [date, setDate] = useState<string | undefined>(undefined);
  const day = useGetStaffRegisterQuery(date);
  return (
    <div>
      <label className="block w-48 text-xs font-medium text-muted">
        Day
        <input
          type="date"
          value={date ?? day.data?.today ?? ""}
          max={day.data?.today}
          onChange={(e) => setDate(e.target.value || undefined)}
          className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink"
        />
      </label>
      {day.isLoading || (day.isFetching && !day.currentData) ? (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      ) : day.error || !day.currentData ? (
        <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
          {apiErrorMessage(day.error)}
        </p>
      ) : (
        <RegisterForm key={`${day.currentData.date}:${JSON.stringify(day.currentData.lines.map((l) => l.record))}`} day={day.currentData} />
      )}
    </div>
  );
}

type Draft = { status: StaffDayStatus | ""; checkIn: string; checkOut: string; note: string };

function RegisterForm({ day }: { day: RegisterDay }) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      day.lines.map((l) => [
        l.staff.id,
        {
          status: l.record?.status ?? (l.onLeave ? "leave" : ""),
          checkIn: l.record?.checkIn ?? "",
          checkOut: l.record?.checkOut ?? "",
          note: l.record?.note ?? "",
        },
      ]),
    ),
  );
  const [message, setMessage] = useState<Message>(null);
  const [save, { isLoading }] = useSaveStaffRegisterMutation();
  const change = (id: string, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...d[id], ...patch } }));
  const working = (s: Draft["status"]) => s === "present" || s === "late";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const lines: RegisterLine[] = day.lines
      .filter((l) => drafts[l.staff.id]?.status)
      .map((l) => {
        const d = drafts[l.staff.id];
        return {
          staffMemberId: l.staff.id,
          status: d.status as StaffDayStatus,
          checkIn: working(d.status) ? d.checkIn || null : null,
          checkOut: working(d.status) ? d.checkOut || null : null,
          note: d.note.trim() || null,
        };
      });
    try {
      const r = await save({ date: day.date, lines }).unwrap();
      setMessage({ kind: "ok", text: r.changed ? `Register saved: ${r.changed} line${r.changed === 1 ? "" : "s"} changed.` : "Nothing changed." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  const t = day.totals;
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-4">
      <p className="text-sm text-muted">
        {formatDay(day.date)} · {t.recorded} of {t.staff} recorded · {t.present} on time · {t.late} late · {t.absent} absent · day starts at{" "}
        {day.policy.startTime} ({day.policy.graceMinutes} minutes of grace)
      </p>
      <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-white">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="bg-ground text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-3 py-2">Staff member</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">In</th>
              <th className="px-3 py-2">Out</th>
              <th className="px-3 py-2">Note</th>
            </tr>
          </thead>
          <tbody>
            {day.lines.map((l) => {
              const d = drafts[l.staff.id];
              return (
                <tr key={l.staff.id} className="border-t border-line">
                  <td className="px-3 py-2">
                    <span className="font-medium">{l.staff.name}</span>
                    <span className="block text-xs text-muted">
                      {l.staff.position}
                      {l.onLeave ? " · on approved leave" : ""}
                      {l.record?.source === "self" ? " · checked in themselves" : ""}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={d.status}
                      onChange={(e) => change(l.staff.id, { status: e.target.value as Draft["status"] })}
                      aria-label={`Status of ${l.staff.name}`}
                      className="h-9 rounded-lg border border-line px-2"
                    >
                      <option value="">Not recorded</option>
                      {STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="time"
                      value={d.checkIn}
                      disabled={!working(d.status)}
                      onChange={(e) => change(l.staff.id, { checkIn: e.target.value })}
                      aria-label={`Check-in of ${l.staff.name}`}
                      className="h-9 rounded-lg border border-line px-2 disabled:opacity-50"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="time"
                      value={d.checkOut}
                      disabled={!working(d.status)}
                      onChange={(e) => change(l.staff.id, { checkOut: e.target.value })}
                      aria-label={`Check-out of ${l.staff.name}`}
                      className="h-9 rounded-lg border border-line px-2 disabled:opacity-50"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      value={d.note}
                      maxLength={300}
                      onChange={(e) => change(l.staff.id, { note: e.target.value })}
                      aria-label={`Note for ${l.staff.name}`}
                      className="h-9 w-48 rounded-lg border border-line px-2"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">Present or late follows the check-in time when one is given.</p>
      <Notice message={message} />
      <button type="submit" disabled={isLoading} className={`mt-3 ${smallPrimaryButton}`}>
        {isLoading ? "Saving…" : "Save the register"}
      </button>
    </form>
  );
}

// -------------------------------------------------------------- report

function ReportTab() {
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const report = useGetAttendanceReportQuery({ from, to }, { skip: !from || !to });
  return (
    <div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="From" type="date" value={from} onChange={setFrom} />
        <Field label="To" type="date" value={to} onChange={setTo} />
        <button type="button" onClick={() => window.print()} className={smallButton}>
          Print
        </button>
      </div>
      {report.isLoading ? (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      ) : report.error || !report.data ? (
        <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
          {apiErrorMessage(report.error)}
        </p>
      ) : (
        <>
          <div className="mt-4">
            <SummaryCards s={report.data.totals} />
          </div>
          <div className="mt-4 overflow-x-auto rounded-xl border border-line bg-white">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="bg-ground text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-3 py-2">Staff member</th>
                  <th className="px-3 py-2 text-right">Days</th>
                  <th className="px-3 py-2 text-right">Late</th>
                  <th className="px-3 py-2 text-right">Absent</th>
                  <th className="px-3 py-2 text-right">Leave</th>
                  <th className="px-3 py-2 text-right">On time</th>
                  <th className="px-3 py-2 text-right">Attendance</th>
                  <th className="px-3 py-2 text-right">Arrives</th>
                  <th className="px-3 py-2 text-right">A day</th>
                </tr>
              </thead>
              <tbody>
                {report.data.lines.map((l) => (
                  <tr key={l.staff.id} className="border-t border-line">
                    <td className="px-3 py-2">
                      <span className="font-medium">{l.staff.name}</span>
                      <span className="block text-xs text-muted">{l.staff.position}</span>
                    </td>
                    <td className="px-3 py-2 text-right">{l.recorded}</td>
                    <td className="px-3 py-2 text-right">{l.late}</td>
                    <td className="px-3 py-2 text-right">{l.absent}</td>
                    <td className="px-3 py-2 text-right">{l.leave}</td>
                    <td className="px-3 py-2 text-right">{pct(l.punctuality)}</td>
                    <td className="px-3 py-2 text-right">{pct(l.attendance)}</td>
                    <td className="px-3 py-2 text-right">{l.averageCheckIn ?? "—"}</td>
                    <td className="px-3 py-2 text-right">{hours(l.averageMinutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// -------------------------------------------------------------- policy

function PolicyTab() {
  const canEdit = useCan(PERMISSIONS.staffAttendancePolicy);
  const policy = useGetAttendancePolicyQuery();
  if (policy.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (policy.error || !policy.data) {
    return (
      <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
        {apiErrorMessage(policy.error)}
      </p>
    );
  }
  return <PolicyForm key={JSON.stringify(policy.data)} policy={policy.data} canEdit={canEdit} />;
}

function PolicyForm({ policy, canEdit }: { policy: AttendancePolicy; canEdit: boolean }) {
  const [startTime, setStart] = useState(policy.startTime);
  const [grace, setGrace] = useState(String(policy.graceMinutes));
  const [endTime, setEnd] = useState(policy.endTime);
  const [timeZone, setZone] = useState(policy.timeZone);
  const [message, setMessage] = useState<Message>(null);
  const [save, { isLoading }] = useSaveAttendancePolicyMutation();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await save({ startTime, graceMinutes: Number(grace), endTime, timeZone }).unwrap();
      setMessage({ kind: "ok", text: "Working day saved." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="max-w-xl rounded-xl border border-line bg-white p-5">
      <p className="text-sm text-muted">
        A check-in after the start time plus the grace period counts as late.{policy.isDefault ? " These are the default values." : ""}
      </p>
      <fieldset disabled={!canEdit} className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-muted">
          Day starts
          <input type="time" value={startTime} onChange={(e) => setStart(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line px-3 text-sm" />
        </label>
        <label className="block text-xs font-medium text-muted">
          Grace (minutes)
          <input type="number" min={0} max={120} value={grace} onChange={(e) => setGrace(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line px-3 text-sm" />
        </label>
        <label className="block text-xs font-medium text-muted">
          Day ends
          <input type="time" value={endTime} onChange={(e) => setEnd(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line px-3 text-sm" />
        </label>
        <label className="block text-xs font-medium text-muted">
          Time zone
          <input value={timeZone} onChange={(e) => setZone(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line px-3 text-sm" />
        </label>
      </fieldset>
      {canEdit && (
        <>
          <Notice message={message} />
          <button type="submit" disabled={isLoading} className={`mt-4 ${smallPrimaryButton}`}>
            {isLoading ? "Saving…" : "Save the working day"}
          </button>
        </>
      )}
    </form>
  );
}

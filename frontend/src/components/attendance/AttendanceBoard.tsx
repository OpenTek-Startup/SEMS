"use client";

import { useState } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import Link from "next/link";
import {
  useGetAbsenceAlertsQuery,
  useGetAttendanceDayQuery,
  useGetRegisterQuery,
  useSaveRegisterMutation,
  type AttendanceStatus,
  type Register,
} from "@/lib/api/attendanceApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { Notice, type Message } from "@/components/academic/academicUi";
import { useTier } from "@/lib/tiers";

export const STATUSES: { value: AttendanceStatus; label: string; short: string; on: string }[] = [
  { value: "present", label: "Present", short: "P", on: "bg-ok text-white border-ok" },
  { value: "absent", label: "Absent", short: "A", on: "bg-err text-white border-err" },
  { value: "late", label: "Late", short: "L", on: "bg-warn text-white border-warn" },
  { value: "excused", label: "Excused", short: "E", on: "bg-brand text-white border-brand" },
];

/** Today as "YYYY-MM-DD" in the user's time zone. */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const longDay = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/**
 * /attendance — the day's registers (mockup 09). The list on the left shows
 * each class the user may take: taken or not, and the absences. The register
 * on the right marks each student present, absent, late or excused; everyone
 * starts present, so only the exceptions need a click.
 */
export default function AttendanceBoard() {
  const canTake = useCan(PERMISSIONS.attendanceTake);
  const canView = useCan(PERMISSIONS.attendanceView);
  const modules = useActiveModules();
  const active = modules.codes.has("attendance");
  const [day, setDay] = useState(localToday);
  const overview = useGetAttendanceDayQuery(day, { skip: !canView || !active });
  const [picked, setPicked] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const { words } = useTier();

  let blocked: string | null = null;
  if (!canTake && !canView) blocked = "You do not have permission to see the registers.";
  else if (!modules.isLoading && !active) blocked = "The Attendance module is not active for your school.";

  const sections = overview.data?.sections ?? [];
  const sectionId = sections.find((s) => s.sectionId === picked)?.sectionId ?? sections.find((s) => !s.taken)?.sectionId ?? sections[0]?.sectionId;
  const takenCount = sections.filter((s) => s.taken).length;

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm text-muted">Academics</p>
            <h1 className="mt-1 text-[28px] leading-tight font-semibold">Attendance</h1>
            <p className="mt-1 text-sm text-muted">
              {longDay(day)}
              {overview.data?.weekend && " · weekend"}
              {canTake && (
                <>
                  {" · "}
                  <Link href="/attendance/lessons" className="font-medium text-brand hover:underline">
                    Lesson registers
                  </Link>
                </>
              )}
            </p>
          </div>
          <label className="block text-xs font-medium text-muted">
            Day
            <input
              type="date"
              value={day}
              max={localToday()}
              onChange={(e) => {
                if (e.target.value) {
                  setDay(e.target.value);
                  setMessage(null);
                }
              }}
              className="mt-1 h-10 rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
            />
          </label>
        </div>

        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : modules.isLoading || overview.isLoading ? (
          <p className="mt-6 text-sm text-muted">Loading…</p>
        ) : overview.error ? (
          <p role="alert" className="mt-6 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {apiErrorMessage(overview.error)}
          </p>
        ) : sections.length === 0 ? (
          <p className="mt-6 rounded-lg bg-ground p-4 text-sm text-muted">
            No {words.group.toLowerCase()} to take. {words.teacher}s see the {words.groups.toLowerCase()} they teach; ask the
            administrator to assign you a {words.subject.toLowerCase()}.
          </p>
        ) : (
          <>
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "Registers taken", value: `${takenCount} / ${sections.length}`, alert: takenCount < sections.length },
                { label: "Absent", value: String(overview.data?.totals.absent ?? 0), alert: (overview.data?.totals.absent ?? 0) > 0 },
                { label: "Late", value: String(overview.data?.totals.late ?? 0) },
                { label: "Excused", value: String(overview.data?.totals.excused ?? 0) },
              ].map((c) => (
                <div key={c.label} className="rounded-xl border border-line bg-white px-4 py-3">
                  <p className="text-[13px] text-muted">{c.label}</p>
                  <p className={`mt-0.5 text-2xl font-semibold ${c.alert ? "text-err" : ""}`}>{c.value}</p>
                </div>
              ))}
            </div>
            <Notice message={message} />
            <div className="mt-5 grid gap-4 md:grid-cols-[16rem_minmax(0,1fr)]">
              <nav aria-label={words.groups} className="h-fit rounded-xl border border-line bg-white p-2">
                <ul>
                  {sections.map((s) => {
                    const on = s.sectionId === sectionId;
                    const out = s.counts ? s.counts.absent + s.counts.excused : 0;
                    return (
                      <li key={s.sectionId}>
                        <button
                          type="button"
                          onClick={() => {
                            setPicked(s.sectionId);
                            setMessage(null);
                          }}
                          aria-current={on}
                          className={`block w-full rounded-lg px-3 py-2 text-left text-sm ${on ? "bg-brand-tint" : "hover:bg-ground"}`}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className={on ? "font-semibold text-brand" : ""}>{s.label}</span>
                            {s.taken ? (
                              <span className="rounded-full bg-ok-bg px-2 py-0.5 text-[11px] font-semibold text-ok">Taken</span>
                            ) : (
                              <span className="rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-semibold text-warn">Not taken</span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-xs text-muted">
                            {s.size} {words.learners.toLowerCase()}
                            {s.taken && ` · ${out} absent${s.counts && s.counts.late ? ` · ${s.counts.late} late` : ""}`}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </nav>
              {sectionId && canTake ? (
                <RegisterPanel key={`${sectionId}|${day}`} sectionId={sectionId} day={day} onMessage={setMessage} />
              ) : (
                <p className="rounded-xl border border-line bg-white p-5 text-sm text-muted">You can see the registers but not take them.</p>
              )}
            </div>
            {canView && <AbsenceAlertsPanel />}
          </>
        )}
      </main>
    </div>
  );
}

/** Students with chronic absences this term (FR-AC-07), for the class teacher or the administration to follow up. */
function AbsenceAlertsPanel() {
  const alerts = useGetAbsenceAlertsQuery();
  const { words } = useTier();
  const a = alerts.data;
  if (alerts.isLoading || !a) return null;
  const period = a.period ? `${a.period} so far` : `${a.from} to ${a.to}`;
  return (
    <section aria-labelledby="alerts-title" className="mt-6 rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="alerts-title" className="text-lg font-semibold">
          Absence alerts
          {a.alerts.length > 0 && (
            <span className="ml-2 rounded-full bg-err-bg px-2.5 py-0.5 text-xs font-semibold text-err">{a.alerts.length}</span>
          )}
        </h2>
        <span className="text-sm text-muted">{period}</span>
      </div>
      <p className="mt-1 text-xs text-muted">
        {words.learners} with {a.rule.absences} unexcused absences or more, or absent {a.rule.rate}% of the days or more. Excused
        absences do not count.
      </p>
      {a.alerts.length === 0 ? (
        <p className="mt-3 rounded-lg bg-ok-bg p-3 text-sm text-ok">Nobody to follow up for this period.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="py-2 pr-3 font-semibold">{words.learner}</th>
                <th className="py-2 pr-3 font-semibold">{words.group}</th>
                <th className="py-2 pr-3 text-right font-semibold">Absent</th>
                <th className="py-2 pr-3 text-right font-semibold">Excused</th>
                <th className="py-2 pr-3 text-right font-semibold">Late</th>
                <th className="py-2 pr-3 text-right font-semibold">Days</th>
                <th className="py-2 font-semibold">Level</th>
              </tr>
            </thead>
            <tbody>
              {a.alerts.map((x) => (
                <tr key={x.student.id} className="border-b border-line last:border-0">
                  <td className="py-1.5 pr-3">
                    <Link href={`/students/${x.student.id}`} className="font-medium text-brand hover:underline">
                      {x.student.fullName}
                    </Link>
                    <span className="ml-1 font-mono text-xs text-muted">{x.student.matricule}</span>
                  </td>
                  <td className="py-1.5 pr-3">{x.section}</td>
                  <td className="py-1.5 pr-3 text-right font-mono font-semibold text-err">
                    {x.absent} <span className="text-xs font-normal text-muted">({x.absenceRate}%)</span>
                  </td>
                  <td className="py-1.5 pr-3 text-right font-mono">{x.excused}</td>
                  <td className="py-1.5 pr-3 text-right font-mono">{x.late}</td>
                  <td className="py-1.5 pr-3 text-right font-mono">{x.days}</td>
                  <td className="py-1.5">
                    {x.level === "severe" ? (
                      <span className="rounded-full bg-err-bg px-2.5 py-0.5 text-xs font-semibold text-err">Severe</span>
                    ) : (
                      <span className="rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-semibold text-warn">To watch</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** One register: everyone present by default, one click per exception, then Save. */
function RegisterPanel(props: { sectionId: string; day: string; onMessage: (m: Message) => void }) {
  const register = useGetRegisterQuery({ sectionId: props.sectionId, day: props.day });
  if (register.isLoading) return <p className="p-5 text-sm text-muted">Loading the register…</p>;
  if (register.error) {
    return (
      <p role="alert" className="rounded-xl border border-line bg-white p-5 text-sm text-err">
        {apiErrorMessage(register.error)}
      </p>
    );
  }
  if (!register.data) return null;
  // Remount when the saved register changes, so the form starts from it.
  return <RegisterForm key={register.data.taken?.at ?? "new"} register={register.data} day={props.day} onMessage={props.onMessage} />;
}

function RegisterForm({ register, day, onMessage }: { register: Register; day: string; onMessage: (m: Message) => void }) {
  const [statuses, setStatuses] = useState<Record<string, AttendanceStatus>>(() =>
    Object.fromEntries(register.lines.map((l) => [l.studentId, l.status])),
  );
  const [notes, setNotes] = useState<Record<string, string>>(() =>
    Object.fromEntries(register.lines.map((l) => [l.studentId, l.note ?? ""])),
  );
  const [save, saving] = useSaveRegisterMutation();
  const editable = register.editable;

  const counts = { present: 0, absent: 0, late: 0, excused: 0 };
  for (const l of register.lines) counts[statuses[l.studentId] ?? "present"]++;
  const changed = register.lines.some((l) => (statuses[l.studentId] ?? "present") !== l.status || (notes[l.studentId] ?? "") !== (l.note ?? ""));

  async function submit() {
    onMessage(null);
    const lines = register.lines
      .filter((l) => statuses[l.studentId] !== "present")
      .map((l) => ({ studentId: l.studentId, status: statuses[l.studentId], note: notes[l.studentId]?.trim() || null }));
    try {
      const saved = await save({ sectionId: register.section.id, day, lines }).unwrap();
      onMessage({
        kind: "ok",
        text: `${register.section.label}: register saved. ${saved.counts.present} present, ${saved.counts.absent} absent, ${saved.counts.late} late, ${saved.counts.excused} excused.`,
      });
    } catch (err) {
      onMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <section aria-labelledby="register-title" className="rounded-xl border border-line bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h2 id="register-title" className="text-lg font-semibold">
            {register.section.label} · register
          </h2>
          <p className="mt-0.5 text-sm text-muted">
            {register.taken ? `Taken by ${register.taken.by} at ${timeOf(register.taken.at)}` : "Not taken yet: everyone starts present."}
          </p>
          <div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold">
            <span className="rounded-full bg-ok-bg px-2.5 py-0.5 text-ok">Present · {counts.present}</span>
            <span className="rounded-full bg-err-bg px-2.5 py-0.5 text-err">Absent · {counts.absent}</span>
            <span className="rounded-full bg-warn-bg px-2.5 py-0.5 text-warn">Late · {counts.late}</span>
            <span className="rounded-full bg-brand-tint px-2.5 py-0.5 text-brand">Excused · {counts.excused}</span>
          </div>
        </div>
        {editable && (
          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving.isLoading}
              onClick={() => setStatuses(Object.fromEntries(register.lines.map((l) => [l.studentId, "present"])))}
              className="h-10 rounded-lg border border-line bg-white px-3 text-sm font-medium hover:bg-ground disabled:opacity-60"
            >
              Everyone present
            </button>
            <button
              type="button"
              disabled={saving.isLoading || (!changed && register.taken !== null)}
              onClick={() => void submit()}
              className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
            >
              {saving.isLoading ? "Saving…" : register.taken ? "Save the changes" : "Save the register"}
            </button>
          </div>
        )}
      </div>

      {!editable && register.reason && <p className="mx-5 mt-4 rounded-lg bg-ground p-3 text-sm text-muted">{register.reason}</p>}
      {register.lines.length === 0 ? (
        <p className="p-5 text-sm text-muted">No student in this class yet.</p>
      ) : (
        <ol>
          {register.lines.map((l, i) => {
            const status = statuses[l.studentId] ?? "present";
            return (
              <li key={l.studentId} className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-2 last:border-0">
                <span className="w-6 text-right text-xs text-muted">{i + 1}</span>
                <span className="min-w-40 flex-1">
                  <span className="block text-sm">{l.fullName}</span>
                  <span className="block font-mono text-[11px] text-muted">{l.matricule}</span>
                </span>
                <span role="radiogroup" aria-label={`Attendance of ${l.fullName}`} className="flex gap-1">
                  {STATUSES.map((s) => (
                    <button
                      key={s.value}
                      type="button"
                      role="radio"
                      aria-checked={status === s.value}
                      title={s.label}
                      disabled={!editable}
                      onClick={() => setStatuses({ ...statuses, [l.studentId]: s.value })}
                      className={`h-8 min-w-8 rounded-md border px-2 text-xs font-semibold ${
                        status === s.value ? s.on : "border-line bg-white text-muted hover:bg-ground"
                      } disabled:cursor-default`}
                    >
                      <span className="sm:hidden">{s.short}</span>
                      <span className="hidden sm:inline">{s.label}</span>
                    </button>
                  ))}
                </span>
                {status !== "present" && (
                  <input
                    value={notes[l.studentId] ?? ""}
                    onChange={(e) => setNotes({ ...notes, [l.studentId]: e.target.value })}
                    disabled={!editable}
                    maxLength={200}
                    placeholder="Note (optional)"
                    aria-label={`Note for ${l.fullName}`}
                    className="h-8 w-full rounded-md border border-line px-2 text-sm outline-none focus:border-brand sm:w-48"
                  />
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

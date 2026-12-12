"use client";

import Link from "next/link";
import { useState } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useGetLessonRegisterQuery,
  useGetLessonsQuery,
  useSaveLessonRegisterMutation,
  type AttendanceStatus,
  type LessonRegister,
} from "@/lib/api/attendanceApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { Notice, type Message } from "@/components/academic/academicUi";
import { STATUSES, localToday } from "./AttendanceBoard";

const DAILY: Record<AttendanceStatus, string> = { present: "at school", absent: "absent today", late: "late today", excused: "excused today" };

/**
 * /attendance/lessons — lesson registers (SRS FR-AC-07, period level). The
 * teacher sees the lessons of the day from the timetable and takes each
 * one's register; next to each student is their status on the day's
 * register, so a student at school but missing from the lesson stands out.
 */
export default function LessonsBoard() {
  const canTake = useCan(PERMISSIONS.attendanceTake);
  const modules = useActiveModules();
  const active = modules.codes.has("attendance");
  const [day, setDay] = useState(localToday);
  const lessons = useGetLessonsQuery(day, { skip: !canTake || !active });
  const [picked, setPicked] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);

  let blocked: string | null = null;
  if (!canTake) blocked = "You do not have permission to take registers.";
  else if (!modules.isLoading && !active) blocked = "The Attendance module is not active for your school.";

  const list = lessons.data?.lessons ?? [];
  const key = (l: { section: { id: string }; period: number }) => `${l.section.id}|${l.period}`;
  const current = list.find((l) => key(l) === picked) ?? list.find((l) => !l.taken) ?? list[0];

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <Link href="/attendance" className="text-sm font-medium text-brand hover:underline">
              ← Daily registers
            </Link>
            <h1 className="mt-1 text-[28px] leading-tight font-semibold">Lesson registers</h1>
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
                  setPicked(null);
                  setMessage(null);
                }
              }}
              className="mt-1 h-10 rounded-lg border border-line bg-white px-3 text-sm text-ink"
            />
          </label>
        </div>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : lessons.isLoading || modules.isLoading ? (
          <p className="mt-6 text-sm text-muted">Loading…</p>
        ) : lessons.error ? (
          <p role="alert" className="mt-6 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {apiErrorMessage(lessons.error)}
          </p>
        ) : list.length === 0 ? (
          <p className="mt-6 rounded-lg bg-ground p-4 text-sm text-muted">No lesson of yours in the timetable on this day.</p>
        ) : (
          <>
            <Notice message={message} />
            <div className="mt-5 grid gap-4 md:grid-cols-[17rem_minmax(0,1fr)]">
              <nav aria-label="Lessons" className="h-fit rounded-xl border border-line bg-white p-2">
                <ul>
                  {list.map((l) => {
                    const on = current && key(l) === key(current);
                    return (
                      <li key={key(l)}>
                        <button
                          type="button"
                          onClick={() => {
                            setPicked(key(l));
                            setMessage(null);
                          }}
                          aria-current={on}
                          className={`block w-full rounded-lg px-3 py-2 text-left text-sm ${on ? "bg-brand-tint" : "hover:bg-ground"}`}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className={on ? "font-semibold text-brand" : ""}>
                              P{l.period} · {l.section.label}
                            </span>
                            {l.taken ? (
                              <span className="rounded-full bg-ok-bg px-2 py-0.5 text-[11px] font-semibold text-ok">Taken</span>
                            ) : (
                              <span className="rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-semibold text-warn">Not taken</span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-xs text-muted">
                            {l.subject.name}
                            {l.start ? ` · ${l.start}–${l.end}` : ""}
                            {l.teacher ? ` · ${l.teacher}` : ""}
                            {l.taken && ` · ${l.taken.counts.absent} absent`}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </nav>
              {current && <LessonPanel key={`${key(current)}|${day}`} sectionId={current.section.id} period={current.period} day={day} onMessage={setMessage} />}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function LessonPanel(props: { sectionId: string; period: number; day: string; onMessage: (m: Message) => void }) {
  const register = useGetLessonRegisterQuery({ sectionId: props.sectionId, period: props.period, day: props.day });
  if (register.isLoading) return <p className="p-5 text-sm text-muted">Loading the register…</p>;
  if (register.error || !register.data) {
    return (
      <p role="alert" className="rounded-xl border border-line bg-white p-5 text-sm text-err">
        {apiErrorMessage(register.error)}
      </p>
    );
  }
  return <LessonForm key={register.data.taken?.at ?? "new"} register={register.data} onMessage={props.onMessage} />;
}

function LessonForm({ register: r, onMessage }: { register: LessonRegister; onMessage: (m: Message) => void }) {
  const [statuses, setStatuses] = useState<Record<string, AttendanceStatus>>(() => Object.fromEntries(r.lines.map((l) => [l.studentId, l.status])));
  const [save, saving] = useSaveLessonRegisterMutation();
  const counts = { present: 0, absent: 0, late: 0, excused: 0 };
  for (const l of r.lines) counts[statuses[l.studentId] ?? "present"]++;

  async function submit() {
    onMessage(null);
    try {
      const saved = await save({
        sectionId: r.section.id,
        period: r.period,
        day: r.day,
        lines: r.lines.filter((l) => statuses[l.studentId] !== "present").map((l) => ({ studentId: l.studentId, status: statuses[l.studentId] })),
      }).unwrap();
      onMessage({ kind: "ok", text: `${r.section.label}, period ${r.period} (${r.subject.name}): ${saved.counts.present} present, ${saved.counts.absent} absent, ${saved.counts.late} late.` });
    } catch (err) {
      onMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <section className="rounded-xl border border-line bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold">
            {r.section.label} · {r.subject.name}
          </h2>
          <p className="mt-0.5 text-sm text-muted">
            Period {r.period}
            {r.start ? ` (${r.start}–${r.end})` : ""}
            {r.room ? ` · room ${r.room}` : ""} · {r.taken ? `taken by ${r.taken.by}` : "not taken yet: everyone starts present"}
          </p>
          <p className="mt-1 text-xs text-muted">
            Present {counts.present} · absent {counts.absent} · late {counts.late} · excused {counts.excused}
          </p>
        </div>
        {r.editable && (
          <button type="button" disabled={saving.isLoading} onClick={() => void submit()} className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-60">
            {saving.isLoading ? "Saving…" : r.taken ? "Save the changes" : "Save the register"}
          </button>
        )}
      </div>
      {!r.editable && r.reason && <p className="mx-5 mt-4 rounded-lg bg-ground p-3 text-sm text-muted">{r.reason}</p>}
      <ol>
        {r.lines.map((l, i) => {
          const status = statuses[l.studentId] ?? "present";
          const atSchoolButAbsent = status === "absent" && (l.daily === "present" || l.daily === "late");
          return (
            <li key={l.studentId} className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-2 last:border-0">
              <span className="w-6 text-right text-xs text-muted">{i + 1}</span>
              <span className="min-w-40 flex-1">
                <span className="block text-sm">{l.fullName}</span>
                <span className={`block text-[11px] ${atSchoolButAbsent ? "font-semibold text-err" : "text-muted"}`}>
                  {l.daily ? DAILY[l.daily] : "day register not taken"}
                  {atSchoolButAbsent ? " — missing this lesson" : ""}
                </span>
              </span>
              <span role="radiogroup" aria-label={`Attendance of ${l.fullName}`} className="flex gap-1">
                {STATUSES.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    role="radio"
                    aria-checked={status === s.value}
                    title={s.label}
                    disabled={!r.editable}
                    onClick={() => setStatuses({ ...statuses, [l.studentId]: s.value })}
                    className={`h-8 min-w-8 rounded-md border px-2 text-xs font-semibold ${status === s.value ? s.on : "border-line bg-white text-muted hover:bg-ground"}`}
                  >
                    <span className="sm:hidden">{s.short}</span>
                    <span className="hidden sm:inline">{s.label}</span>
                  </button>
                ))}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

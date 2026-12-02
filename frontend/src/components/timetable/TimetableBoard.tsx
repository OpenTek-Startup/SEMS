"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetSectionsQuery } from "@/lib/api/academicApi";
import { useGetStaffQuery } from "@/lib/api/staffApi";
import {
  useClearLessonMutation,
  useGetPeriodsQuery,
  useGetSectionWeekQuery,
  useGetTeacherWeekQuery,
  useSavePeriodsMutation,
  useSetLessonMutation,
  type Lesson,
  type Period,
  type PeriodKind,
  type SectionWeek,
  type Week,
} from "@/lib/api/timetableApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { useTier } from "@/lib/tiers";
import { Notice, dangerButton, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

type Tab = "class" | "teacher" | "bells";

/**
 * /timetable — the weekly timetable (module "timetable", SRS FR-AC-03).
 * Class: one class's week; whoever manages the timetable clicks a lesson
 * period to put a subject in it (its teacher comes from Academic structure →
 * Teachers). A teacher or a room can never be in two classes at once.
 * Teacher: a teacher's week across classes (your own by default).
 * Bell times: the periods of the school day, lessons and breaks.
 */
export default function TimetableBoard() {
  const canView = useCan(PERMISSIONS.academicView);
  const canManage = useCan(PERMISSIONS.timetableManage);
  const modules = useActiveModules();
  const active = modules.codes.has("timetable");
  const { words } = useTier();
  const [tab, setTab] = useState<Tab>("class");
  const periods = useGetPeriodsQuery(undefined, { skip: !canView || !active });

  let blocked: string | null = null;
  if (!canView) blocked = "You do not have permission to see the timetable.";
  else if (!modules.isLoading && !active) blocked = "The Timetable module is not active for your school.";

  const tabs: { id: Tab; label: string }[] = [
    { id: "class", label: `${words.group} timetable` },
    { id: "teacher", label: `${words.teacher} timetable` },
    { id: "bells", label: "Bell times" },
  ];

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8 print:max-w-none print:p-0">
        <p className="text-sm text-muted print:hidden">Academics{periods.data ? ` · ${periods.data.year.name}` : ""}</p>
        <h1 className="mt-1 text-[28px] leading-tight font-semibold print:hidden">Timetable</h1>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : modules.isLoading || periods.isLoading ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : periods.error ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {apiErrorMessage(periods.error)}
          </p>
        ) : (
          <>
            <div role="tablist" aria-label="Timetable" className="mt-5 flex gap-1 border-b border-line print:hidden">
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
            <div role="tabpanel" className="mt-4">
              {tab === "class" && <ClassTab canManage={canManage} />}
              {tab === "teacher" && <TeacherTab />}
              {tab === "bells" && periods.data && (
                <BellsTab
                  key={JSON.stringify(periods.data.periods)}
                  periods={periods.data.periods}
                  saved={periods.data.saved}
                  canManage={canManage}
                />
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- grid

/** The week as a table: periods down, days across. */
function WeekGrid({
  week,
  show,
  onPick,
  picked,
}: {
  week: Week;
  /** what a lesson cell shows under the subject */
  show: "teacher" | "class";
  onPick?: (day: number, period: number) => void;
  picked?: { day: number; period: number } | null;
}) {
  const at = new Map(week.slots.map((s) => [`${s.day}:${s.period}`, s]));
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-white print:overflow-visible print:border-0">
      <table className="w-full min-w-[720px] border-collapse text-sm">
        <thead>
          <tr className="bg-ground text-left text-xs uppercase tracking-wide text-muted">
            <th className="w-28 border-b border-line px-3 py-2">Period</th>
            {week.days.map((d) => (
              <th key={d.day} className="border-b border-l border-line px-3 py-2">
                {d.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {week.periods.map((p) =>
            p.kind === "break" ? (
              <tr key={p.number} className="bg-ground/60 text-xs text-muted">
                <td className="border-b border-line px-3 py-1.5">
                  {p.start}–{p.end}
                </td>
                <td colSpan={week.days.length} className="border-b border-l border-line px-3 py-1.5 text-center font-medium">
                  {p.label ?? "Break"}
                </td>
              </tr>
            ) : (
              <tr key={p.number}>
                <td className="border-b border-line px-3 py-2 align-top">
                  <p className="font-medium">Period {p.number}</p>
                  <p className="text-xs text-muted">
                    {p.start}–{p.end}
                  </p>
                </td>
                {week.days.map((d) => {
                  const lesson = at.get(`${d.day}:${p.number}`);
                  const isPicked = picked?.day === d.day && picked.period === p.number;
                  const body = lesson ? <LessonCell lesson={lesson} show={show} /> : <span className="text-xs text-muted">{onPick ? "+" : ""}</span>;
                  return (
                    <td
                      key={d.day}
                      className={`h-16 border-b border-l border-line p-0 align-top ${isPicked ? "bg-brand/10 ring-2 ring-brand ring-inset" : ""}`}
                    >
                      {onPick ? (
                        <button
                          type="button"
                          onClick={() => onPick(d.day, p.number)}
                          aria-label={`${d.name}, period ${p.number}${lesson ? `: ${lesson.subject.name}` : ", empty"}`}
                          className="h-full min-h-16 w-full px-3 py-2 text-left hover:bg-ground"
                        >
                          {body}
                        </button>
                      ) : (
                        <div className="px-3 py-2">{body}</div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}

function LessonCell({ lesson, show }: { lesson: Lesson; show: "teacher" | "class" }) {
  const under = show === "teacher" ? (lesson.teacher?.name ?? "No teacher yet") : lesson.section.label;
  return (
    <span className="block leading-tight">
      <span className="block font-semibold text-ink" title={lesson.subject.name}>
        {lesson.subject.code}
      </span>
      <span className={`block text-xs ${show === "teacher" && !lesson.teacher ? "text-warn" : "text-muted"}`}>{under}</span>
      {lesson.room && <span className="block text-xs text-muted">{lesson.room}</span>}
    </span>
  );
}

// --------------------------------------------------------------- class

function ClassTab({ canManage }: { canManage: boolean }) {
  const { words } = useTier();
  const sections = useGetSectionsQuery();
  const [sectionId, setSectionId] = useState("");
  const [picked, setPicked] = useState<{ day: number; period: number } | null>(null);
  const chosen = sectionId || sections.data?.[0]?.id || "";
  const query = useGetSectionWeekQuery(chosen, { skip: !chosen });
  const week = { data: query.currentData, error: query.error };

  if (sections.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if ((sections.data ?? []).length === 0) {
    return <p className="text-sm text-muted">There are no {words.groups.toLowerCase()} yet. Add them in Academic structure first.</p>;
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <label className="block w-64 text-sm font-medium">
          {words.group}
          <select
            value={chosen}
            onChange={(e) => {
              setSectionId(e.target.value);
              setPicked(null);
            }}
            className={inputClass}
          >
            {(sections.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => window.print()} className={smallButton}>
          Print
        </button>
      </div>
      {week.error ? (
        <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
          {apiErrorMessage(week.error)}
        </p>
      ) : week.data ? (
        <>
          <h2 className="mt-5 text-lg font-semibold">
            {week.data.section.label} <span className="text-sm font-normal text-muted">· {week.data.year.name}</span>
          </h2>
          {canManage && <p className="mt-1 text-sm text-muted print:hidden">Click a period to put a lesson in it or to change it.</p>}
          <div className="mt-3 grid gap-4 lg:grid-cols-[1fr_300px] print:block">
            <WeekGrid week={week.data} show="teacher" onPick={canManage ? (day, period) => setPicked({ day, period }) : undefined} picked={picked} />
            <div className="space-y-4 print:hidden">
              {canManage && picked && <LessonEditor key={`${chosen}:${picked.day}:${picked.period}`} week={week.data} cell={picked} onDone={() => setPicked(null)} />}
              <LoadSummary week={week.data} />
            </div>
          </div>
        </>
      ) : (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      )}
    </div>
  );
}

function LessonEditor({ week, cell, onDone }: { week: SectionWeek; cell: { day: number; period: number }; onDone: () => void }) {
  const { words } = useTier();
  const current = week.slots.find((s) => s.day === cell.day && s.period === cell.period) ?? null;
  const [subjectId, setSubjectId] = useState(current?.subject.id ?? week.load[0]?.subjectId ?? "");
  const [room, setRoom] = useState(current?.room ?? "");
  const [message, setMessage] = useState<Message>(null);
  const [setLesson, { isLoading: saving }] = useSetLessonMutation();
  const [clearLesson, { isLoading: clearing }] = useClearLessonMutation();
  const dayName = week.days.find((d) => d.day === cell.day)?.name ?? `Day ${cell.day}`;

  async function save(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await setLesson({ sectionId: week.section.id, day: cell.day, period: cell.period, subjectId, room: room.trim() || null }).unwrap();
      onDone();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function clear() {
    setMessage(null);
    try {
      await clearLesson({ sectionId: week.section.id, day: cell.day, period: cell.period }).unwrap();
      onDone();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} className="rounded-xl border border-line bg-white p-4">
      <p className="text-sm font-semibold">
        {dayName}, period {cell.period}
      </p>
      {week.load.length === 0 ? (
        <p className="mt-2 text-sm text-muted">This {words.group.toLowerCase()} has no {words.subjects.toLowerCase()} yet.</p>
      ) : (
        <>
          <label className="mt-3 block text-sm font-medium">
            {words.subject}
            <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} className={inputClass}>
              {week.load.map((l) => (
                <option key={l.subjectId} value={l.subjectId}>
                  {l.code} · {l.name}
                </option>
              ))}
            </select>
          </label>
          <p className="mt-1 text-xs text-muted">
            {words.teacher}: {week.load.find((l) => l.subjectId === subjectId)?.teacher ?? "not assigned yet"}
          </p>
          <label className="mt-3 block text-sm font-medium">
            Room <span className="font-normal text-muted">(optional)</span>
            <input value={room} onChange={(e) => setRoom(e.target.value)} maxLength={40} placeholder="Lab 1" className={inputClass} />
          </label>
        </>
      )}
      <div className="mt-3">
        <Notice message={message} />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {week.load.length > 0 && (
          <button type="submit" disabled={saving || !subjectId} className={smallPrimaryButton}>
            {saving ? "Saving…" : "Save"}
          </button>
        )}
        {current && (
          <button type="button" onClick={() => void clear()} disabled={clearing} className={dangerButton}>
            {clearing ? "Clearing…" : "Clear"}
          </button>
        )}
        <button type="button" onClick={onDone} className={smallButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function LoadSummary({ week }: { week: SectionWeek }) {
  const { words } = useTier();
  const total = week.load.reduce((sum, l) => sum + l.lessons, 0);
  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <p className="text-sm font-semibold">Lessons a week</p>
      <p className="text-xs text-muted">{total} in all</p>
      <ul className="mt-2 divide-y divide-line text-sm">
        {week.load.map((l) => (
          <li key={l.subjectId} className="flex items-start justify-between gap-2 py-1.5">
            <span>
              <span className="font-medium">{l.code}</span> <span className="text-muted">{l.name}</span>
              <span className={`block text-xs ${l.teacher ? "text-muted" : "text-warn"}`}>{l.teacher ?? `No ${words.teacher.toLowerCase()} assigned`}</span>
            </span>
            <span className={`shrink-0 font-semibold ${l.lessons === 0 ? "text-warn" : ""}`}>{l.lessons}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------- teacher

function TeacherTab() {
  const { words } = useTier();
  const modules = useActiveModules();
  const canPick = useCan(PERMISSIONS.staffView) && modules.codes.has("staff");
  const staff = useGetStaffQuery({ status: "active", category: "teaching" }, { skip: !canPick });
  const [staffMemberId, setStaffMemberId] = useState("");
  const week = useGetTeacherWeekQuery(staffMemberId || undefined);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        {canPick ? (
          <label className="block w-72 text-sm font-medium">
            {words.teacher}
            <select value={staffMemberId} onChange={(e) => setStaffMemberId(e.target.value)} className={inputClass}>
              <option value="">My own timetable</option>
              {(staff.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.fullName}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span />
        )}
        <button type="button" onClick={() => window.print()} className={smallButton}>
          Print
        </button>
      </div>
      {week.isLoading ? (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      ) : week.error ? (
        <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
          {apiErrorMessage(week.error)}
        </p>
      ) : week.data && !week.data.teacher ? (
        <p className="mt-4 text-sm text-muted">
          Your account is not linked to a staff record, so you have no timetable of your own.
          {canPick ? ` Choose a ${words.teacher.toLowerCase()} above.` : ""}
        </p>
      ) : week.data?.teacher ? (
        <>
          <h2 className="mt-5 text-lg font-semibold">
            {week.data.teacher.name}{" "}
            <span className="text-sm font-normal text-muted">
              · {week.data.slots.length} lesson{week.data.slots.length === 1 ? "" : "s"} a week · {week.data.year.name}
            </span>
          </h2>
          <div className="mt-3">
            <WeekGrid week={week.data} show="class" />
          </div>
        </>
      ) : null}
    </div>
  );
}

// --------------------------------------------------------------- bells

type BellRow = { start: string; end: string; kind: PeriodKind; label: string };

const toRows = (periods: Period[]): BellRow[] =>
  periods.map((p) => ({ start: p.start, end: p.end, kind: p.kind, label: p.label ?? "" }));

function BellsTab({ periods, saved, canManage }: { periods: Period[]; saved: boolean; canManage: boolean }) {
  const [rows, setRows] = useState<BellRow[]>(() => toRows(periods));
  const [message, setMessage] = useState<Message>(null);
  const [savePeriods, { isLoading: saving }] = useSavePeriodsMutation();

  const change = (i: number, patch: Partial<BellRow>) => setRows((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () =>
    setRows((list) => {
      const last = list.length > 0 ? list[list.length - 1] : undefined;
      return [...list, { start: last?.end ?? "07:30", end: last?.end ?? "08:30", kind: "lesson", label: "" }];
    });
  const remove = (i: number) => setRows((list) => list.filter((_, j) => j !== i));

  async function save(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await savePeriods(rows.map((r, i) => ({ number: i + 1, start: r.start, end: r.end, kind: r.kind, label: r.label.trim() || null }))).unwrap();
      setMessage({ kind: "ok", text: "Bell times saved." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} className="max-w-3xl">
      {!saved && (
        <p className="mb-3 rounded-lg bg-ground p-3 text-sm text-muted">
          These are the default bell times. {canManage ? "Change them to match your school day, then save." : ""}
        </p>
      )}
      <div className="overflow-x-auto rounded-xl border border-line bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-ground text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-3 py-2">Period</th>
              <th className="px-3 py-2">Starts</th>
              <th className="px-3 py-2">Ends</th>
              <th className="px-3 py-2">Kind</th>
              <th className="px-3 py-2">Label</th>
              {canManage && <th className="px-3 py-2" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-line">
                <td className="px-3 py-2 font-medium">{i + 1}</td>
                <td className="px-3 py-2">
                  <input
                    type="time"
                    value={r.start}
                    disabled={!canManage}
                    onChange={(e) => change(i, { start: e.target.value })}
                    aria-label={`Period ${i + 1} starts`}
                    className="h-9 rounded-lg border border-line px-2"
                  />
                </td>
                <td className="px-3 py-2">
                  <input
                    type="time"
                    value={r.end}
                    disabled={!canManage}
                    onChange={(e) => change(i, { end: e.target.value })}
                    aria-label={`Period ${i + 1} ends`}
                    className="h-9 rounded-lg border border-line px-2"
                  />
                </td>
                <td className="px-3 py-2">
                  <select
                    value={r.kind}
                    disabled={!canManage}
                    onChange={(e) => change(i, { kind: e.target.value as PeriodKind })}
                    aria-label={`Period ${i + 1} kind`}
                    className="h-9 rounded-lg border border-line px-2"
                  >
                    <option value="lesson">Lesson</option>
                    <option value="break">Break</option>
                  </select>
                </td>
                <td className="px-3 py-2">
                  <input
                    value={r.label}
                    disabled={!canManage}
                    maxLength={30}
                    onChange={(e) => change(i, { label: e.target.value })}
                    placeholder={r.kind === "break" ? "Break" : ""}
                    aria-label={`Period ${i + 1} label`}
                    className="h-9 w-32 rounded-lg border border-line px-2"
                  />
                </td>
                {canManage && (
                  <td className="px-3 py-2 text-right">
                    <button type="button" onClick={() => remove(i)} disabled={rows.length <= 1} className={dangerButton}>
                      Remove
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canManage && (
        <>
          <div className="mt-3">
            <Notice message={message} />
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={add} disabled={rows.length >= 14} className={smallButton}>
              Add a period
            </button>
            <button type="submit" disabled={saving} className={smallPrimaryButton}>
              {saving ? "Saving…" : "Save bell times"}
            </button>
          </div>
          <p className="mt-2 text-xs text-muted">A period that has lessons cannot be removed or made a break; move the lessons first.</p>
        </>
      )}
    </form>
  );
}

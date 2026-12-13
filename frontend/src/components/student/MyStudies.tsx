"use client";

import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetMyPortalQuery } from "@/lib/api/portalApi";
import type { SectionWeek } from "@/lib/api/timetableApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useGetMyHomeworkQuery } from "@/lib/api/homeworkApi";
import { useGetMyClassSyllabusQuery, type Pace } from "@/lib/api/syllabusApi";
import { useModuleActive } from "@/lib/modules/useModules";
import { ChildCard } from "@/components/portal/MyChildren";
import { WorkCards } from "@/components/homework/WorkCards";

/**
 * /my-studies — the student portal (FR-CM-05): a student's own class and
 * weekly timetable, published results with the report card, attendance and
 * school fees. Only for a student's own login (secondary and university).
 */
export default function MyStudies() {
  const canSee = useCan(PERMISSIONS.studentSelf);
  const me = useGetMyPortalQuery(undefined, { skip: !canSee });

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 px-6 py-8">
        <div>
          <p className="text-sm text-muted">Student portal</p>
          <h1 className="mt-1 text-[28px] leading-tight font-semibold">My studies</h1>
        </div>
        {!canSee ? (
          <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
            This page is for students.
          </p>
        ) : me.isLoading ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : me.error || !me.data ? (
          <p role="alert" className="text-sm text-err">
            {apiErrorMessage(me.error)}
          </p>
        ) : (
          <>
            {me.data.timetable && <Timetable week={me.data.timetable} />}
            <MyHomework />
            <MySyllabus />
            <ChildCard child={me.data} reportHref={(termId) => `/my-studies/report-card/${termId}`} />
          </>
        )}
      </main>
    </div>
  );
}

const PACE: Record<Pace, { label: string; className: string }> = {
  ahead: { label: "Ahead", className: "bg-ok-bg text-ok" },
  on_track: { label: "On track", className: "bg-ok-bg text-ok" },
  behind: { label: "Behind", className: "bg-warn-bg text-warn" },
  not_planned: { label: "No dates", className: "bg-ground text-muted" },
};

/** Where my class stands in each subject's syllabus (module "syllabus", FR-CM-05). */
function MySyllabus() {
  const active = useModuleActive("syllabus");
  const data = useGetMyClassSyllabusQuery(undefined, { skip: !active }).data;
  if (!active || !data || data.subjects.length === 0) return null;
  return (
    <section aria-label="Syllabus of my class" className="rounded-xl border border-line bg-white p-5">
      <h2 className="text-lg font-semibold">Syllabus · {data.section?.label}</h2>
      <p className="mt-1 text-sm text-muted">What has been covered in each subject so far this year.</p>
      <ul className="mt-4 space-y-3">
        {data.subjects.map((s) => (
          <li key={s.subject.id}>
            <details>
              <summary className="cursor-pointer list-none">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{s.subject.name}</span>
                  <span className="flex items-center gap-2 text-xs">
                    <span className="text-muted">
                      {s.progress.covered} of {s.progress.topics} topics
                    </span>
                    <span className={`rounded-full px-2 py-0.5 font-medium ${PACE[s.progress.pace].className}`}>{PACE[s.progress.pace].label}</span>
                  </span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-ground" aria-hidden>
                  <div className="h-2 rounded-full bg-brand" style={{ width: `${s.progress.percent ?? 0}%` }} />
                </div>
              </summary>
              <ol className="mt-2 space-y-1 pl-4 text-sm">
                {s.topics.map((t, i) => (
                  <li key={i} className={t.coveredOn ? "" : "text-muted"}>
                    {t.coveredOn ? "✓" : "○"} {t.title}
                    <span className="text-xs text-muted">
                      {t.coveredOn ? ` · covered ${t.coveredOn}` : t.plannedDate ? ` · planned ${t.plannedDate}` : ""}
                    </span>
                  </li>
                ))}
              </ol>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The homework of my class (module "homework"), to hand in from here. */
function MyHomework() {
  const active = useModuleActive("homework");
  const work = useGetMyHomeworkQuery(undefined, { skip: !active });
  if (!active) return null;
  return (
    <section aria-label="My homework" className="rounded-xl border border-line bg-white p-5">
      <h2 className="text-lg font-semibold">My homework</h2>
      {work.isLoading ? (
        <p className="mt-2 text-sm text-muted">Loading…</p>
      ) : work.error ? (
        <p role="alert" className="mt-2 text-sm text-err">
          {apiErrorMessage(work.error)}
        </p>
      ) : (
        <WorkCards work={work.data ?? []} canAnswer />
      )}
    </section>
  );
}

function Timetable({ week }: { week: SectionWeek }) {
  const lesson = (day: number, period: number) => week.slots.find((s) => s.day === day && s.period === period);
  return (
    <section className="rounded-xl border border-line bg-white p-5">
      <h2 className="text-lg font-semibold">My timetable · {week.section.label}</h2>
      {week.slots.length === 0 ? (
        <p className="mt-2 text-sm text-muted">The timetable of your class is not published yet.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-xs">
            <thead>
              <tr>
                <th className="border border-line bg-ground px-2 py-1.5 text-left">Time</th>
                {week.days.map((d) => (
                  <th key={d.day} className="border border-line bg-ground px-2 py-1.5 text-left">
                    {d.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {week.periods.map((p) =>
                p.kind === "break" ? (
                  <tr key={p.number}>
                    <td className="border border-line px-2 py-1 text-muted">
                      {p.start}–{p.end}
                    </td>
                    <td colSpan={week.days.length} className="border border-line bg-ground px-2 py-1 text-center text-muted">
                      {p.label ?? "Break"}
                    </td>
                  </tr>
                ) : (
                  <tr key={p.number}>
                    <td className="border border-line px-2 py-1.5 whitespace-nowrap text-muted">
                      {p.start}–{p.end}
                    </td>
                    {week.days.map((d) => {
                      const l = lesson(d.day, p.number);
                      return (
                        <td key={d.day} className="border border-line px-2 py-1.5 align-top">
                          {l && (
                            <>
                              <span className="block font-semibold">{l.subject.name}</span>
                              <span className="block text-muted">
                                {l.teacher?.name ?? ""}
                                {l.room ? ` · ${l.room}` : ""}
                              </span>
                            </>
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
      )}
    </section>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetClassesQuery, useGetYearsQuery } from "@/lib/api/academicApi";
import {
  useAddTopicMutation,
  useCoverTopicMutation,
  useDownloadProgressCsvMutation,
  useGetMySyllabusQuery,
  useGetPlanQuery,
  useGetProgressReportQuery,
  useGetSectionProgressQuery,
  useRemoveTopicMutation,
  useReorderTopicsMutation,
  useUncoverTopicMutation,
  useUpdateTopicMutation,
  type Pace,
  type Plan,
  type Progress,
  type ProgressLine,
} from "@/lib/api/syllabusApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { useTier } from "@/lib/tiers";
import { Badge, Field, Notice, dangerButton, formatDay, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const selectClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";

const PACE: Record<Pace, { label: string; tone: "brand" | "ok" | "muted" }> = {
  ahead: { label: "Ahead", tone: "ok" },
  on_track: { label: "On track", tone: "ok" },
  behind: { label: "Behind", tone: "brand" },
  not_planned: { label: "No dates", tone: "muted" },
};

type Tab = "mine" | "report" | "plan";
type Open = { sectionId: string; subjectId: string } | null;

/**
 * /syllabus — syllabus progress (module "syllabus", SRS FR-AC-02).
 * My classes: the teacher's classes and subjects, and marking topics covered.
 * Progress report: every class and subject against the plan, as a CSV too.
 * Plan: the topics of a subject for a class, with the date each is due.
 */
export default function SyllabusBoard() {
  const modules = useActiveModules();
  const active = modules.codes.has("syllabus");
  const canPlan = useCan(PERMISSIONS.syllabusPlan);
  const [tab, setTab] = useState<Tab>("mine");
  const [open, setOpen] = useState<Open>(null);
  const uni = useTier().tier === "university";
  const tabs: { id: Tab; label: string }[] = [
    { id: "mine", label: uni ? "My courses" : "My classes" },
    { id: "report", label: "Progress report" },
    { id: "plan", label: canPlan ? "Plan the syllabus" : "Syllabus plan" },
  ];

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
        <p className="text-sm text-muted print:hidden">Academics</p>
        <h1 className="mt-1 text-[24px] leading-tight font-semibold">Syllabus progress</h1>
        {!modules.isLoading && !active ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            The Syllabus module is not active for your school.
          </p>
        ) : (
          <>
            <div role="tablist" aria-label="Syllabus" className="mt-5 flex gap-1 border-b border-line print:hidden">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => {
                    setTab(t.id);
                    setOpen(null);
                  }}
                  className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
                    tab === t.id ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div role="tabpanel" className="mt-5">
              {open ? (
                <SectionPanel key={`${open.sectionId}:${open.subjectId}`} open={open} onBack={() => setOpen(null)} />
              ) : tab === "mine" ? (
                <MineTab onOpen={setOpen} />
              ) : tab === "report" ? (
                <ReportTab onOpen={setOpen} />
              ) : (
                <PlanTab canPlan={canPlan} />
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

// -------------------------------------------------------------- shared

function Bar({ p }: { p: Progress }) {
  return (
    <div className="w-full" title={`${p.covered} of ${p.topics} covered; ${p.due} due by today`}>
      <div className="relative h-2 rounded-full bg-ground">
        <div className="absolute inset-y-0 left-0 rounded-full bg-brand" style={{ width: `${p.percent ?? 0}%` }} />
        {p.expectedPercent !== null && (
          <div className="absolute -top-1 h-4 w-0.5 bg-ink" style={{ left: `calc(${Math.min(p.expectedPercent, 100)}% - 1px)` }} aria-hidden />
        )}
      </div>
      <p className="mt-1 text-xs text-muted">
        {p.covered}/{p.topics} covered{p.overdue > 0 ? ` · ${p.overdue} overdue` : ""}
        {p.coveredLate > 0 ? ` · ${p.coveredLate} late` : ""}
      </p>
    </div>
  );
}

function Lines({ lines, onOpen, showTeacher }: { lines: ProgressLine[]; onOpen: (o: Open) => void; showTeacher: boolean }) {
  const { words } = useTier();
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-white">
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className="bg-ground text-left text-xs uppercase tracking-wide text-muted">
            <th className="px-3 py-2">{words.group}</th>
            <th className="px-3 py-2">{words.subject}</th>
            {showTeacher && <th className="px-3 py-2">{words.teacher === "Lecturer" ? "Lecturer" : "Teacher"}</th>}
            <th className="w-64 px-3 py-2">Covered (the line marks where the plan expects it)</th>
            <th className="px-3 py-2">Pace</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={`${l.section.id}:${l.subject.id}`} className="border-t border-line">
              <td className="px-3 py-2">
                <button type="button" onClick={() => onOpen({ sectionId: l.section.id, subjectId: l.subject.id })} className="font-medium text-brand hover:underline">
                  {l.section.label}
                </button>
              </td>
              <td className="px-3 py-2">
                {l.subject.code} <span className="text-muted">{l.subject.name}</span>
              </td>
              {showTeacher && <td className="px-3 py-2">{l.teacher ?? <span className="text-warn">not assigned</span>}</td>}
              <td className="px-3 py-2">
                {l.progress.topics === 0 ? <span className="text-xs text-muted">No plan yet</span> : <Bar p={l.progress} />}
              </td>
              <td className="px-3 py-2">{l.progress.topics > 0 && <Badge tone={PACE[l.progress.pace].tone}>{PACE[l.progress.pace].label}</Badge>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- mine

function MineTab({ onOpen }: { onOpen: (o: Open) => void }) {
  const mine = useGetMySyllabusQuery();
  if (mine.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (mine.error || !mine.data) {
    return (
      <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
        {apiErrorMessage(mine.error)}
      </p>
    );
  }
  if (mine.data.lines.length === 0) {
    return <p className="text-sm text-muted">You teach no class this year, or your account is not linked to a staff record. The progress report shows every class.</p>;
  }
  return <Lines lines={mine.data.lines} onOpen={onOpen} showTeacher={false} />;
}

// -------------------------------------------------------------- report

function ReportTab({ onOpen }: { onOpen: (o: Open) => void }) {
  const years = useGetYearsQuery();
  const terms = years.data?.find((y) => y.isCurrent)?.terms ?? [];
  const [termId, setTermId] = useState("");
  const report = useGetProgressReportQuery({ termId: termId || undefined });
  const [download, { isLoading: downloading }] = useDownloadProgressCsvMutation();
  const [message, setMessage] = useState<Message>(null);

  async function saveCsv() {
    setMessage(null);
    try {
      const text = await download({ termId: termId || undefined }).unwrap();
      const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `syllabus-progress-${report.data?.year.name ?? "year"}${termId ? `-${terms.find((t) => t.id === termId)?.name ?? "term"}` : ""}.csv`.replace(/\s+/g, "-");
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <label className="block w-56 text-xs font-medium text-muted">
          Topics of
          <select value={termId} onChange={(e) => setTermId(e.target.value)} className={selectClass}>
            <option value="">The whole year</option>
            {terms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-2">
          <button type="button" onClick={() => void saveCsv()} disabled={downloading} className={smallButton}>
            {downloading ? "Preparing…" : "Download CSV"}
          </button>
          <button type="button" onClick={() => window.print()} className={smallButton}>
            Print
          </button>
        </div>
      </div>
      <Notice message={message} />
      {report.isLoading ? (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      ) : report.error || !report.data ? (
        <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
          {apiErrorMessage(report.error)}
        </p>
      ) : report.data.lines.length === 0 ? (
        <p className="mt-4 text-sm text-muted">No syllabus has been planned yet.</p>
      ) : (
        <>
          <p className="mt-4 text-sm text-muted">
            {report.data.year.name}
            {report.data.term ? ` · ${report.data.term.name}` : ""} · as of {formatDay(report.data.today)} · {report.data.totals.behind} behind ·{" "}
            {report.data.totals.onTrack} on track · {report.data.totals.ahead} ahead
          </p>
          <div className="mt-3">
            <Lines lines={report.data.lines} onOpen={onOpen} showTeacher />
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------- section

function SectionPanel({ open, onBack }: { open: NonNullable<Open>; onBack: () => void }) {
  const view = useGetSectionProgressQuery(open);
  const [cover, { isLoading: covering }] = useCoverTopicMutation();
  const [uncover, { isLoading: uncovering }] = useUncoverTopicMutation();
  const [dates, setDates] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<Message>(null);

  if (view.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (view.error || !view.data) {
    return (
      <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
        {apiErrorMessage(view.error)}
      </p>
    );
  }
  const d = view.data;

  async function mark(topicId: string) {
    setMessage(null);
    try {
      await cover({ topicId, sectionId: d.section.id, coveredOn: dates[topicId] || d.today }).unwrap();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function unmark(topicId: string) {
    setMessage(null);
    try {
      await uncover({ topicId, sectionId: d.section.id }).unwrap();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div>
      <button type="button" onClick={onBack} className={`${smallButton} print:hidden`}>
        ← Back
      </button>
      <h2 className="mt-3 text-xl font-semibold">
        {d.section.label} · {d.subject.code} {d.subject.name}
      </h2>
      <p className="text-sm text-muted">
        {d.year.name} · teacher: {d.teacher?.name ?? "not assigned"}
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-line bg-white p-4">
          <p className="text-xs text-muted">Whole year</p>
          <Bar p={d.progress} />
          <div className="mt-2">
            <Badge tone={PACE[d.progress.pace].tone}>{PACE[d.progress.pace].label}</Badge>
          </div>
        </div>
        {d.terms
          .filter((t) => t.progress.topics > 0)
          .map((t) => (
            <div key={t.id} className="rounded-xl border border-line bg-white p-4">
              <p className="text-xs text-muted">{t.name}</p>
              <Bar p={t.progress} />
            </div>
          ))}
      </div>
      <Notice message={message} />
      {d.topics.length === 0 ? (
        <p className="mt-4 text-sm text-muted">No topic is planned for this subject yet.</p>
      ) : (
        <ol className="mt-4 divide-y divide-line rounded-xl border border-line bg-white text-sm">
          {d.topics.map((t) => {
            const overdue = !t.coveredOn && t.plannedDate !== null && t.plannedDate <= d.today;
            return (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-medium">
                    {t.position}. {t.title}
                  </p>
                  <p className={`text-xs ${overdue ? "text-warn" : "text-muted"}`}>
                    {t.term ? `${t.term.name} · ` : ""}
                    {t.plannedDate ? `planned for ${formatDay(t.plannedDate)}` : "no planned date"}
                    {overdue ? " · overdue" : ""}
                  </p>
                </div>
                {t.coveredOn ? (
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted">
                      Covered {formatDay(t.coveredOn)}
                      {t.recordedBy ? ` · ${t.recordedBy}` : ""}
                    </span>
                    {d.canRecord && (
                      <button type="button" onClick={() => void unmark(t.id)} disabled={uncovering} className={smallButton}>
                        Undo
                      </button>
                    )}
                  </div>
                ) : d.canRecord ? (
                  <div className="flex items-center gap-2 print:hidden">
                    <input
                      type="date"
                      value={dates[t.id] ?? d.today}
                      max={d.today}
                      onChange={(e) => setDates((x) => ({ ...x, [t.id]: e.target.value }))}
                      aria-label={`Day ${t.title} was covered`}
                      className="h-9 rounded-lg border border-line px-2"
                    />
                    <button type="button" onClick={() => void mark(t.id)} disabled={covering} className={smallPrimaryButton}>
                      Covered
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-muted">Not covered yet</span>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- plan

function PlanTab({ canPlan }: { canPlan: boolean }) {
  const { words } = useTier();
  const classes = useGetClassesQuery();
  const [classId, setClassId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const list = classes.data ?? [];
  const chosenClass = list.find((c) => c.id === classId) ?? list[0];
  const subjects = chosenClass?.subjects ?? [];
  const chosenSubject = subjects.find((s) => s.subjectId === subjectId) ?? subjects[0];
  const plan = useGetPlanQuery(
    { classId: chosenClass?.id ?? "", subjectId: chosenSubject?.subjectId ?? "" },
    { skip: !chosenClass || !chosenSubject },
  );
  if (classes.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (list.length === 0) return <p className="text-sm text-muted">There are no {words.groups.toLowerCase()} yet.</p>;

  return (
    <div>
      <div className="flex flex-wrap gap-3">
        <label className="block w-56 text-xs font-medium text-muted">
          Class
          <select
            value={chosenClass?.id ?? ""}
            onChange={(e) => {
              setClassId(e.target.value);
              setSubjectId("");
            }}
            className={selectClass}
          >
            {list.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block w-64 text-xs font-medium text-muted">
          {words.subject}
          <select value={chosenSubject?.subjectId ?? ""} onChange={(e) => setSubjectId(e.target.value)} className={selectClass}>
            {subjects.map((s) => (
              <option key={s.subjectId} value={s.subjectId}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!chosenSubject ? (
        <p className="mt-4 text-sm text-muted">This class has no {words.subjects.toLowerCase()} yet.</p>
      ) : plan.isLoading || !plan.currentData ? (
        plan.error ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {apiErrorMessage(plan.error)}
          </p>
        ) : (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        )
      ) : (
        <PlanEditor key={`${chosenClass.id}:${chosenSubject.subjectId}`} plan={plan.currentData} classId={chosenClass.id} subjectId={chosenSubject.subjectId} canPlan={canPlan} />
      )}
    </div>
  );
}

function PlanEditor({ plan, classId, subjectId, canPlan }: { plan: Plan; classId: string; subjectId: string; canPlan: boolean }) {
  const [reorder, { isLoading: moving }] = useReorderTopicsMutation();
  const [remove] = useRemoveTopicMutation();
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const ids = plan.topics.map((t) => t.id);

  async function move(i: number, delta: number) {
    const next = [...ids];
    const [item] = next.splice(i, 1);
    next.splice(i + delta, 0, item);
    setMessage(null);
    try {
      await reorder({ classId, subjectId, topicIds: next }).unwrap();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function drop(id: string) {
    setMessage(null);
    try {
      await remove(id).unwrap();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="mt-4 grid gap-6 lg:grid-cols-[1fr_340px]">
      <section>
        <p className="text-sm text-muted">
          {plan.year.name} · {plan.topics.length} topic{plan.topics.length === 1 ? "" : "s"} · shared by the {plan.sections} section
          {plan.sections === 1 ? "" : "s"} of the class
        </p>
        <Notice message={message} />
        {plan.topics.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No topic yet.{canPlan ? " Add the first one." : ""}</p>
        ) : (
          <ol className="mt-3 divide-y divide-line rounded-xl border border-line bg-white text-sm">
            {plan.topics.map((t, i) =>
              editing === t.id ? (
                <li key={t.id} className="p-3">
                  <TopicForm plan={plan} classId={classId} subjectId={subjectId} topic={t} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                  <div>
                    <p className="font-medium">
                      {t.position}. {t.title}
                    </p>
                    <p className="text-xs text-muted">
                      {t.term ? `${t.term.name} · ` : ""}
                      {t.plannedDate ? formatDay(t.plannedDate) : "no date"} · covered in {t.coveredIn} of {plan.sections}
                    </p>
                  </div>
                  {canPlan && (
                    <div className="flex gap-1">
                      <button type="button" disabled={moving || i === 0} onClick={() => void move(i, -1)} aria-label="Move up" className={smallButton}>
                        ↑
                      </button>
                      <button type="button" disabled={moving || i === plan.topics.length - 1} onClick={() => void move(i, 1)} aria-label="Move down" className={smallButton}>
                        ↓
                      </button>
                      <button type="button" onClick={() => setEditing(t.id)} className={smallButton}>
                        Edit
                      </button>
                      <button type="button" disabled={t.coveredIn > 0} onClick={() => void drop(t.id)} className={dangerButton} title={t.coveredIn > 0 ? "Already covered somewhere" : undefined}>
                        Remove
                      </button>
                    </div>
                  )}
                </li>
              ),
            )}
          </ol>
        )}
      </section>
      {canPlan && (
        <div className="h-fit rounded-xl border border-line bg-white p-4">
          <p className="font-semibold">Add a topic</p>
          <TopicForm key={plan.topics.length} plan={plan} classId={classId} subjectId={subjectId} />
        </div>
      )}
    </div>
  );
}

function TopicForm({
  plan,
  classId,
  subjectId,
  topic,
  onDone,
}: {
  plan: Plan;
  classId: string;
  subjectId: string;
  topic?: Plan["topics"][number];
  onDone?: () => void;
}) {
  const [title, setTitle] = useState(topic?.title ?? "");
  const [termId, setTermId] = useState(topic?.term?.id ?? plan.terms[0]?.id ?? "");
  const [plannedDate, setPlanned] = useState(topic?.plannedDate ?? "");
  const [message, setMessage] = useState<Message>(null);
  const [add, { isLoading: adding }] = useAddTopicMutation();
  const [update, { isLoading: saving }] = useUpdateTopicMutation();
  const term = plan.terms.find((t) => t.id === termId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      if (topic) await update({ id: topic.id, title, termId: termId || null, plannedDate: plannedDate || null }).unwrap();
      else await add({ classId, subjectId, title, termId: termId || null, plannedDate: plannedDate || null }).unwrap();
      if (onDone) onDone();
      else {
        setTitle("");
        setPlanned("");
      }
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="mt-2 space-y-3">
      <Field label="Topic" value={title} onChange={setTitle} width="w-full" placeholder="Linear equations" />
      <label className="block text-xs font-medium text-muted">
        Term
        <select value={termId} onChange={(e) => setTermId(e.target.value)} className={selectClass}>
          <option value="">Whole year</option>
          {plan.terms.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-xs font-medium text-muted">
        Planned for (optional)
        <input
          type="date"
          value={plannedDate}
          min={term?.start ?? plan.year.start}
          max={term?.end ?? plan.year.end}
          onChange={(e) => setPlanned(e.target.value)}
          className={selectClass}
        />
      </label>
      <Notice message={message} />
      <div className="flex gap-2">
        <button type="submit" disabled={adding || saving} className={smallPrimaryButton}>
          {adding || saving ? "Saving…" : topic ? "Save" : "Add"}
        </button>
        {onDone && (
          <button type="button" onClick={onDone} className={smallButton}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

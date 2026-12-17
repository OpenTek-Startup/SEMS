"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useAssignmentActionMutation,
  useCreateAssignmentMutation,
  useGetAssignmentQuery,
  useGetHomeworkClassesQuery,
  useGetHomeworkQuery,
  useGradeWorkMutation,
  useRemoveAssignmentMutation,
  useUpdateAssignmentMutation,
  type Assignment,
  type AssignmentDetail,
  type AssignmentInput,
  type AssignmentStatus,
} from "@/lib/api/homeworkApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { Badge, Notice, dangerButton, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";
import { STATE, dueLabel } from "./WorkCards";
import { useTier } from "@/lib/tiers";

const inputClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";

const STATUS: Record<AssignmentStatus, { label: string; tone: "brand" | "ok" | "muted" }> = {
  draft: { label: "Draft", tone: "muted" },
  published: { label: "Published", tone: "brand" },
  closed: { label: "Closed", tone: "ok" },
};

/** "2026-12-14T08:00" in the browser's time zone, for a datetime-local input. */
function localInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A week from now at 08:00. */
function defaultDue(): string {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  d.setHours(8, 0, 0, 0);
  return d.toISOString();
}

/**
 * /homework — homework and assignments (module "homework", SRS FR-AC-04).
 * A teacher sets work for the classes and subjects they teach: instructions,
 * textbook pages, links to files, a deadline and an optional score. Once
 * published, students hand in from their portal and parents follow; the
 * teacher grades each answer (or work handed in on paper) and closes it.
 */
export default function HomeworkBoard() {
  const modules = useActiveModules();
  const active = modules.codes.has("homework");
  const canManage = useCan(PERMISSIONS.homeworkManage);
  const uni = useTier().tier === "university";
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const classes = useGetHomeworkClassesQuery(undefined, { skip: !active || !canManage });
  const [sectionId, subjectId] = filter ? filter.split("|") : [undefined, undefined];
  const list = useGetHomeworkQuery(filter ? { sectionId, subjectId } : undefined, { skip: !active || !canManage });

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
        <p className="text-sm text-muted">Academics</p>
        <h1 className="mt-1 text-[28px] leading-tight font-semibold">Homework</h1>
        {!modules.isLoading && !active ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            The Homework module is not active for your school.
          </p>
        ) : !canManage ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            This page is for teachers.
          </p>
        ) : (
          <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <section aria-label="Homework list" className="rounded-xl border border-line bg-white p-5">
              <div className="flex flex-wrap items-end gap-2">
                <label className="block flex-1 text-xs font-medium text-muted">
                  {uni ? "Group and course" : "Class and subject"}
                  <select value={filter} onChange={(e) => setFilter(e.target.value)} className={inputClass}>
                    <option value="">{uni ? "All my courses" : "All my classes"}</option>
                    {(classes.data ?? []).map((c) => (
                      <option key={`${c.section.id}|${c.subject.id}`} value={`${c.section.id}|${c.subject.id}`}>
                        {c.section.label} · {c.subject.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className={smallPrimaryButton}
                  onClick={() => {
                    setCreating(true);
                    setSelected(null);
                  }}
                  disabled={(classes.data ?? []).length === 0}
                >
                  New homework
                </button>
              </div>
              {classes.data && classes.data.length === 0 && <p className="mt-3 text-sm text-muted">You have no class assigned this year.</p>}
              {list.isLoading ? (
                <p className="mt-4 text-sm text-muted">Loading…</p>
              ) : list.error ? (
                <p role="alert" className="mt-4 text-sm text-err">
                  {apiErrorMessage(list.error)}
                </p>
              ) : (list.data ?? []).length === 0 ? (
                <p className="mt-4 text-sm text-muted">No homework yet.</p>
              ) : (
                <ul className="mt-4 divide-y divide-line">
                  {list.data!.map((a) => (
                    <li key={a.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(a.id);
                          setCreating(false);
                        }}
                        className={`w-full px-2 py-3 text-left hover:bg-ground ${selected === a.id ? "bg-brand-tint" : ""}`}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{a.title}</span>
                          <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge>
                        </span>
                        <span className="block text-xs text-muted">
                          {a.section.label} · {a.subject.name} · due {dueLabel(a.dueAt)}
                        </span>
                        {a.status !== "draft" && (
                          <span className="block text-xs text-muted">
                            {a.summary.submitted}/{a.summary.students} handed in · {a.summary.graded} graded
                            {a.summary.average !== null ? ` · average ${a.summary.average}` : ""}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section aria-label="Homework detail" className="rounded-xl border border-line bg-white p-5">
              {creating ? (
                <AssignmentForm
                  classes={classes.data ?? []}
                  onDone={(id) => {
                    setCreating(false);
                    setSelected(id);
                  }}
                />
              ) : selected ? (
                <Detail id={selected} onRemoved={() => setSelected(null)} />
              ) : (
                <p className="text-sm text-muted">Choose a piece of homework, or set a new one.</p>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

function AssignmentForm({
  classes,
  existing,
  onDone,
}: {
  classes: { section: { id: string; label: string }; subject: { id: string; name: string } }[];
  existing?: Assignment;
  onDone: (id: string) => void;
}) {
  const uni = useTier().tier === "university";
  const [cell, setCell] = useState(existing ? `${existing.section.id}|${existing.subject.id}` : classes[0] ? `${classes[0].section.id}|${classes[0].subject.id}` : "");
  const [title, setTitle] = useState(existing?.title ?? "");
  const [instructions, setInstructions] = useState(existing?.instructions ?? "");
  const [book, setBook] = useState(existing?.bookReference ?? "");
  const [links, setLinks] = useState((existing?.links ?? []).join("\n"));
  const [due, setDue] = useState(localInput(existing?.dueAt ?? defaultDue()));
  const [scored, setScored] = useState(existing ? existing.maxScore !== null : true);
  const [max, setMax] = useState(String(existing?.maxScore ?? 20));
  const [allowLate, setAllowLate] = useState(existing?.allowLate ?? false);
  const [message, setMessage] = useState<Message>(null);
  const [create, creating] = useCreateAssignmentMutation();
  const [update, updating] = useUpdateAssignmentMutation();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body: AssignmentInput = {
      title: title.trim(),
      instructions: instructions.trim(),
      bookReference: book.trim() || null,
      links: links
        .split(/\s+/)
        .map((l) => l.trim())
        .filter(Boolean),
      dueAt: new Date(due).toISOString(),
      maxScore: scored ? Number(max) : null,
      allowLate,
    };
    try {
      if (existing) {
        await update({ id: existing.id, body }).unwrap();
        onDone(existing.id);
      } else {
        const [sectionId, subjectId] = cell.split("|");
        const made = await create({ ...body, sectionId, subjectId }).unwrap();
        onDone(made.assignment.id);
      }
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <h2 className="text-lg font-semibold">{existing ? "Change the homework" : "New homework"}</h2>
      {!existing && (
        <label className="block text-xs font-medium text-muted">
          {uni ? "Group and course" : "Class and subject"}
          <select value={cell} onChange={(e) => setCell(e.target.value)} className={inputClass} required>
            {classes.map((c) => (
              <option key={`${c.section.id}|${c.subject.id}`} value={`${c.section.id}|${c.subject.id}`}>
                {c.section.label} · {c.subject.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block text-xs font-medium text-muted">
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} maxLength={150} className={inputClass} />
      </label>
      <label className="block text-xs font-medium text-muted">
        Instructions
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} required rows={5} maxLength={5000} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm text-ink" />
      </label>
      <label className="block text-xs font-medium text-muted">
        Textbook pages (optional)
        <input value={book} onChange={(e) => setBook(e.target.value)} maxLength={200} placeholder="New Maths Form 1, page 42, exercises 1 to 6" className={inputClass} />
      </label>
      <label className="block text-xs font-medium text-muted">
        Links to files (optional, one per line, up to 5)
        <textarea value={links} onChange={(e) => setLinks(e.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm text-ink" />
      </label>
      <div className="flex flex-wrap gap-4">
        <label className="block text-xs font-medium text-muted">
          Due
          <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} required className={inputClass} />
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={scored} onChange={(e) => setScored(e.target.checked)} /> Scored
        </label>
        {scored && (
          <label className="block w-24 text-xs font-medium text-muted">
            Out of
            <input type="number" min={1} max={1000} value={max} onChange={(e) => setMax(e.target.value)} required className={inputClass} />
          </label>
        )}
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={allowLate} onChange={(e) => setAllowLate(e.target.checked)} /> Accept late work
        </label>
      </div>
      <button type="submit" className={smallPrimaryButton} disabled={creating.isLoading || updating.isLoading}>
        {existing ? "Save" : "Save as draft"}
      </button>
      <Notice message={message} />
    </form>
  );
}

function Detail({ id, onRemoved }: { id: string; onRemoved: () => void }) {
  const q = useGetAssignmentQuery(id);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [act, acting] = useAssignmentActionMutation();
  const [remove, removing] = useRemoveAssignmentMutation();

  if (q.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (q.error || !q.data) {
    return (
      <p role="alert" className="text-sm text-err">
        {apiErrorMessage(q.error)}
      </p>
    );
  }
  const { assignment: a, summary } = q.data;
  if (editing) return <AssignmentForm classes={[]} existing={a} onDone={() => setEditing(false)} />;

  async function run(action: "publish" | "close") {
    try {
      await act({ id, action }).unwrap();
      setMessage({ kind: "ok", text: action === "publish" ? "Published: the class and their parents can see it." : "Closed: no more answers." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }
  async function drop() {
    if (!window.confirm("Delete this homework?")) return;
    try {
      await remove(id).unwrap();
      onRemoved();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{a.title}</h2>
          <p className="text-xs text-muted">
            {a.section.label} · {a.subject.name} · due {dueLabel(a.dueAt)}
            {a.maxScore !== null ? ` · out of ${a.maxScore}` : " · not scored"}
            {a.allowLate ? " · late work accepted" : ""} · set by {a.setBy}
          </p>
        </div>
        <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge>
      </div>
      <p className="mt-3 text-sm whitespace-pre-line">{a.instructions}</p>
      {a.bookReference && <p className="mt-1 text-sm text-muted">Textbook: {a.bookReference}</p>}
      {a.links.map((l) => (
        <a key={l} href={l} target="_blank" rel="noopener noreferrer" className="mt-1 block text-sm text-brand underline break-all">
          {l}
        </a>
      ))}
      <div className="mt-4 flex flex-wrap gap-2">
        {a.status !== "closed" && (
          <button type="button" className={smallButton} onClick={() => setEditing(true)}>
            Change
          </button>
        )}
        {a.status === "draft" && (
          <button type="button" className={smallButton} onClick={() => run("publish")} disabled={acting.isLoading}>
            Publish
          </button>
        )}
        {a.status === "published" && (
          <button type="button" className={smallButton} onClick={() => run("close")} disabled={acting.isLoading}>
            Close
          </button>
        )}
        {summary.submitted === 0 && (
          <button type="button" className={dangerButton} onClick={drop} disabled={removing.isLoading}>
            Delete
          </button>
        )}
      </div>
      <Notice message={message} />
      {a.status !== "draft" && <Roster detail={q.data} />}
    </div>
  );
}

function Roster({ detail }: { detail: AssignmentDetail }) {
  const { assignment: a, summary, students } = detail;
  return (
    <div className="mt-5">
      <p className="text-sm text-muted">
        {summary.submitted} of {summary.students} handed in ({summary.late} late) · {summary.graded} graded
        {summary.average !== null ? ` · class average ${summary.average} / ${a.maxScore}` : ""}
      </p>
      <ul className="mt-3 divide-y divide-line">
        {students.map((l) => (
          <GradeRow key={l.student.id} assignmentId={a.id} maxScore={a.maxScore} line={l} />
        ))}
      </ul>
    </div>
  );
}

function GradeRow({ assignmentId, maxScore, line }: { assignmentId: string; maxScore: number | null; line: AssignmentDetail["students"][number] }) {
  const s = line.submission;
  const [score, setScore] = useState(s?.score !== null && s?.score !== undefined ? String(s.score) : "");
  const [feedback, setFeedback] = useState(s?.feedback ?? "");
  const [error, setError] = useState<string | null>(null);
  const [grade, { isLoading }] = useGradeWorkMutation();

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await grade({ id: assignmentId, studentId: line.student.id, score: maxScore !== null ? Number(score) : null, feedback: feedback.trim() || null }).unwrap();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {line.student.fullName} <span className="text-xs text-muted">{line.student.matricule}</span>
        </span>
        <Badge tone={STATE[line.state].tone}>{STATE[line.state].label}</Badge>
      </div>
      {s && !s.onPaper && (s.text || s.link) && (
        <div className="mt-2 rounded-lg bg-ground p-2 text-sm">
          {s.text && <p className="whitespace-pre-line">{s.text}</p>}
          {s.link && (
            <a href={s.link} target="_blank" rel="noopener noreferrer" className="text-brand underline break-all">
              {s.link}
            </a>
          )}
          {s.submittedAt && <p className="mt-1 text-xs text-muted">Handed in {dueLabel(s.submittedAt)}{s.late ? " (late)" : ""}</p>}
        </div>
      )}
      {s?.onPaper && <p className="mt-1 text-xs text-muted">Handed in on paper.</p>}
      <form onSubmit={save} className="mt-2 flex flex-wrap items-end gap-2">
        {maxScore !== null && (
          <label className="block w-24 text-xs font-medium text-muted">
            Score / {maxScore}
            <input type="number" step={0.25} min={0} max={maxScore} value={score} onChange={(e) => setScore(e.target.value)} required className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-sm" />
          </label>
        )}
        <label className="block flex-1 text-xs font-medium text-muted">
          Comment
          <input value={feedback} onChange={(e) => setFeedback(e.target.value)} maxLength={2000} required={maxScore === null} className="mt-1 h-9 w-full rounded-lg border border-line bg-white px-2 text-sm" />
        </label>
        <button type="submit" className={smallButton} disabled={isLoading}>
          {s?.gradedAt ? "Update" : s?.submittedAt ? "Grade" : "Grade (on paper)"}
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-1 text-xs text-err">
          {error}
        </p>
      )}
    </li>
  );
}

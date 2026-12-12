"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useAnswerWorkMutation, type StudentWork, type WorkState } from "@/lib/api/homeworkApi";
import { Badge, Notice, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

export const STATE: Record<WorkState, { label: string; tone: "brand" | "ok" | "muted" }> = {
  todo: { label: "To do", tone: "brand" },
  submitted: { label: "Handed in", tone: "ok" },
  late: { label: "Handed in late", tone: "muted" },
  graded: { label: "Graded", tone: "ok" },
  missed: { label: "Missed", tone: "muted" },
};

export function dueLabel(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const isPast = (iso: string) => new Date(iso).getTime() < new Date().getTime();

/**
 * The work of one student, as cards: for the student (who can hand in from
 * here) or for a parent (read only).
 */
export function WorkCards({ work, canAnswer }: { work: StudentWork[]; canAnswer: boolean }) {
  if (work.length === 0) return <p className="mt-2 text-sm text-muted">No homework set for this class yet.</p>;
  return (
    <ul className="mt-3 space-y-3">
      {work.map((w) => (
        <WorkCard key={w.id} work={w} canAnswer={canAnswer} />
      ))}
    </ul>
  );
}

function WorkCard({ work: w, canAnswer }: { work: StudentWork; canAnswer: boolean }) {
  const [open, setOpen] = useState(false);
  const s = w.submission;
  const answerable = canAnswer && w.status === "published" && !s?.gradedAt && (w.state === "todo" || w.state === "submitted" || w.state === "late" || (w.state === "missed" && w.allowLate));
  return (
    <li className="rounded-lg border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">
            {w.subject.name} · {w.title}
          </p>
          <p className="text-xs text-muted">
            Due {dueLabel(w.dueAt)} · set by {w.setBy}
            {w.maxScore !== null ? ` · out of ${w.maxScore}` : ""}
            {w.status === "closed" ? " · closed" : ""}
          </p>
        </div>
        <Badge tone={STATE[w.state].tone}>{STATE[w.state].label}</Badge>
      </div>
      <p className="mt-2 text-sm whitespace-pre-line">{w.instructions}</p>
      {w.bookReference && <p className="mt-1 text-sm text-muted">Textbook: {w.bookReference}</p>}
      {w.links.length > 0 && (
        <ul className="mt-1 text-sm">
          {w.links.map((l) => (
            <li key={l}>
              <a href={l} target="_blank" rel="noopener noreferrer" className="text-brand underline break-all">
                {l}
              </a>
            </li>
          ))}
        </ul>
      )}
      {s && (s.submittedAt || s.gradedAt) && (
        <div className="mt-3 rounded-lg bg-ground p-3 text-sm">
          {s.onPaper ? (
            <p className="text-muted">Handed in on paper.</p>
          ) : (
            <>
              {s.text && <p className="whitespace-pre-line">{s.text}</p>}
              {s.link && (
                <a href={s.link} target="_blank" rel="noopener noreferrer" className="text-brand underline break-all">
                  {s.link}
                </a>
              )}
              {s.submittedAt && <p className="mt-1 text-xs text-muted">Handed in {dueLabel(s.submittedAt)}{s.late ? " (late)" : ""}</p>}
            </>
          )}
          {s.gradedAt && (
            <p className="mt-2 font-semibold">
              {s.score !== null ? `Score: ${s.score}${w.maxScore !== null ? ` / ${w.maxScore}` : ""}` : "Checked"}
              {s.feedback ? <span className="font-normal"> · {s.feedback}</span> : null}
              {s.gradedBy ? <span className="font-normal text-muted"> · {s.gradedBy}</span> : null}
            </p>
          )}
        </div>
      )}
      {answerable &&
        (open ? (
          <AnswerForm work={w} onDone={() => setOpen(false)} />
        ) : (
          <button type="button" className={`${smallPrimaryButton} mt-3`} onClick={() => setOpen(true)}>
            {s?.submittedAt ? "Change my answer" : "Hand in"}
          </button>
        ))}
    </li>
  );
}

function AnswerForm({ work, onDone }: { work: StudentWork; onDone: () => void }) {
  const [text, setText] = useState(work.submission?.text ?? "");
  const [link, setLink] = useState(work.submission?.link ?? "");
  const [message, setMessage] = useState<Message>(null);
  const [answer, { isLoading }] = useAnswerWorkMutation();
  const late = isPast(work.dueAt);

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await answer({ id: work.id, text: text.trim() || null, link: link.trim() || null }).unwrap();
      setMessage({ kind: "ok", text: "Handed in." });
      onDone();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-2">
      <label className="block text-xs font-medium text-muted">
        My answer
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={5000} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm text-ink" />
      </label>
      <label className="block text-xs font-medium text-muted">
        Link to my file (optional, https://…)
        <input value={link} onChange={(e) => setLink(e.target.value)} maxLength={500} className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink" />
      </label>
      {late && <p className="text-xs text-warn">The deadline has passed: your answer will be marked late.</p>}
      <div className="flex gap-2">
        <button type="submit" className={smallPrimaryButton} disabled={isLoading}>
          {isLoading ? "Sending…" : "Hand in"}
        </button>
        <button type="button" className="text-sm text-muted underline" onClick={onDone}>
          Cancel
        </button>
      </div>
      <Notice message={message} />
    </form>
  );
}

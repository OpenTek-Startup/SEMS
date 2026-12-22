"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type KeyboardEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useGetMarkSheetQuery,
  useMoveAssessmentMutation,
  useSaveMarksMutation,
  type MarkSheet,
  type SheetLine,
} from "@/lib/api/assessmentApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useTier } from "@/lib/tiers";
import FigureStrip from "@/components/ui/FigureStrip";
import { Badge, Notice, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const shown = (l: SheetLine) => (l.absent ? "ABS" : l.score === null ? "" : String(l.score));

/** /assessment/[id] — the mark sheet of one assessment: one line per student, ABS for absent. */
export default function MarkSheetPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const sheet = useGetMarkSheetQuery(id, { skip: !id });

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <Link href="/assessment" className="text-sm text-brand hover:underline">
          ← All assessments
        </Link>
        {sheet.isLoading && <p className="mt-4 text-sm text-muted">Loading the mark sheet…</p>}
        {sheet.error && (
          <p role="alert" className="mt-4 rounded-lg bg-err-bg p-4 text-sm text-err">
            {apiErrorMessage(sheet.error)}
          </p>
        )}
        {/* Re-mount when the server's sheet changes, so the typed values start from it. */}
        {sheet.data && <SheetEditor key={sheet.fulfilledTimeStamp} sheet={sheet.data} />}
      </main>
    </div>
  );
}

function SheetEditor({ sheet }: { sheet: MarkSheet }) {
  const a = sheet.assessment;
  const canEnter = useCan(PERMISSIONS.marksEnter);
  const canOverride = useCan(PERMISSIONS.marksOverride);
  const uni = useTier().tier === "university";
  const editable = (sheet.editing === "open" && canEnter) || (sheet.editing === "override" && canOverride);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(sheet.students.map((l) => [l.studentId, shown(l)])),
  );
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<Message>(null);
  const [saveMarks, saving] = useSaveMarksMutation();
  const [move, moving] = useMoveAssessmentMutation();

  const changed = sheet.students.filter((l) => (values[l.studentId] ?? "").trim().toUpperCase() !== shown(l).toUpperCase());

  async function save(): Promise<boolean> {
    setMessage(null);
    setErrors({});
    if (changed.length === 0) return true;
    try {
      await saveMarks({
        id: a.id,
        marks: changed.map((l) => ({ studentId: l.studentId, value: (values[l.studentId] ?? "").trim() || null })),
        reason: sheet.editing === "override" ? reason.trim() : undefined,
      }).unwrap();
      setMessage({ kind: "ok", text: `${changed.length} mark${changed.length === 1 ? "" : "s"} saved.` });
      return true;
    } catch (err) {
      const list = (err as { data?: { error?: { errors?: { studentId: string; message: string }[] } } }).data?.error?.errors;
      if (list) setErrors(Object.fromEntries(list.map((e) => [e.studentId, e.message])));
      setMessage({ kind: "error", text: apiErrorMessage(err) });
      return false;
    }
  }

  async function submit() {
    if (!(await save())) return;
    setMessage(null);
    try {
      await move({ id: a.id, action: "submit" }).unwrap();
      setMessage({ kind: "ok", text: "Marks submitted. The exam officer will validate them." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  /** Enter moves to the next student, as on paper. */
  function next(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    document.getElementById(`mark-${index + 1}`)?.focus();
  }

  const s = sheet.summary;
  const half = a.maxScore / 2;
  const missingNow = sheet.students.filter((l) => l.inSection && (values[l.studentId] ?? "").trim() === "").length;
  const figures: { label: string; value: string }[] = [
    { label: "Marks entered", value: `${s.marked + s.absent} / ${s.students}` },
    { label: uni ? "Group average" : "Class average", value: s.average !== null ? String(s.average) : "—" },
    { label: "Highest", value: s.highest !== null ? String(s.highest) : "—" },
    { label: "Lowest", value: s.lowest !== null ? String(s.lowest) : "—" },
    { label: `At or above ${half}`, value: s.marked > 0 ? `${Math.round((s.passed / s.marked) * 100)}%` : "—" },
  ];

  /** The flag beside a line, from what is typed now. */
  function flag(l: SheetLine): { text: string; tone: string } | null {
    const v = (values[l.studentId] ?? "").trim().toUpperCase();
    if (v === "ABS") return { text: "Absent", tone: "text-muted" };
    if (v === "") return l.inSection ? { text: "Missing", tone: "text-warn" } : null;
    const n = Number(v.replace(",", "."));
    if (Number.isFinite(n) && n < half) return { text: `Below ${half}`, tone: "text-err" };
    return null;
  }

  return (
    <>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted">Mark entry</p>
          <h1 className="mt-1 text-[24px] leading-tight font-semibold">
            {a.section.label} · {a.subject.name} · {a.name}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            <span>
              Out of {a.maxScore} · {a.term.name}
              {a.weight > 1 ? ` · weight ${a.weight}` : ""}
            </span>
            <Badge tone={a.status === "open" ? "warn" : a.status === "submitted" ? "brand" : "ok"}>{a.status.charAt(0).toUpperCase() + a.status.slice(1)}</Badge>
            {editable && missingNow > 0 && (
              <span className="rounded bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn">
                {missingNow} mark{missingNow === 1 ? "" : "s"} missing
              </span>
            )}
          </p>
        </div>
        {editable && sheet.editing === "open" && sheet.students.length > 0 && (
          <button
            type="button"
            className={smallPrimaryButton}
            disabled={saving.isLoading || moving.isLoading || missingNow > 0}
            title={missingNow > 0 ? "Every student needs a mark or ABS before submitting" : undefined}
            onClick={() => void submit()}
          >
            Submit for validation
          </button>
        )}
      </div>

      <FigureStrip items={figures} mono className="mt-5" />

      {sheet.editing === "closed" && (
        <p className="mt-4 rounded-lg bg-ground p-3 text-sm text-muted">
          Submitted for validation. To change a mark, ask for the sheet to be sent back.
        </p>
      )}
      {sheet.editing === "override" && (
        <p className="mt-4 rounded-lg bg-warn-bg p-3 text-sm text-warn">
          These marks are locked.{" "}
          {canOverride ? "A change needs a reason and is kept in the audit log." : "Only the exam officer can change them."}
        </p>
      )}
      <Notice message={message} />

      {Object.keys(errors).length > 0 && (
        <div role="alert" className="mt-4 rounded-lg border border-err/30 bg-err-bg px-4 py-3 text-sm text-err">
          <p className="font-semibold">
            {Object.keys(errors).length} mark{Object.keys(errors).length === 1 ? "" : "s"} could not be saved. Nothing was changed.
          </p>
          <ul className="mt-1 space-y-0.5">
            {sheet.students
              .map((l, i) => ({ l, i }))
              .filter(({ l }) => errors[l.studentId])
              .map(({ l, i }) => (
                <li key={l.studentId}>
                  <button type="button" className="underline-offset-2 hover:underline" onClick={() => document.getElementById(`mark-${i}`)?.focus()}>
                    Line {i + 1}, {l.fullName}: {errors[l.studentId]}
                  </button>
                </li>
              ))}
          </ul>
        </div>
      )}

      <div className="mt-4 overflow-x-auto rounded-xl border border-line bg-white">
        {sheet.students.length === 0 ? (
          <p className="p-5 text-sm text-muted">No student in {a.section.label} yet. Add them on the Classes page.</p>
        ) : (
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead>
              <tr className="border-b border-line bg-ground text-xs text-muted">
                <th scope="col" className="w-12 px-4 py-2.5 text-right font-semibold">
                  No.
                </th>
                <th scope="col" className="px-3 py-2.5 font-semibold">
                  Name
                </th>
                <th scope="col" className="px-3 py-2.5 font-semibold">
                  Matricule
                </th>
                <th scope="col" className="w-32 px-3 py-2.5 text-right font-semibold">
                  Mark /{a.maxScore}
                </th>
                <th scope="col" className="w-44 px-4 py-2.5 font-semibold">
                  Note
                </th>
              </tr>
            </thead>
            <tbody>
              {sheet.students.map((l, i) => {
                const f = flag(l);
                const err = errors[l.studentId];
                return (
                  <tr
                    key={l.studentId}
                    className={`border-b border-line last:border-0 ${err ? "bg-err-bg/60" : ""} ${l.inSection ? "" : "text-muted"}`}
                  >
                    <td className="px-4 py-1.5 text-right font-mono text-xs text-muted">{i + 1}</td>
                    <th scope="row" className="px-3 py-1.5 font-normal">
                      {l.fullName}
                      {!l.inSection && <span className="ml-2 text-xs text-muted">left the {uni ? "group" : "section"}</span>}
                    </th>
                    <td className="px-3 py-1.5 font-mono text-[13px] text-muted">{l.matricule}</td>
                    <td className="px-3 py-1.5 text-right">
                      {editable ? (
                        <input
                          id={`mark-${i}`}
                          aria-label={`Mark of ${l.fullName}`}
                          aria-invalid={err ? true : undefined}
                          value={values[l.studentId] ?? ""}
                          onChange={(e) => setValues({ ...values, [l.studentId]: e.target.value })}
                          onKeyDown={(e) => next(e, i)}
                          inputMode="decimal"
                          placeholder="—"
                          className={`h-8 w-20 rounded-md border px-2 text-right font-mono outline-none focus:ring-2 focus:ring-brand/20 ${
                            err
                              ? "border-err bg-white"
                              : f?.text === "Missing"
                                ? "border-warn bg-warn-bg focus:border-brand"
                                : "border-line bg-white focus:border-brand"
                          }`}
                        />
                      ) : (
                        <span className="font-mono">{shown(l) || "—"}</span>
                      )}
                    </td>
                    <td className="px-4 py-1.5 text-xs">
                      {err ? <span className="font-medium text-err">{err}</span> : f && <span className={`font-medium ${f.tone}`}>{f.text}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {editable && sheet.students.length > 0 && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          {sheet.editing === "override" && (
            <label className="block min-w-72 flex-1 text-xs font-medium text-muted">
              Reason for the change (kept in the audit log)
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Script re-marked after appeal"
                className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand"
              />
            </label>
          )}
          <button type="button" className={smallButton} disabled={saving.isLoading || changed.length === 0} onClick={() => void save()}>
            {saving.isLoading ? "Saving…" : changed.length ? `Save ${changed.length} change${changed.length === 1 ? "" : "s"}` : "Saved"}
          </button>
          <p className="w-full text-xs text-muted">12.5 or 12,5 · ABS for absent · empty if not marked yet · Enter: next student</p>
        </div>
      )}
    </>
  );
}

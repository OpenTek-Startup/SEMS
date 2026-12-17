"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useCreateSubjectMutation,
  useDeleteSubjectMutation,
  useGetSubjectsQuery,
  useUpdateSubjectMutation,
  type Subject,
} from "@/lib/api/academicApi";
import { useGetPrerequisitesQuery, useSetPrerequisitesMutation } from "@/lib/api/transcriptsApi";
import { useTier } from "@/lib/tiers";
import { dangerButton, Field, Notice, smallButton, smallPrimaryButton, type Message } from "./academicUi";

type Run = (action: () => Promise<unknown>, ok: string) => Promise<boolean>;

/** The subjects taught in the school (code + name): "courses" at a university. */
export default function SubjectsPanel({ canManage }: { canManage: boolean }) {
  const { tier, words } = useTier();
  const uni = tier === "university";
  const one = words.subject.toLowerCase();
  const subjects = useGetSubjectsQuery();
  const prerequisites = useGetPrerequisitesQuery();
  const [createSubject, creating] = useCreateSubjectMutation();
  const [message, setMessage] = useState<Message>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");

  const run: Run = async (action, ok) => {
    setMessage(null);
    try {
      await action();
      setMessage({ kind: "ok", text: ok });
      return true;
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
      return false;
    }
  };

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const done = await run(
      () => createSubject({ code: code.trim(), name: name.trim() }).unwrap(),
      `${name.trim()} added.`,
    );
    if (done) {
      setCode("");
      setName("");
    }
  }

  return (
    <section>
      <p className="text-sm text-muted">
        {uni
          ? "Courses are shared by the whole university. Choose which programmes take them, and their credits, in the Programmes & groups tab. A course can require others to be passed in an earlier year (for example Data Structures II after Data Structures I): the Results page then lists the students who have not."
          : "Subjects are shared by the whole school. Choose which classes study them, and their coefficients, in the Classes tab. A subject can require others to be passed in an earlier year (for example Mathematics II after Mathematics I): the Results page then lists the students who have not."}
      </p>

      {canManage && (
        <form onSubmit={add} className="my-3 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-ground p-4">
          <Field label="Code" value={code} placeholder={uni ? "CSC201" : "MATH"} onChange={setCode} width="w-28" />
          <Field label="Name" value={name} placeholder={uni ? "Data Structures" : "Mathematics"} onChange={setName} width="w-64" />
          <button type="submit" disabled={creating.isLoading} className={smallPrimaryButton}>
            {creating.isLoading ? "Saving…" : `Add ${one}`}
          </button>
        </form>
      )}

      <Notice message={message} />

      <div className="mt-6 overflow-x-auto rounded-xl border border-line bg-white">
        {subjects.isLoading && <p className="p-5 text-sm text-muted">Loading {words.subjects.toLowerCase()}…</p>}
        {subjects.error && (
          <p role="alert" className="p-5 text-sm text-err">
            {apiErrorMessage(subjects.error)}
          </p>
        )}
        {subjects.data && subjects.data.length === 0 && <p className="p-5 text-sm text-muted">No {one} yet.</p>}
        {subjects.data && subjects.data.length > 0 && (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-ground text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-3 font-semibold">Code</th>
                <th className="px-4 py-3 font-semibold">Name</th>
                <th className="px-4 py-3 font-semibold">{words.groups}</th>
                <th className="px-4 py-3 font-semibold">Requires</th>
                <th className="px-4 py-3 font-semibold">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {subjects.data.map((s) => (
                <SubjectRow
                  key={s.id}
                  subject={s}
                  all={subjects.data!}
                  requires={prerequisites.data?.find((p) => p.subject.id === s.id)?.requires.map((r) => r.id) ?? []}
                  canManage={canManage}
                  run={run}
                  one={one}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

function SubjectRow({ subject, all, requires, canManage, run, one }: { subject: Subject; all: Subject[]; requires: string[]; canManage: boolean; run: Run; one: string }) {
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<string[]>(requires);
  const [setPrerequisites] = useSetPrerequisitesMutation();
  const [code, setCode] = useState(subject.code);
  const [name, setName] = useState(subject.name);
  const [updateSubject] = useUpdateSubjectMutation();
  const [deleteSubject] = useDeleteSubjectMutation();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const done = await run(
      () => updateSubject({ id: subject.id, code: code.trim(), name: name.trim() }).unwrap(),
      `${name.trim()} saved.`,
    );
    if (done) setEditing(false);
  }

  if (editing) {
    return (
      <tr className="border-t border-line first:border-t-0">
        <td colSpan={5} className="px-4 py-3">
          <form onSubmit={save} className="flex flex-wrap items-end gap-3">
            <Field label="Code" value={code} onChange={setCode} width="w-28" />
            <Field label="Name" value={name} onChange={setName} width="w-64" />
            <button type="submit" className={smallPrimaryButton}>
              Save
            </button>
            <button type="button" className={smallButton} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </form>
        </td>
      </tr>
    );
  }

  if (choosing) {
    const others = all.filter((x) => x.id !== subject.id);
    return (
      <tr className="border-t border-line first:border-t-0">
        <td colSpan={5} className="px-4 py-3">
          <p className="text-sm font-semibold">{subject.name} requires, passed in an earlier year:</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {others.map((o) => (
              <label key={o.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={picked.includes(o.id)}
                  onChange={(e) => setPicked(e.target.checked ? [...picked, o.id] : picked.filter((x) => x !== o.id))}
                />
                {o.name}
              </label>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className={smallPrimaryButton}
              onClick={async () => {
                const done = await run(() => setPrerequisites({ subjectId: subject.id, requires: picked }).unwrap(), `${subject.name}: prerequisites saved.`);
                if (done) setChoosing(false);
              }}
            >
              Save
            </button>
            <button type="button" className={smallButton} onClick={() => setChoosing(false)}>
              Cancel
            </button>
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-t border-line first:border-t-0">
      <td className="px-4 py-3 font-mono text-xs">{subject.code}</td>
      <td className="px-4 py-3 font-semibold">{subject.name}</td>
      <td className="px-4 py-3 text-muted">{subject.classCount}</td>
      <td className="px-4 py-3 text-xs text-muted">
        {requires.length === 0 ? "—" : all.filter((x) => requires.includes(x.id)).map((x) => x.name).join(", ")}
      </td>
      <td className="px-4 py-3">
        {canManage && (
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className={smallButton}
              onClick={() => {
                setPicked(requires);
                setChoosing(true);
              }}
            >
              Prerequisites
            </button>
            <button
              type="button"
              className={smallButton}
              onClick={() => {
                setCode(subject.code);
                setName(subject.name);
                setEditing(true);
              }}
            >
              Edit
            </button>
            <button
              type="button"
              className={dangerButton}
              onClick={() => {
                if (window.confirm(`Delete the ${one} ${subject.name}?`)) {
                  void run(() => deleteSubject({ id: subject.id }).unwrap(), `${subject.name} deleted.`);
                }
              }}
            >
              Delete
            </button>
          </div>
        )}
      </td>
    </tr>
  );
}

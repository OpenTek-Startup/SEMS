"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetMatriculeTemplateQuery, useSetMatriculeTemplateMutation } from "@/lib/api/studentsApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { Notice, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

/**
 * How new matricules are made (FR-ID-03): the school's pattern, e.g.
 * NBC/{YYYY}/#### -> NBC/2026/0001. Matricules already given stay.
 */
export default function MatriculeTemplate() {
  const canChange = useCan(PERMISSIONS.settingsManage);
  const settings = useGetMatriculeTemplateQuery();
  const [save, saving] = useSetMatriculeTemplateMutation();
  const [editing, setEditing] = useState(false);
  const [template, setTemplate] = useState("");
  const [message, setMessage] = useState<Message>(null);
  const d = settings.data;
  if (!d) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const r = await save(template).unwrap();
      setEditing(false);
      setMessage({ kind: "ok", text: `Saved. The next student added gets ${r.next}.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <section aria-labelledby="matricule-title" className="mt-6 rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="matricule-title" className="font-semibold">
            Matricule numbers
          </h2>
          <p className="mt-1 text-sm text-muted">
            Pattern <span className="font-mono">{d.template}</span> · next new student: <span className="font-mono font-semibold">{d.next}</span>
          </p>
        </div>
        {canChange && !editing && (
          <button
            type="button"
            className={smallButton}
            onClick={() => {
              setTemplate(d.template);
              setMessage(null);
              setEditing(true);
            }}
          >
            Change the pattern
          </button>
        )}
      </div>
      {editing && (
        <form onSubmit={submit} className="mt-3">
          <label className="block text-xs font-medium text-muted">
            Pattern
            <input
              className="mt-1 h-10 w-full max-w-sm rounded-lg border border-line bg-white px-3 font-mono text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              value={template}
              maxLength={40}
              onChange={(e) => setTemplate(e.target.value)}
            />
          </label>
          <p className="mt-1 text-xs text-muted">
            Capital letters, digits, &quot;/&quot; and &quot;-&quot;. {"{YYYY}"} or {"{YY}"} is the year of the academic year; #### is the number (2 to 6 #). Example: NBC/{"{YYYY}"}/#### gives NBC/2026/0001, restarting at 0001 each year. Matricules already given do not change.
          </p>
          <div className="mt-3 flex gap-2">
            <button type="submit" className={smallPrimaryButton} disabled={saving.isLoading}>
              Save
            </button>
            <button type="button" className={smallButton} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <Notice message={message} />
    </section>
  );
}

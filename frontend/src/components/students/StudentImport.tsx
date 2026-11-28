"use client";

import { useState } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useCreateStudentMutation } from "@/lib/api/studentsApi";
import { planImport, TEMPLATE_EXAMPLE, TEMPLATE_HEADER, type ImportPlan } from "@/lib/students/importCsv";
import { primaryButtonClass, secondaryButtonClass } from "@/components/ui/styles";

type Outcome = { line: number; name: string; ok: boolean; text: string };

/** Downloads an empty list with the expected columns and one example line. */
function downloadTemplate() {
  const text = [TEMPLATE_HEADER, TEMPLATE_EXAMPLE].map((r) => r.join(";")).join("\r\n");
  const blob = new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "students template.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Import students from a spreadsheet (mockup 07, "Import from a spreadsheet").
 * The file is read in the browser and checked line by line; then each good
 * line is sent to POST /students, which checks it again, generates the
 * matricule and records it in the audit log. Nothing is sent before the
 * user has seen the preview.
 */
export default function StudentImport({ onDone }: { onDone: () => void }) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [create] = useCreateStudentMutation();
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [outcomes, setOutcomes] = useState<Outcome[] | null>(null);

  async function readFile(file: File | undefined) {
    setOutcomes(null);
    setDone(0);
    if (!file) return;
    setFileName(file.name);
    if (/\.xlsx?$/i.test(file.name)) {
      setPlan({ rows: [], columns: {}, ignored: [], fatal: "This is an Excel file. In Excel, choose File → Save as → CSV, then choose that file." });
      return;
    }
    setPlan(planImport(await file.text()));
  }

  const ready = plan?.rows.filter((r) => r.input) ?? [];
  const rejected = plan?.rows.filter((r) => !r.input) ?? [];

  async function run() {
    if (ready.length === 0) return;
    setRunning(true);
    setDone(0);
    const results: Outcome[] = [];
    for (const row of ready) {
      try {
        const student = await create(row.input!).unwrap();
        results.push({ line: row.line, name: row.name, ok: true, text: student.matricule });
      } catch (err) {
        results.push({ line: row.line, name: row.name, ok: false, text: apiErrorMessage(err) });
      }
      setDone(results.length);
    }
    setOutcomes(results);
    setRunning(false);
  }

  const created = outcomes?.filter((o) => o.ok).length ?? 0;
  const failed = outcomes?.filter((o) => !o.ok) ?? [];

  return (
    <section aria-labelledby="import-title" className="mt-6 rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="import-title" className="text-lg font-semibold">
            Import students from a spreadsheet
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Save the list from Excel or Google Sheets as <strong>CSV</strong>. The first line names the columns: Last name,
            First name and Gender are required; Date of birth, Place of birth, Guardian, Guardian phone, Relationship and
            Matricule are optional. French titles (Nom, Prénom, Sexe…) work too. Matricules are generated when left empty.
          </p>
        </div>
        <button type="button" onClick={onDone} aria-label="Close" className="h-8 w-8 rounded-lg border border-line text-muted hover:bg-ground">
          ×
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className={`${secondaryButtonClass} cursor-pointer`}>
          Choose a CSV file
          <input
            type="file"
            accept=".csv,.txt,text/csv"
            className="sr-only"
            disabled={running}
            onChange={(e) => void readFile(e.target.files?.[0])}
          />
        </label>
        <button type="button" className="text-sm font-semibold text-brand hover:underline" onClick={downloadTemplate}>
          Download a template
        </button>
        {fileName && <span className="text-sm text-muted">{fileName}</span>}
      </div>

      {plan?.fatal && (
        <p role="alert" className="mt-4 rounded-lg bg-err-bg p-3 text-sm text-err">
          {plan.fatal}
        </p>
      )}

      {plan && !plan.fatal && !outcomes && (
        <>
          <div className="mt-4 flex flex-wrap gap-2 text-xs font-semibold">
            <span className="rounded-full bg-ok-bg px-2.5 py-0.5 text-ok">{ready.length} ready</span>
            {rejected.length > 0 && <span className="rounded-full bg-err-bg px-2.5 py-0.5 text-err">{rejected.length} with a problem</span>}
            {plan.ignored.length > 0 && (
              <span className="rounded-full bg-ground px-2.5 py-0.5 text-muted">Columns ignored: {plan.ignored.join(", ")}</span>
            )}
          </div>
          <div className="mt-3 max-h-80 overflow-auto rounded-lg border border-line">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 border-b border-line bg-ground text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 font-semibold">Student</th>
                  <th className="px-3 py-2 font-semibold">Gender</th>
                  <th className="px-3 py-2 font-semibold">Born</th>
                  <th className="px-3 py-2 font-semibold">Guardian</th>
                  <th className="px-3 py-2 font-semibold">Check</th>
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((r) => (
                  <tr key={r.line} className={`border-b border-line last:border-0 ${r.input ? "" : "bg-err-bg/40"}`}>
                    <td className="px-3 py-1.5 font-mono text-xs text-muted">{r.line}</td>
                    <td className="px-3 py-1.5">{r.name}</td>
                    <td className="px-3 py-1.5">{r.input ? (r.input.gender === "female" ? "F" : "M") : "—"}</td>
                    <td className="px-3 py-1.5 font-mono text-xs">{r.input?.dateOfBirth ?? ""}</td>
                    <td className="px-3 py-1.5 text-xs">
                      {[r.input?.guardianName, r.input?.guardianPhone].filter(Boolean).join(" · ")}
                    </td>
                    <td className={`px-3 py-1.5 text-xs ${r.input ? "text-ok" : "text-err"}`}>{r.input ? "Ready" : r.errors.join(" ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" className={primaryButtonClass} disabled={running || ready.length === 0} onClick={() => void run()}>
              {running ? `Importing… ${done} / ${ready.length}` : `Import ${ready.length} student${ready.length === 1 ? "" : "s"}`}
            </button>
            {rejected.length > 0 && (
              <span className="text-sm text-muted">Lines with a problem are skipped. Correct them in the file and import it again.</span>
            )}
          </div>
          {running && (
            <div className="mt-3 h-2 rounded bg-ground" aria-hidden="true">
              <div className="h-2 rounded bg-brand transition-all" style={{ width: `${(done / Math.max(1, ready.length)) * 100}%` }} />
            </div>
          )}
        </>
      )}

      {outcomes && (
        <div className="mt-4">
          <p role="status" className="rounded-lg bg-ok-bg p-3 text-sm text-ok">
            {created} student{created === 1 ? "" : "s"} added
            {failed.length > 0 ? `, ${failed.length} refused by the server` : ""}. Put them in classes on the Classes page.
          </p>
          {failed.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm text-err">
              {failed.map((f) => (
                <li key={f.line}>
                  Line {f.line}, {f.name}: {f.text}
                </li>
              ))}
            </ul>
          )}
          <button type="button" className={`${secondaryButtonClass} mt-4`} onClick={onDone}>
            Close
          </button>
        </div>
      )}
    </section>
  );
}

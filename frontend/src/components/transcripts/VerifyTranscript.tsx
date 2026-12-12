"use client";

import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { API_URL, devTenant } from "@/lib/config";

type Check =
  | { valid: false }
  | { valid: true; number: string; issuedOn: string; student: { fullName: string; matricule: string }; years: string[]; average: number | null; cgpa: number | null; voided: boolean };

const fieldClass = "mt-1 h-11 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";

/**
 * /verify-transcript — a university or an employer checks a printed YESE
 * transcript against the school's records, without signing in (FR-AC-05).
 */
export default function VerifyTranscript() {
  const params = useSearchParams();
  const [number, setNumber] = useState(params.get("number") ?? "");
  const [code, setCode] = useState(params.get("code") ?? "");
  const [result, setResult] = useState<Check | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const school = params.get("school") || devTenant();
      const res = await fetch(`${API_URL}/public/transcripts/check?number=${encodeURIComponent(number.trim())}&code=${encodeURIComponent(code.trim())}`, {
        headers: school ? { "X-Tenant": school } : {},
      });
      const body = (await res.json()) as { success: boolean; data?: Check };
      if (!res.ok || !body.data) throw new Error();
      setResult(body.data);
    } catch {
      setError("The check could not be made. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex flex-1 items-center justify-center bg-ground px-4 py-12">
      <div className="w-full max-w-md rounded-xl border border-line bg-white p-6">
        <h1 className="text-2xl font-semibold">Check a transcript</h1>
        <p className="mt-1 text-sm text-muted">Type the transcript number and the verification code printed on it.</p>
        <form onSubmit={submit} className="mt-5 space-y-4">
          <label className="block text-sm font-medium">
            Transcript number
            <input required value={number} onChange={(e) => setNumber(e.target.value)} placeholder="TR-2026-00004" className={`${fieldClass} font-mono`} />
          </label>
          <label className="block text-sm font-medium">
            Verification code
            <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCDE-FGHIJ" className={`${fieldClass} font-mono uppercase`} />
          </label>
          <button type="submit" disabled={busy} className="h-11 w-full rounded-lg bg-brand text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-60">
            {busy ? "Checking…" : "Check"}
          </button>
        </form>
        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-3 text-sm text-warn">
            {error}
          </p>
        )}
        {result && !result.valid && (
          <p role="alert" className="mt-4 rounded-lg bg-err-bg p-3 text-sm text-err">
            No transcript matches this number and code. It may have been altered or mistyped: check both, then contact the school.
          </p>
        )}
        {result && result.valid && (
          <div className={`mt-4 rounded-lg p-4 text-sm ${result.voided ? "bg-err-bg text-err" : "bg-ok-bg text-ok"}`}>
            <p className="font-semibold">{result.voided ? "This transcript was voided by the school. It is no longer valid." : "This transcript is genuine."}</p>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-ink">
              <dt className="text-muted">Student</dt>
              <dd>{result.student.fullName}</dd>
              <dt className="text-muted">Matricule</dt>
              <dd className="font-mono">{result.student.matricule}</dd>
              <dt className="text-muted">Issued on</dt>
              <dd>{result.issuedOn}</dd>
              <dt className="text-muted">Years</dt>
              <dd>{result.years.join(", ")}</dd>
              <dt className="text-muted">Overall average</dt>
              <dd>{result.average === null ? "—" : result.average.toFixed(2)}</dd>
              {result.cgpa !== null && (
                <>
                  <dt className="text-muted">Cumulative GPA</dt>
                  <dd>{result.cgpa.toFixed(2)}</dd>
                </>
              )}
            </dl>
          </div>
        )}
      </div>
    </main>
  );
}

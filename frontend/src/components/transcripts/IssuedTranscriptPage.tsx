"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetIssuedTranscriptQuery, useVoidTranscriptMutation } from "@/lib/api/transcriptsApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { dangerButton } from "@/components/academic/academicUi";
import TranscriptDocument from "./TranscriptDocument";

/** /transcripts/issued/[id] — an issued transcript, ready to print, with its number and verification code. */
export default function IssuedTranscriptPage() {
  const { id } = useParams<{ id: string }>();
  const canView = useCan(PERMISSIONS.resultsCompute);
  const canIssue = useCan(PERMISSIONS.transcriptIssue);
  const q = useGetIssuedTranscriptQuery(id, { skip: !canView });
  const [voidIt, { isLoading }] = useVoidTranscriptMutation();
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const r = q.data;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await voidIt({ id, reason }).unwrap();
      setOpen(false);
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-8 print:max-w-none print:p-0">
        <div className="flex items-center justify-between gap-3 print:hidden">
          {r && (
            <Link href={`/transcripts/${r.transcript.student.id}`} className="text-sm font-medium text-brand hover:underline">
              ← Transcript of {r.transcript.student.fullName}
            </Link>
          )}
          {r && (
            <button type="button" onClick={() => window.print()} className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark">
              Print
            </button>
          )}
        </div>
        {!canView ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            You do not have permission to see transcripts.
          </p>
        ) : q.isLoading ? (
          <p className="mt-6 text-sm text-muted">Loading…</p>
        ) : q.error || !r ? (
          <p role="alert" className="mt-6 text-sm text-err">
            {apiErrorMessage(q.error)}
          </p>
        ) : (
          <>
            <TranscriptDocument t={r.transcript} number={r.number}>
              {r.voided && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center text-[110px] font-black tracking-widest text-err/15 select-none" style={{ transform: "rotate(-25deg)" }}>
                  VOID
                </div>
              )}
              <div className="mt-6 grid grid-cols-2 gap-8 text-[11px] text-muted">
                <div>
                  <p>
                    Issued on {r.issuedOn} by {r.issuedBy}.
                  </p>
                  <p className="mt-1">
                    Check it at <span className="font-mono">/verify-transcript</span> with the number and the code{" "}
                    <span className="font-mono font-semibold text-ink">{r.verification.code}</span>
                    {r.verification.school ? ` (school ${r.verification.school})` : ""}.
                  </p>
                </div>
                <div className="text-center">
                  <div className="h-12 border-b border-ink/40" />
                  <p className="mt-1">Signature and school stamp</p>
                </div>
              </div>
              {r.voided && (
                <p className="mt-4 rounded-lg bg-err-bg p-3 text-sm text-err">
                  Voided by {r.voided.by}: {r.voided.reason}. This transcript is not valid.
                </p>
              )}
            </TranscriptDocument>
            {canIssue && !r.voided && (
              <div className="mt-4 print:hidden">
                {open ? (
                  <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
                    <label className="block flex-1 text-xs font-medium text-muted">
                      Reason for voiding (at least 10 characters)
                      <input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={10} maxLength={300} className="mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink" />
                    </label>
                    <button type="submit" className={dangerButton} disabled={isLoading}>
                      Void the transcript
                    </button>
                  </form>
                ) : (
                  <button type="button" className={dangerButton} onClick={() => setOpen(true)}>
                    Void this transcript
                  </button>
                )}
                {error && <p className="mt-2 text-sm text-err">{error}</p>}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetIssuedTranscriptsQuery, useGetTranscriptQuery, useIssueTranscriptMutation } from "@/lib/api/transcriptsApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import TranscriptDocument from "./TranscriptDocument";

/**
 * /transcripts/[studentId] — a student's transcript as it stands (published
 * results of every year), the transcripts already issued, and "Issue an
 * official transcript" for the registrar (results.transcript.issue).
 */
export default function TranscriptPage() {
  const { studentId } = useParams<{ studentId: string }>();
  const router = useRouter();
  const canView = useCan(PERMISSIONS.resultsCompute);
  const canIssue = useCan(PERMISSIONS.transcriptIssue);
  const modules = useActiveModules();
  const active = modules.codes.has("results");
  const t = useGetTranscriptQuery(studentId, { skip: !canView || !active });
  const issued = useGetIssuedTranscriptsQuery(studentId, { skip: !canView || !active });
  const [issue, { isLoading }] = useIssueTranscriptMutation();
  const [error, setError] = useState<string | null>(null);

  async function issueIt() {
    setError(null);
    try {
      const r = await issue(studentId).unwrap();
      router.push(`/transcripts/issued/${r.id}`);
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  let blocked: string | null = null;
  if (!canView) blocked = "You do not have permission to see results.";
  else if (!modules.isLoading && !active) blocked = "The Results module is not active for your school.";

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-8">
        <Link href={`/students/${studentId}`} className="text-sm font-medium text-brand hover:underline print:hidden">
          ← Student record
        </Link>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : t.isLoading ? (
          <p className="mt-6 text-sm text-muted">Loading…</p>
        ) : t.error || !t.data ? (
          <p role="alert" className="mt-6 text-sm text-err">
            {apiErrorMessage(t.error)}
          </p>
        ) : (
          <>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
              <p className="text-sm text-muted">Not official until issued: an issued transcript is numbered and carries a verification code.</p>
              {canIssue && t.data.years.length > 0 && (
                <button type="button" onClick={() => void issueIt()} disabled={isLoading} className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-60">
                  {isLoading ? "Issuing…" : "Issue an official transcript"}
                </button>
              )}
            </div>
            {error && (
              <p role="alert" className="mt-3 text-sm text-err">
                {error}
              </p>
            )}
            {(issued.data ?? []).length > 0 && (
              <section className="mt-4 rounded-xl border border-line bg-white p-4 text-sm print:hidden">
                <h2 className="font-semibold">Issued</h2>
                <ul className="mt-2 space-y-1">
                  {issued.data!.map((i) => (
                    <li key={i.id} className={i.voided ? "text-muted line-through" : ""}>
                      <Link href={`/transcripts/issued/${i.id}`} className="font-mono text-brand hover:underline">
                        {i.number}
                      </Link>{" "}
                      · {i.issuedOn} · {i.issuedBy}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <TranscriptDocument t={t.data} />
          </>
        )}
      </main>
    </div>
  );
}

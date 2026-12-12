"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ReportCard } from "@/components/reportcards/ReportCards";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetMyReportCardQuery } from "@/lib/api/portalApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";

/** /my-studies/report-card/[termId] — the student's own published report card, to read or print. */
export default function MyReportCard() {
  const { termId } = useParams<{ termId: string }>();
  const canSee = useCan(PERMISSIONS.studentSelf);
  const card = useGetMyReportCardQuery(termId, { skip: !canSee });
  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-8 print:max-w-none print:p-0">
        <div className="flex items-center justify-between gap-3 print:hidden">
          <Link href="/my-studies" className="text-sm font-medium text-brand hover:underline">
            ← My studies
          </Link>
          {card.data && (
            <button type="button" onClick={() => window.print()} className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark">
              Print
            </button>
          )}
        </div>
        {card.isLoading ? (
          <p className="mt-6 text-sm text-muted">Loading…</p>
        ) : card.error ? (
          <p role="alert" className="mt-6 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {apiErrorMessage(card.error)}
          </p>
        ) : card.data ? (
          <div className="mt-6 print:mt-0">
            <ReportCard card={card.data} />
          </div>
        ) : null}
      </main>
    </div>
  );
}

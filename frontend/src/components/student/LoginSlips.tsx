"use client";

import type { StudentLoginSlip } from "@/lib/api/studentsApi";

/**
 * Student logins just created (FR-ID-02), with their temporary passwords:
 * shown once, to print and cut into slips. Each student changes the password
 * at their first sign-in. The address is the school's own sign-in page.
 */
export default function LoginSlips({ slips, onClose }: { slips: StudentLoginSlip[]; onClose: () => void }) {
  const site = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <div className="m-4 rounded-xl border-2 border-brand bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <p className="text-sm font-semibold">
          {slips.length} student login{slips.length === 1 ? "" : "s"} created. Print them now: the passwords will not be shown again.
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={() => window.print()} className="h-9 rounded-lg bg-brand px-3 text-sm font-semibold text-white hover:bg-brand-dark">
            Print the slips
          </button>
          <button type="button" onClick={onClose} className="h-9 rounded-lg border border-line px-3 text-sm font-medium hover:bg-ground">
            Done
          </button>
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 print:grid-cols-2">
        {slips.map((s) => (
          <div key={s.studentId} className="break-inside-avoid rounded-lg border border-dashed border-ink/40 p-3 text-sm">
            <p className="font-semibold">
              {s.fullName} <span className="font-mono text-xs text-muted">{s.matricule}</span>
            </p>
            {s.section && <p className="text-xs text-muted">{s.section}</p>}
            <p className="mt-2 text-xs text-muted">Sign in at {site}/login with:</p>
            <p className="font-mono text-sm">{s.email}</p>
            <p className="font-mono text-sm font-semibold">{s.temporaryPassword}</p>
            <p className="mt-1 text-[11px] text-muted">You will choose your own password at the first sign-in. Keep it secret.</p>
          </div>
        ))}
      </div>
    </div>
  );
}

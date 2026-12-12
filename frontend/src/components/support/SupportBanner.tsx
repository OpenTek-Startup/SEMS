"use client";

import { useRouter } from "next/navigation";
import { useEndMySupportMutation } from "@/lib/api/supportApi";
import type { AuthUser } from "@/lib/auth/types";
import { DEV_TENANT_SWITCH, setDevTenant } from "@/lib/config";

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/**
 * Shown on every page of a Super Admin support session (FR-PL-03): whose eyes
 * these are, why, until when, and a way out. Everything done here is in the
 * school's audit log under the Super Admin's name.
 */
export default function SupportBanner({ user }: { user: AuthUser }) {
  const router = useRouter();
  const [end, { isLoading }] = useEndMySupportMutation();
  const s = user.support;
  if (!s) return null;

  async function leave() {
    await end();
    // Development and the hosted demo: back to the platform on the sign-in page.
    if (DEV_TENANT_SWITCH) setDevTenant("");
    router.replace("/login");
  }

  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-err/30 bg-err-bg px-4 py-2.5 text-sm text-err sm:px-8 print:hidden">
      <span>
        <strong>YESE support session</strong> by {s.superAdminName}, seeing YESE as {user.firstName} {user.lastName}
        {s.readOnly ? " · read-only" : " · changes allowed"} · ends at {time(s.endsAt)}. Reason: {s.reason}
      </span>
      <button type="button" onClick={() => void leave()} disabled={isLoading} className="ml-auto rounded-lg border border-err px-3 py-1 text-xs font-semibold hover:bg-white">
        {isLoading ? "Ending…" : "End support session"}
      </button>
    </div>
  );
}

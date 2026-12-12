"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useRedeemSupportMutation } from "@/lib/api/supportApi";
import { DEV_TENANT, DEV_TENANT_SWITCH, setDevTenant } from "@/lib/config";

/**
 * /support#school=…&ticket=… — opens a Super Admin support session in a
 * school (FR-PL-03). The ticket comes in the address's fragment, which the
 * browser never sends to any server or log; it is used once, within two
 * minutes, then wiped from the address bar.
 */
export default function SupportStart() {
  const router = useRouter();
  const [redeem] = useRedeemSupportMutation();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.hash.slice(1));
    const ticket = params.get("ticket");
    const school = params.get("school");
    window.history.replaceState(null, "", window.location.pathname);
    if (!ticket) {
      void Promise.resolve().then(() => setError("This support link is incomplete. Start a new support session from the platform."));
      return;
    }
    // Development and the hosted demo: the school travels with the link; in production it is this address.
    if (school && DEV_TENANT_SWITCH) setDevTenant(school === DEV_TENANT ? null : school);
    redeem(ticket)
      .unwrap()
      .then(() => router.replace("/dashboard"))
      .catch((err) => setError(apiErrorMessage(err)));
  }, [redeem, router]);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-6">
      <h1 className="text-xl font-semibold">YESE support</h1>
      {error ? (
        <>
          <p role="alert" className="mt-3 rounded-lg bg-err-bg p-3 text-sm text-err">
            {error}
          </p>
          <Link href="/login" className="mt-4 text-sm font-medium text-brand hover:underline">
            Go to the sign-in page
          </Link>
        </>
      ) : (
        <p className="mt-3 text-sm text-muted">Opening the support session…</p>
      )}
    </main>
  );
}

"use client";

import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { API_URL, devTenant } from "@/lib/config";

type Check =
  | { valid: false }
  | { valid: true; school: string; receiptNumber: string; amount: number; paidOn: string; method: string; student: string; status: "valid" | "voided"; voidedOn: string | null };

const METHOD: Record<string, string> = { cash: "Cash", mobile_money: "Mobile money", bank_transfer: "Bank transfer", card: "Card", other: "Other" };
const francs = (n: number) => `${new Intl.NumberFormat("fr-FR").format(n)} FCFA`;
const fieldClass = "mt-1 h-11 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";

/**
 * /verify-receipt — anyone holding a YESE receipt checks it against the
 * school's records, without signing in (FR-FN-02). The school is the one of
 * this address (its subdomain); in development the one chosen on sign-in.
 */
export default function VerifyReceipt() {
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
      const res = await fetch(`${API_URL}/public/receipts/check?number=${encodeURIComponent(number.trim())}&code=${encodeURIComponent(code.trim())}`, {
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
        <h1 className="text-2xl font-semibold">Check a receipt</h1>
        <p className="mt-1 text-sm text-muted">Type the receipt number and the verification code printed on it.</p>
        <form onSubmit={submit} className="mt-5 space-y-4">
          <label className="block text-sm font-medium">
            Receipt number
            <input required value={number} onChange={(e) => setNumber(e.target.value)} placeholder="RC-2026-00012" className={`${fieldClass} font-mono`} />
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
            No receipt matches this number and code. The receipt may have been altered or mistyped: check both, then ask the school&apos;s bursary.
          </p>
        )}
        {result && result.valid && (
          <div className={`mt-4 rounded-lg p-4 text-sm ${result.status === "voided" ? "bg-err-bg text-err" : "bg-ok-bg text-ok"}`}>
            <p className="font-semibold">{result.status === "voided" ? `This payment was voided on ${result.voidedOn}. The receipt is no longer valid.` : "This receipt is genuine."}</p>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-ink">
              <dt className="text-muted">School</dt>
              <dd>{result.school}</dd>
              <dt className="text-muted">Receipt</dt>
              <dd className="font-mono">{result.receiptNumber}</dd>
              <dt className="text-muted">Amount</dt>
              <dd className="font-semibold">{francs(result.amount)}</dd>
              <dt className="text-muted">Paid on</dt>
              <dd>{result.paidOn}</dd>
              <dt className="text-muted">Method</dt>
              <dd>{METHOD[result.method] ?? result.method}</dd>
              <dt className="text-muted">Student</dt>
              <dd>{result.student}</dd>
            </dl>
            <p className="mt-3 text-xs text-ink/70">Compare these with the paper. Any difference means the paper was changed.</p>
          </div>
        )}
      </div>
    </main>
  );
}

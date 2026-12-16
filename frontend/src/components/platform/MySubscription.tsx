"use client";

import { useState } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { day, money, packageName, saveDownload, useExportMySchoolDataMutation, useGetMySubscriptionQuery } from "@/lib/api/billingApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { Badge } from "@/components/academic/academicUi";

/**
 * The school's subscription to YESE (FR-PL-02): its plan, how it is billed
 * and the invoices YESE has issued, for whoever manages the school's
 * settings. Payments are recorded by YESE when they arrive.
 */
export default function MySubscription() {
  const allowed = useCan(PERMISSIONS.settingsManage);
  const sub = useGetMySubscriptionQuery(undefined, { skip: !allowed });

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-4xl flex-1 space-y-6 px-6 py-8">
        <div>
          <p className="text-sm text-muted">Administration</p>
          <h1 className="mt-1 text-[28px] leading-tight font-semibold">Subscription</h1>
          <p className="mt-1 text-sm text-muted">Your YESE plan and the invoices for it. To pay or change your plan, contact YESE support with the invoice number.</p>
        </div>

        {!allowed ? (
          <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
            Only people who manage the school&apos;s settings can see the subscription.
          </p>
        ) : !sub.data ? (
          <p className="text-sm text-muted">{sub.isError ? "The subscription could not be loaded." : "Loading…"}</p>
        ) : (
          <>
            {sub.data.overdue.count > 0 && (
              <p role="alert" className="rounded-lg bg-err-bg p-4 text-sm text-err">
                {sub.data.overdue.count} invoice{sub.data.overdue.count === 1 ? " is" : "s are"} overdue ({money(sub.data.overdue.amount, sub.data.currency)}). Please settle{" "}
                {sub.data.overdue.count === 1 ? "it" : "them"} to keep your school&apos;s access
                {sub.data.suspendsOn ? `: unpaid, YESE is suspended for everyone at your school from ${day(sub.data.suspendsOn)}.` : "."}
              </p>
            )}
            <section className="grid gap-3 sm:grid-cols-3">
              <Fact label="Plan" value={sub.data.planName} />
              <Fact
                label="Billed"
                value={sub.data.periodAmount === null ? sub.data.cycleName : `${money(sub.data.periodAmount, sub.data.currency)} ${sub.data.cycle === "monthly" ? "a month" : sub.data.cycle === "quarterly" ? "a quarter" : "a year"}`}
              />
              <Fact label="Next invoice" value={sub.data.billedUntil ? day(sub.data.billedUntil) : "Not scheduled yet"} />
            </section>

            <SchoolData slug={sub.data.school.slug} />

            <section className="rounded-xl border border-line bg-white p-5">
              <h2 className="font-semibold">Invoices</h2>
              {sub.data.invoices.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No invoice yet.</p>
              ) : (
                <ul className="mt-3 divide-y divide-line text-sm">
                  {sub.data.invoices.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                      <div>
                        <p className="font-mono font-medium">{i.number}</p>
                        <p className="text-xs text-muted">
                          {i.planName}: {day(i.periodStart)} to {day(i.periodLast)} · due {day(i.dueOn)}
                          {i.status === "open" && i.overdue && i.suspendsOn && ` · access suspended from ${day(i.suspendsOn)} if unpaid`}
                        </p>
                        {i.status === "paid" && (
                          <p className="text-xs text-muted">
                            Paid {i.paidOn ? day(i.paidOn) : ""} · {i.paymentReference}
                          </p>
                        )}
                        {i.status === "void" && <p className="text-xs text-muted">Cancelled: {i.voidReason}</p>}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono">{money(i.amount, i.currency)}</span>
                        {i.status === "paid" ? (
                          <Badge tone="ok">Paid</Badge>
                        ) : i.status === "void" ? (
                          <Badge tone="muted">Cancelled</Badge>
                        ) : i.overdue ? (
                          <span className="rounded-full bg-err-bg px-2 py-0.5 text-xs font-semibold text-err">Overdue</span>
                        ) : (
                          <Badge>To pay</Badge>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 font-semibold">{value}</p>
    </div>
  );
}

/** Download everything the school holds in YESE as one JSON file (portability, own backup). */
function SchoolData({ slug }: { slug: string }) {
  const [exportData, exporting] = useExportMySchoolDataMutation();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function download() {
    setMessage(null);
    try {
      saveDownload(await exportData().unwrap(), packageName(slug));
      setMessage({ kind: "ok", text: "Downloaded. Keep the file somewhere safe: it holds personal data of your students, parents and staff." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <section className="rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="font-semibold">Your school&apos;s data</h2>
          <p className="mt-1 text-sm text-muted">
            Everything your school holds in YESE (students, classes, marks, fees, staff…) as one JSON file. Passwords and sign-in secrets are never in it;
            health records are included only if you may see them. Document files are listed, not included.
          </p>
        </div>
        <button type="button" onClick={() => void download()} disabled={exporting.isLoading} className="rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-medium hover:bg-ground disabled:opacity-60">
          {exporting.isLoading ? "Preparing…" : "Download all data"}
        </button>
      </div>
      {message && <p className={`mt-2 text-sm ${message.kind === "error" ? "text-err" : "text-ok"}`}>{message.text}</p>}
    </section>
  );
}

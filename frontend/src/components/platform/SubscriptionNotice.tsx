"use client";

import Link from "next/link";
import { day, money, useGetMySubscriptionQuery } from "@/lib/api/billingApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";

/**
 * Shown on every page to whoever manages the school's settings when an
 * invoice from YESE is overdue (FR-PL-02): how much, and from which day the
 * school is suspended if it stays unpaid. Nothing otherwise.
 */
export default function SubscriptionNotice() {
  const allowed = useCan(PERMISSIONS.settingsManage);
  const { data } = useGetMySubscriptionQuery(undefined, { skip: !allowed });
  if (!allowed || !data || data.overdue.count === 0) return null;
  return (
    <div role="status" className="border-b border-err/30 bg-err-bg px-4 py-2.5 text-sm text-err sm:px-8 print:hidden">
      {data.overdue.count === 1 ? "An invoice" : `${data.overdue.count} invoices`} from YESE {data.overdue.count === 1 ? "is" : "are"} overdue (
      {money(data.overdue.amount, data.currency)})
      {data.suspendsOn ? `. Unpaid, YESE is suspended for everyone at your school from ${day(data.suspendsOn)}.` : "."}{" "}
      <Link href="/subscription" className="font-semibold underline">
        See the invoices
      </Link>
    </div>
  );
}

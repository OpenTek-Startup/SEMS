import { baseApi, type ApiSuccess } from "./baseApi";

/** Billing cycles (FR-PL-02): what YESE invoices each school for its plan. */
export type BillingCycle = "monthly" | "quarterly" | "yearly";

export interface Amounts {
  count: number;
  amount: number;
}

export interface BillingSettings {
  school: { id: string; slug: string; name: string };
  status: string;
  plan: string;
  planName: string;
  cycle: BillingCycle;
  cycleName: string;
  /** the school's own monthly price; null: the plan's */
  price: number | null;
  /** what it pays a month; null: custom plan with no price */
  monthly: number | null;
  periodAmount: number | null;
  /** the next period starts (and is invoiced) on this day; null: on the next run */
  billedUntil: string | null;
  /** why a suspended school is suspended: manual (Super Admin) or overdue (unpaid invoice) */
  suspendedReason: "manual" | "overdue" | null;
  /** an unpaid invoice suspends the school (false: exempted) */
  autoSuspend: boolean;
  /** after a manual reactivation, no automatic suspension until this day */
  autoSuspendPausedUntil: string | null;
  /** the day an unpaid invoice suspends the school (null: none open, or exempted) */
  suspendsOn: string | null;
}

export interface SchoolBilling extends BillingSettings {
  open: Amounts;
  overdue: Amounts;
}

export interface PlatformInvoice {
  id: string;
  number: string;
  planName: string;
  cycle: BillingCycle;
  cycleName: string;
  periodStart: string;
  periodLast: string;
  amount: number;
  currency: string;
  status: "open" | "paid" | "void";
  overdue: boolean;
  dueOn: string;
  /** from this day this unpaid invoice suspends the school */
  suspendsOn: string | null;
  paidOn: string | null;
  paymentReference: string | null;
  voidReason: string | null;
  issuedByName: string;
  settledByName: string | null;
  createdAt: string;
  school?: { id: string; slug: string; name: string } | null;
}

export interface BillingOverview {
  currency: string;
  totals: { open: Amounts; overdue: Amounts; paidThisYear: number };
  schools: SchoolBilling[];
}

export interface BillingRun {
  issued: { number: string; school: string; amount: number; periodStart: string }[];
  noPrice: string[];
  busy: string[];
  /** schools suspended by this run for an unpaid invoice */
  suspended: string[];
}

export interface MySubscription extends BillingSettings {
  currency: string;
  open: Amounts;
  overdue: Amounts;
  invoices: PlatformInvoice[];
}

export type InvoiceFilter = "all" | "open" | "overdue" | "paid" | "void";

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Billing"] });

export const billingApi = base.injectEndpoints({
  endpoints: (build) => ({
    getBillingOverview: build.query<BillingOverview, void>({
      query: () => "/platform/billing",
      transformResponse: (r: ApiSuccess<BillingOverview>) => r.data,
      providesTags: ["Billing"],
    }),
    getPlatformInvoices: build.query<PlatformInvoice[], InvoiceFilter>({
      query: (status) => ({ url: "/platform/invoices", params: { status } }),
      transformResponse: (r: ApiSuccess<PlatformInvoice[]>) => r.data,
      providesTags: ["Billing"],
    }),
    runBilling: build.mutation<BillingRun, void>({
      query: () => ({ url: "/platform/billing/run", method: "POST" }),
      transformResponse: (r: ApiSuccess<BillingRun>) => r.data,
      invalidatesTags: ["Billing"],
    }),
    setSchoolBilling: build.mutation<SchoolBilling, { schoolId: string; cycle: BillingCycle; price: number | null; autoSuspend: boolean }>({
      query: ({ schoolId, ...body }) => ({ url: `/platform/schools/${schoolId}/billing`, method: "PUT", body }),
      transformResponse: (r: ApiSuccess<SchoolBilling>) => r.data,
      invalidatesTags: ["Billing"],
    }),
    payPlatformInvoice: build.mutation<PlatformInvoice, { id: string; reference: string; paidOn?: string }>({
      query: ({ id, ...body }) => ({ url: `/platform/invoices/${id}/pay`, method: "POST", body }),
      transformResponse: (r: ApiSuccess<PlatformInvoice>) => r.data,
      invalidatesTags: ["Billing"],
    }),
    voidPlatformInvoice: build.mutation<PlatformInvoice, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/platform/invoices/${id}/void`, method: "POST", body: { reason } }),
      transformResponse: (r: ApiSuccess<PlatformInvoice>) => r.data,
      invalidatesTags: ["Billing"],
    }),
    /** A school's data package (JSON), as an object URL to download. */
    exportSchoolData: build.mutation<string, string>({
      query: (schoolId) => ({ url: `/platform/schools/${schoolId}/export`, responseHandler: async (res: Response) => (res.ok ? URL.createObjectURL(await res.blob()) : res.json()) }),
    }),
    exportMySchoolData: build.mutation<string, void>({
      query: () => ({ url: "/school/export", responseHandler: async (res: Response) => (res.ok ? URL.createObjectURL(await res.blob()) : res.json()) }),
    }),
    getMySubscription: build.query<MySubscription, void>({
      query: () => "/school/subscription",
      transformResponse: (r: ApiSuccess<MySubscription>) => r.data,
      providesTags: ["Billing"],
    }),
  }),
});

export const {
  useGetBillingOverviewQuery,
  useGetPlatformInvoicesQuery,
  useRunBillingMutation,
  useSetSchoolBillingMutation,
  usePayPlatformInvoiceMutation,
  useVoidPlatformInvoiceMutation,
  useGetMySubscriptionQuery,
  useExportSchoolDataMutation,
  useExportMySchoolDataMutation,
} = billingApi;

/** 50000 -> "50 000 XAF" */
export const money = (amount: number, currency = "XAF") => `${amount.toLocaleString("fr-FR").replace(/ | /g, " ")} ${currency}`;

export const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Saves a downloaded package (object URL) under a file name, then frees it. */
export function saveDownload(href: string, fileName: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** yese-northfield-2026-12-16.json */
export const packageName = (slug: string) => `yese-${slug}-${new Date().toISOString().slice(0, 10)}.json`;

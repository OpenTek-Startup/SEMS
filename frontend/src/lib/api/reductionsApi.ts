import { baseApi, type ApiSuccess } from "./baseApi";

export type ReductionKind = "scholarship" | "bursary" | "staff_child" | "other";

export const REDUCTION_KINDS: { value: ReductionKind; label: string }[] = [
  { value: "scholarship", label: "Scholarship" },
  { value: "bursary", label: "Bursary" },
  { value: "staff_child", label: "Staff member's child" },
  { value: "other", label: "Other reduction" },
];

export interface Reduction {
  id: string;
  student: { id: string; fullName: string; matricule: string };
  kind: ReductionKind;
  kindLabel: string;
  label: string;
  mode: "percent" | "fixed";
  value: number;
  feeItem: { id: string; name: string } | null;
  reason: string | null;
  grantedBy: string;
  grantedOn: string;
  /** francs it takes off this year */
  amount: number;
  revoked: { at: string; by: string; reason: string } | null;
}

export interface SiblingPolicy {
  secondPercent: number;
  thirdPercent: number;
  feeItemIds: string[];
  updatedByName: string;
  updatedAt: string;
}

export interface Siblings {
  year: { id: string; name: string };
  policy: SiblingPolicy | null;
  fees: { id: string; name: string; amount: number; classId: string | null }[];
  families: {
    family: number;
    guardian: string | null;
    members: { student: { id: string; fullName: string; matricule: string }; section: string; rank: number; percent: number; gross: number; discount: number }[];
  }[];
}

export interface InvoiceLine {
  name: string;
  dueDate: string | null;
  amount: number;
  reductions: { label: string; amount: number }[];
  net: number;
}

export interface Invoice {
  id: string;
  number: string;
  issuedOn: string;
  school: { name: string };
  year: { id: string; name: string };
  student: { id: string; fullName: string; matricule: string };
  section: string;
  lines: InvoiceLine[];
  gross: number;
  reduced: number;
  net: number;
  paid: number;
  balance: number;
  overdue: number;
  issuedBy: string;
  voided: { at: string; by: string; reason: string } | null;
  balanceNow: number;
}

export interface InvoiceListItem {
  id: string;
  number: string;
  issuedOn: string;
  student: { id: string; fullName: string; matricule: string };
  section: string;
  net: number;
  balance: number;
  issuedBy: string;
  voided: boolean;
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Finance"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Scholarships, bursaries, the sibling discount and invoices (FR-FN-01). */
export const reductionsApi = base.injectEndpoints({
  endpoints: (build) => ({
    getReductions: build.query<{ year: { id: string; name: string }; reductions: Reduction[] }, { studentId?: string; all?: boolean } | void>({
      query: (q) => ({ url: "/finance/reductions", params: { ...(q?.studentId ? { studentId: q.studentId } : {}), ...(q?.all ? { all: "true" } : {}) } }),
      transformResponse: unwrap<{ year: { id: string; name: string }; reductions: Reduction[] }>,
      providesTags: ["Finance"],
    }),
    grantReduction: build.mutation<
      Reduction,
      { studentId: string; kind: ReductionKind; label: string; mode: "percent" | "fixed"; value: number; feeItemId: string | null; reason?: string }
    >({
      query: (body) => ({ url: "/finance/reductions", method: "POST", body }),
      transformResponse: unwrap<Reduction>,
      invalidatesTags: ["Finance"],
    }),
    revokeReduction: build.mutation<Reduction, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/finance/reductions/${id}/revoke`, method: "POST", body: { reason } }),
      transformResponse: unwrap<Reduction>,
      invalidatesTags: ["Finance"],
    }),
    getSiblings: build.query<Siblings, void>({
      query: () => "/finance/siblings",
      transformResponse: unwrap<Siblings>,
      providesTags: ["Finance"],
    }),
    setSiblings: build.mutation<Siblings, { secondPercent: number; thirdPercent: number; feeItemIds: string[] }>({
      query: (body) => ({ url: "/finance/siblings", method: "PUT", body }),
      transformResponse: unwrap<Siblings>,
      invalidatesTags: ["Finance"],
    }),
    issueInvoices: build.mutation<{ issued: Invoice[] }, { studentId?: string; sectionId?: string; includePaid?: boolean }>({
      query: (body) => ({ url: "/finance/invoices", method: "POST", body }),
      transformResponse: unwrap<{ issued: Invoice[] }>,
      invalidatesTags: ["Finance"],
    }),
    getInvoices: build.query<{ year: { id: string; name: string }; invoices: InvoiceListItem[] }, { studentId?: string; sectionId?: string } | void>({
      query: (q) => ({ url: "/finance/invoices", params: { ...(q?.studentId ? { studentId: q.studentId } : {}), ...(q?.sectionId ? { sectionId: q.sectionId } : {}) } }),
      transformResponse: unwrap<{ year: { id: string; name: string }; invoices: InvoiceListItem[] }>,
      providesTags: ["Finance"],
    }),
    getInvoice: build.query<Invoice, string>({
      query: (id) => `/finance/invoices/${id}`,
      transformResponse: unwrap<Invoice>,
      providesTags: ["Finance"],
    }),
    voidInvoice: build.mutation<Invoice, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/finance/invoices/${id}/void`, method: "POST", body: { reason } }),
      transformResponse: unwrap<Invoice>,
      invalidatesTags: ["Finance"],
    }),
  }),
});

export const {
  useGetReductionsQuery,
  useGrantReductionMutation,
  useRevokeReductionMutation,
  useGetSiblingsQuery,
  useSetSiblingsMutation,
  useIssueInvoicesMutation,
  useGetInvoicesQuery,
  useGetInvoiceQuery,
  useVoidInvoiceMutation,
} = reductionsApi;

import { baseApi, type ApiSuccess } from "./baseApi";

export type PaymentMethod = "cash" | "mobile_money" | "bank_transfer" | "card" | "other";

export const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "mobile_money", label: "Mobile money" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "card", label: "Card" },
  { value: "other", label: "Other" },
];

export const methodLabel = (m: PaymentMethod) => PAYMENT_METHODS.find((x) => x.value === m)?.label ?? m;

/** "125 000 FCFA" */
export const francs = (amount: number) => `${amount.toLocaleString("fr-FR").replace(/ | /g, " ")} FCFA`;

export interface Fee {
  id: string;
  name: string;
  amount: number;
  dueDate: string | null;
  classId: string | null;
  className: string;
}

export type BalanceStatus = "paid" | "partial" | "unpaid" | "nothing_due";

export interface Balance {
  due: number;
  paid: number;
  balance: number;
  overdue: number;
  /** paid beyond what is due (an award granted after payment) */
  credit: number;
  status: BalanceStatus;
}

/** One fee after awards and the sibling discount. */
export interface FeeLine {
  feeItemId: string;
  name: string;
  dueDate: string | null;
  amount: number;
  reductions: { source: string; label: string; amount: number }[];
  net: number;
}

export interface Payment {
  id: string;
  receiptNumber: string;
  amount: number;
  method: PaymentMethod;
  reference: string | null;
  paidOn: string;
  recordedBy: string;
  voided: { at: string; by: string; reason: string } | null;
}

export interface Balances {
  year: { id: string; name: string };
  totals: { students: number; due: number; paid: number; balance: number; overdue: number; paidUp: number; partial: number; unpaid: number };
  students: (Balance & { student: { id: string; fullName: string; matricule: string }; section: { id: string; label: string }; gross: number; reduced: number })[];
}

export interface Statement extends Balance {
  year: { id: string; name: string };
  student: { id: string; fullName: string; matricule: string };
  section: { id: string; label: string } | null;
  fees: Fee[];
  /** each fee after awards and the sibling discount; `due` is their total */
  lines: FeeLine[];
  gross: number;
  reduced: number;
  sibling: { rank: number; size: number; percent: number } | null;
  payments: Payment[];
}

export interface Receipt {
  school: { name: string };
  year: { id: string; name: string };
  payment: Payment;
  student: { id: string; fullName: string; matricule: string };
  section: { id: string; label: string } | null;
  balance: Balance;
  /** printed on the receipt; checked by anyone at /verify-receipt */
  verification?: { code: string; school: string };
}

export interface Collections {
  from: string;
  to: string;
  total: number;
  count: number;
  voided: number;
  byMethod: Record<PaymentMethod, number>;
  byDay: { day: string; total: number; count: number }[];
  payments: (Payment & { student: string })[];
}

const financeBase = baseApi.enhanceEndpoints({ addTagTypes: ["Finance", "Enrollment"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Finance (module "finance"): fee items, balances, payments and receipts, collections. */
export const financeApi = financeBase.injectEndpoints({
  endpoints: (build) => ({
    getFees: build.query<{ year: { id: string; name: string }; fees: Fee[] }, void>({
      query: () => "/finance/fees",
      transformResponse: unwrap<{ year: { id: string; name: string }; fees: Fee[] }>,
      providesTags: ["Finance"],
    }),
    createFee: build.mutation<Fee, { classId: string | null; name: string; amount: number; dueDate: string | null }>({
      query: (body) => ({ url: "/finance/fees", method: "POST", body }),
      transformResponse: unwrap<Fee>,
      invalidatesTags: ["Finance"],
    }),
    updateFee: build.mutation<Fee, { id: string; name: string; amount: number; dueDate: string | null }>({
      query: ({ id, ...body }) => ({ url: `/finance/fees/${id}`, method: "PATCH", body }),
      transformResponse: unwrap<Fee>,
      invalidatesTags: ["Finance"],
    }),
    deleteFee: build.mutation<{ deleted: true }, string>({
      query: (id) => ({ url: `/finance/fees/${id}`, method: "DELETE" }),
      transformResponse: unwrap<{ deleted: true }>,
      invalidatesTags: ["Finance"],
    }),
    getBalances: build.query<Balances, string | undefined>({
      query: (sectionId) => (sectionId ? `/finance/balances?sectionId=${sectionId}` : "/finance/balances"),
      transformResponse: unwrap<Balances>,
      providesTags: ["Finance", "Enrollment"],
    }),
    getStatement: build.query<Statement, string>({
      query: (studentId) => `/finance/statement?studentId=${studentId}`,
      transformResponse: unwrap<Statement>,
      providesTags: ["Finance", "Enrollment"],
    }),
    recordPayment: build.mutation<
      Receipt,
      { studentId: string; amount: number; method: PaymentMethod; reference?: string; paidOn?: string }
    >({
      query: (body) => ({ url: "/finance/payments", method: "POST", body }),
      transformResponse: unwrap<Receipt>,
      invalidatesTags: ["Finance"],
    }),
    getReceipt: build.query<Receipt, string>({
      query: (id) => `/finance/payments/${id}`,
      transformResponse: unwrap<Receipt>,
      providesTags: ["Finance"],
    }),
    voidPayment: build.mutation<Receipt, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/finance/payments/${id}/void`, method: "POST", body: { reason } }),
      transformResponse: unwrap<Receipt>,
      invalidatesTags: ["Finance"],
    }),
    getCollections: build.query<Collections, { from: string; to: string }>({
      query: ({ from, to }) => `/finance/collections?from=${from}&to=${to}`,
      transformResponse: unwrap<Collections>,
      providesTags: ["Finance"],
    }),
  }),
});

export const {
  useGetFeesQuery,
  useCreateFeeMutation,
  useUpdateFeeMutation,
  useDeleteFeeMutation,
  useGetBalancesQuery,
  useGetStatementQuery,
  useRecordPaymentMutation,
  useGetReceiptQuery,
  useVoidPaymentMutation,
  useGetCollectionsQuery,
} = financeApi;

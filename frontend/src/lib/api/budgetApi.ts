import { baseApi, type ApiSuccess } from "./baseApi";

export type ExpenseCategory = "utilities" | "supplies" | "maintenance" | "transport" | "events" | "equipment" | "services" | "other";
export type AlertLevel = "ok" | "warning" | "overdrawn";

export interface Standing {
  budget: number;
  spent: number;
  remaining: number;
  percent: number | null;
  level: AlertLevel;
}

export interface BudgetLine extends Standing {
  id: string;
  department: string;
  category: ExpenseCategory;
  categoryName: string;
  note: string | null;
  expenses: number;
}

export interface BudgetOverview {
  year: { id: string; name: string; start: string; end: string };
  lines: BudgetLine[];
  departments: (Standing & { department: string })[];
  totals: Standing;
  alerts: BudgetLine[];
}

export interface Expense {
  id: string;
  number: string;
  line: { id: string; department: string; categoryName: string };
  amount: number;
  paidOn: string;
  payee: string;
  description: string;
  reference: string | null;
  overdraft: boolean;
  overdraftReason: string | null;
  recordedBy: string;
  voided: { at: string; by: string | null; reason: string | null } | null;
}

export interface ExpenseInput {
  budgetLineId: string;
  amount: number;
  paidOn: string;
  payee: string;
  description: string;
  reference: string | null;
  allowOverdraft?: boolean;
  overdraftReason?: string | null;
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Budget"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Budgets and expenses (module "budget"). */
export const budgetApi = base.injectEndpoints({
  endpoints: (build) => ({
    getBudget: build.query<BudgetOverview, void>({
      query: () => "/budget",
      transformResponse: unwrap<BudgetOverview>,
      providesTags: ["Budget"],
    }),
    saveBudgetLine: build.mutation<BudgetLine, { department: string; category: ExpenseCategory; amount: number; note: string | null }>({
      query: (body) => ({ url: "/budget/lines", method: "PUT", body }),
      transformResponse: unwrap<BudgetLine>,
      invalidatesTags: ["Budget"],
    }),
    removeBudgetLine: build.mutation<{ removed: true }, string>({
      query: (id) => ({ url: `/budget/lines/${id}`, method: "DELETE" }),
      transformResponse: unwrap<{ removed: true }>,
      invalidatesTags: ["Budget"],
    }),
    getExpenses: build.query<{ expenses: Expense[]; total: number; count: number }, { budgetLineId?: string }>({
      query: ({ budgetLineId }) => (budgetLineId ? `/budget/expenses?budgetLineId=${budgetLineId}` : "/budget/expenses"),
      transformResponse: unwrap<{ expenses: Expense[]; total: number; count: number }>,
      providesTags: ["Budget"],
    }),
    recordExpense: build.mutation<Expense & { standing: Standing }, ExpenseInput>({
      query: (body) => ({ url: "/budget/expenses", method: "POST", body }),
      transformResponse: unwrap<Expense & { standing: Standing }>,
      invalidatesTags: ["Budget"],
    }),
    voidExpense: build.mutation<Expense, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/budget/expenses/${id}/void`, method: "POST", body: { reason } }),
      transformResponse: unwrap<Expense>,
      invalidatesTags: ["Budget"],
    }),
  }),
});

export const {
  useGetBudgetQuery,
  useSaveBudgetLineMutation,
  useRemoveBudgetLineMutation,
  useGetExpensesQuery,
  useRecordExpenseMutation,
  useVoidExpenseMutation,
} = budgetApi;

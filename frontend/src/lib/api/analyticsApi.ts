import { baseApi, type ApiSuccess } from "./baseApi";

export type Period = "day" | "week" | "month";
export type AgingKey = "current" | "days1to30" | "days31to60" | "days61to90" | "over90";
export type Aging = Record<AgingKey, number>;

export interface CashierReport {
  from: string;
  to: string;
  total: number;
  cashiers: { cashier: string; count: number; total: number; fees: number; shop: number; byMethod: Record<string, number>; voided: number }[];
  byMethod: { method: string; name: string; amount: number }[];
  entries: {
    kind: "fee" | "shop";
    number: string;
    amount: number;
    method: string;
    methodName: string;
    cashier: string;
    voided: boolean;
    day: string;
    at: string;
    from: string | null;
  }[];
}

export interface AgingReport {
  year: { id: string; name: string };
  today: string;
  buckets: { key: AgingKey; name: string; amount: number }[];
  totals: { owed: number; late: number; students: number };
  bySection: { section: string; students: number; aging: Aging; owed: number; late: number }[];
  students: { student: { id: string; fullName: string; matricule: string }; section: { id: string; label: string }; aging: Aging; total: number; late: number }[];
}

export interface SheetRow {
  start: string;
  fees: number;
  shop: number;
  income: number;
  expenses: number;
  net: number;
  cumulative: number;
}

export interface BalanceSheet {
  from: string;
  to: string;
  period: Period;
  rows: SheetRow[];
  totals: { fees: number; shop: number; income: number; expenses: number; net: number };
}

const unwrap = <T,>(response: ApiSuccess<T>) => response.data;
const qs = (params: Record<string, string | undefined>) =>
  Object.entries(params)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`)
    .join("&");

/** Financial reports (module "analytics"): read-only, always live. */
export const analyticsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getCashierReport: build.query<CashierReport, { from?: string; to?: string }>({
      query: (p) => `/analytics/cashier?${qs(p)}`,
      transformResponse: unwrap<CashierReport>,
      keepUnusedDataFor: 0,
    }),
    getAgingReport: build.query<AgingReport, { sectionId?: string }>({
      query: (p) => `/analytics/aging?${qs(p)}`,
      transformResponse: unwrap<AgingReport>,
      keepUnusedDataFor: 0,
    }),
    getBalanceSheet: build.query<BalanceSheet, { from?: string; to?: string; period: Period }>({
      query: (p) => `/analytics/balance-sheet?${qs(p)}`,
      transformResponse: unwrap<BalanceSheet>,
      keepUnusedDataFor: 0,
    }),
    /** A report as CSV text, to save as a file. path: "aging.csv?…" or "balance-sheet.csv?…" */
    downloadReportCsv: build.mutation<string, string>({
      query: (path) => ({ url: `/analytics/${path}`, responseHandler: (r: Response) => r.text() }),
    }),
  }),
});

export const { useGetCashierReportQuery, useGetAgingReportQuery, useGetBalanceSheetQuery, useDownloadReportCsvMutation } = analyticsApi;
export const csvQuery = qs;

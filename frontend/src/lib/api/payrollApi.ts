import { baseApi, type ApiSuccess } from "./baseApi";

export type DeductionKind = "percent" | "fixed" | "brackets";

export interface Bracket {
  upTo: number | null;
  rate: number;
}

export interface DeductionRule {
  code: string;
  name: string;
  kind: DeductionKind;
  /** "gross", "basic", or the code of an earlier deduction */
  base: string;
  rate: number | null;
  amount: number | null;
  cap: number | null;
  brackets: Bracket[] | null;
}

export interface Allowance {
  name: string;
  amount: number;
}

export interface SalaryScale {
  id: string;
  code: string;
  name: string;
  basicSalary: number;
  staff: number;
}

export interface StaffRef {
  id: string;
  staffNumber: string;
  name: string;
  position: string;
}

export interface StaffPay {
  staffMember: StaffRef;
  pay: { salaryScaleId: string; scaleCode: string; basicSalary: number; allowances: Allowance[]; allowancesTotal: number } | null;
}

export interface PayrollSetup {
  scales: SalaryScale[];
  staff: StaffPay[];
  deductions: DeductionRule[];
  absencesUnpaid: boolean;
  /** four-eyes rule: the person who computed a payroll cannot approve it */
  fourEyes?: boolean;
  configured: boolean;
  example: DeductionRule[];
}

export type RunStatus = "draft" | "approved" | "cancelled";

export interface PayrollRun {
  id: string;
  month: string;
  status: RunStatus;
  workingDays: number;
  staff: number;
  gross: number;
  totalDeductions: number;
  net: number;
  computedBy: string;
  computedAt: string;
  approved: { by: string | null; at: string } | null;
  cancelled: { by: string | null; at: string; reason: string | null } | null;
}

export interface Payslip {
  id: string;
  number: string;
  month: string;
  runStatus: string;
  school: string;
  staffMember: StaffRef;
  scale: { code: string; name: string };
  basic: number;
  allowances: Allowance[];
  allowancesTotal: number;
  workingDays: number;
  unpaidDays: number;
  absenceDeduction: number;
  gross: number;
  deductions: { code: string; name: string; amount: number }[];
  totalDeductions: number;
  net: number;
}

export interface RunDetail {
  run: PayrollRun;
  payslips: Payslip[];
  missing: StaffRef[];
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Payroll"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Payroll and deductions (module "payroll"). */
export const payrollApi = base.injectEndpoints({
  endpoints: (build) => ({
    getPayrollSetup: build.query<PayrollSetup, void>({
      query: () => "/payroll/setup",
      transformResponse: unwrap<PayrollSetup>,
      providesTags: ["Payroll"],
    }),
    saveScale: build.mutation<SalaryScale, { code: string; name: string; basicSalary: number }>({
      query: (body) => ({ url: "/payroll/scales", method: "PUT", body }),
      transformResponse: unwrap<SalaryScale>,
      invalidatesTags: ["Payroll"],
    }),
    removeScale: build.mutation<{ removed: true }, string>({
      query: (id) => ({ url: `/payroll/scales/${id}`, method: "DELETE" }),
      transformResponse: unwrap<{ removed: true }>,
      invalidatesTags: ["Payroll"],
    }),
    saveStaffPay: build.mutation<StaffPay, { staffMemberId: string; salaryScaleId: string; allowances: Allowance[] }>({
      query: ({ staffMemberId, ...body }) => ({ url: `/payroll/staff/${staffMemberId}`, method: "PUT", body }),
      transformResponse: unwrap<StaffPay>,
      invalidatesTags: ["Payroll"],
    }),
    savePayrollSettings: build.mutation<{ deductions: DeductionRule[]; absencesUnpaid: boolean }, { deductions: DeductionRule[]; absencesUnpaid: boolean; fourEyes?: boolean }>({
      query: (body) => ({ url: "/payroll/settings", method: "PUT", body }),
      transformResponse: unwrap<{ deductions: DeductionRule[]; absencesUnpaid: boolean }>,
      invalidatesTags: ["Payroll"],
    }),
    getPayrollRuns: build.query<PayrollRun[], void>({
      query: () => "/payroll/runs",
      transformResponse: unwrap<PayrollRun[]>,
      providesTags: ["Payroll"],
    }),
    getPayrollRun: build.query<RunDetail, string>({
      query: (id) => `/payroll/runs/${id}`,
      transformResponse: unwrap<RunDetail>,
      providesTags: ["Payroll"],
    }),
    createPayrollRun: build.mutation<RunDetail, string>({
      query: (month) => ({ url: "/payroll/runs", method: "POST", body: { month } }),
      transformResponse: unwrap<RunDetail>,
      invalidatesTags: ["Payroll"],
    }),
    payrollRunAction: build.mutation<RunDetail, { id: string; action: "recompute" | "approve" | "cancel"; reason?: string }>({
      query: ({ id, action, reason }) => ({ url: `/payroll/runs/${id}/${action}`, method: "POST", body: reason ? { reason } : {} }),
      transformResponse: unwrap<RunDetail>,
      invalidatesTags: ["Payroll"],
    }),
    discardPayrollRun: build.mutation<{ removed: true }, string>({
      query: (id) => ({ url: `/payroll/runs/${id}`, method: "DELETE" }),
      transformResponse: unwrap<{ removed: true }>,
      invalidatesTags: ["Payroll"],
    }),
    downloadPayrollRegister: build.mutation<string, string>({
      query: (id) => ({ url: `/payroll/runs/${id}/register.csv`, responseHandler: (r: Response) => r.text() }),
    }),
    getMyPayslips: build.query<{ staffMember: StaffRef | null; payslips: Payslip[] }, void>({
      query: () => "/payroll/my-payslips",
      transformResponse: unwrap<{ staffMember: StaffRef | null; payslips: Payslip[] }>,
      providesTags: ["Payroll"],
    }),
  }),
});

export const {
  useGetPayrollSetupQuery,
  useSaveScaleMutation,
  useRemoveScaleMutation,
  useSaveStaffPayMutation,
  useSavePayrollSettingsMutation,
  useGetPayrollRunsQuery,
  useGetPayrollRunQuery,
  useCreatePayrollRunMutation,
  usePayrollRunActionMutation,
  useDiscardPayrollRunMutation,
  useDownloadPayrollRegisterMutation,
  useGetMyPayslipsQuery,
} = payrollApi;

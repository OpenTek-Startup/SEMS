import { baseApi, type ApiSuccess } from "./baseApi";

export type MomoOperator = "mtn" | "orange" | "card";
export type CardOutcome = "approved" | "declined" | "cancelled";
export type MomoStatus = "pending" | "successful" | "failed" | "expired";
export type MomoProvider = "simulator" | "mtn_momo";

export interface MomoRequest {
  id: string;
  student: { id: string; fullName: string; matricule: string };
  amount: number;
  operator: MomoOperator;
  operatorLabel: string;
  /** "677 •• •• 56" */
  payer: string;
  status: MomoStatus;
  failureReason: string | null;
  transactionId: string | null;
  requestedBy: string;
  requestedVia: "portal" | "desk";
  createdAt: string;
  expiresAt: string;
  completedAt: string | null;
  receipt: { paymentId: string; receiptNumber: string } | null;
  /** made with the simulator: no money moved */
  simulated: boolean;
  /** a card waiting to be paid: the gateway's secure page (null with the simulator, whose card page is shown here) */
  checkoutUrl: string | null;
}

export interface MomoOptions {
  open: boolean;
  operators: { code: MomoOperator; label: string }[];
  simulated: boolean;
  balance: number;
  min: number;
  max: number;
  pending: MomoRequest | null;
}

export interface MomoAccount {
  provider: MomoProvider | null;
  environment: "sandbox" | "production";
  enabled: boolean;
  portal: boolean;
  keysSet: boolean;
  keyHint: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
  simulatorAllowed: boolean;
  /** where the provider calls back; null when the server has no public address */
  callbackUrl: string | null;
}

export interface MomoAccountInput {
  provider: MomoProvider;
  environment: "sandbox" | "production";
  enabled: boolean;
  portal: boolean;
  apiUser?: string;
  apiKey?: string;
  subscriptionKey?: string;
}

export interface MomoList {
  requests: MomoRequest[];
  totals: { received: number; pending: number; count: Record<MomoStatus, number> };
}

export const MOMO_STATUS_LABEL: Record<MomoStatus, string> = {
  pending: "Waiting for approval",
  successful: "Paid",
  failed: "Not paid",
  expired: "Expired",
};

const base = baseApi.enhanceEndpoints({ addTagTypes: ["MobileMoney", "Finance", "Portal"] });
const unwrap = <T,>(r: ApiSuccess<T>) => r.data;

/** School fees by Mobile Money (FR-FN-03). */
export const mobileMoneyApi = base.injectEndpoints({
  endpoints: (build) => ({
    getMomoOptions: build.query<MomoOptions, string>({
      query: (studentId) => `/mobile-money/options?studentId=${studentId}`,
      transformResponse: unwrap<MomoOptions>,
      providesTags: ["MobileMoney"],
    }),
    getOperatorOf: build.query<{ operator: MomoOperator | null }, string>({
      query: (phone) => `/mobile-money/operator?phone=${encodeURIComponent(phone)}`,
      transformResponse: unwrap<{ operator: MomoOperator | null }>,
    }),
    startMomo: build.mutation<MomoRequest, { studentId: string; amount: number; phone?: string; operator: MomoOperator }>({
      query: (body) => ({ url: "/mobile-money/requests", method: "POST", body }),
      transformResponse: unwrap<MomoRequest>,
      invalidatesTags: ["MobileMoney"],
    }),
    /** The simulated card page's answer (no card number is ever sent). */
    answerSimulatedCard: build.mutation<MomoRequest, { id: string; outcome: CardOutcome }>({
      query: ({ id, outcome }) => ({ url: `/mobile-money/requests/${id}/card`, method: "POST", body: { outcome } }),
      transformResponse: unwrap<MomoRequest>,
      async onQueryStarted({ id }, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(putMomoRequest(id, data));
          if (data.status === "successful") dispatch(base.util.invalidateTags(["Finance", "Portal", "MobileMoney"]));
        } catch {
          // shown by the component
        }
      },
    }),
    /** A student's own Mobile Money payments, newest first (portal and desk). */
    getStudentMomoRequests: build.query<MomoRequest[], string>({
      query: (studentId) => `/mobile-money/students/${studentId}/requests`,
      transformResponse: unwrap<MomoRequest[]>,
      providesTags: ["MobileMoney"],
    }),
    /** Polled while pending: each read asks the provider again. */
    getMomoRequest: build.query<MomoRequest, string>({
      query: (id) => `/mobile-money/requests/${id}`,
      transformResponse: unwrap<MomoRequest>,
      async onQueryStarted(_id, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          // Paid: balances and receipts change everywhere they are shown.
          if (data.status === "successful") dispatch(base.util.invalidateTags(["Finance", "Portal", "MobileMoney"]));
        } catch {
          // shown by the component
        }
      },
    }),
    getMomoRequests: build.query<MomoList, { status?: MomoStatus | ""; from?: string; to?: string }>({
      query: ({ status, from, to }) => {
        const p = new URLSearchParams();
        if (status) p.set("status", status);
        if (from) p.set("from", from);
        if (to) p.set("to", to);
        const q = p.toString();
        return q ? `/mobile-money/requests?${q}` : "/mobile-money/requests";
      },
      transformResponse: unwrap<MomoList>,
      providesTags: ["MobileMoney"],
    }),
    checkMomoRequests: build.mutation<{ checked: number; changed: number }, void>({
      query: () => ({ url: "/mobile-money/requests/check", method: "POST" }),
      transformResponse: unwrap<{ checked: number; changed: number }>,
      invalidatesTags: ["MobileMoney", "Finance"],
    }),
    getMomoAccount: build.query<MomoAccount, void>({
      query: () => "/mobile-money/account",
      transformResponse: unwrap<MomoAccount>,
      providesTags: ["MobileMoney"],
    }),
    setMomoAccount: build.mutation<MomoAccount, MomoAccountInput>({
      query: (body) => ({ url: "/mobile-money/account", method: "PUT", body }),
      transformResponse: unwrap<MomoAccount>,
      invalidatesTags: ["MobileMoney"],
    }),
    testMomoAccount: build.mutation<{ ok: boolean; message: string }, void>({
      query: () => ({ url: "/mobile-money/account/test", method: "POST" }),
      transformResponse: unwrap<{ ok: boolean; message: string }>,
    }),
  }),
});

/** Puts a fresh answer in the cache of the request it belongs to. */
function putMomoRequest(id: string, data: MomoRequest) {
  return mobileMoneyApi.util.upsertQueryData("getMomoRequest", id, data);
}

export const {
  useAnswerSimulatedCardMutation,
  useGetMomoOptionsQuery,
  useGetStudentMomoRequestsQuery,
  useLazyGetOperatorOfQuery,
  useStartMomoMutation,
  useGetMomoRequestQuery,
  useGetMomoRequestsQuery,
  useCheckMomoRequestsMutation,
  useGetMomoAccountQuery,
  useSetMomoAccountMutation,
  useTestMomoAccountMutation,
} = mobileMoneyApi;

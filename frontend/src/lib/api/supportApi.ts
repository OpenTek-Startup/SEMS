import { signedIn, signedOut } from "@/lib/auth/authSlice";
import type { AuthSession } from "@/lib/auth/types";
import { baseApi, type ApiSuccess } from "./baseApi";

export type PlanCode = "trial" | "starter" | "standard" | "premium" | "custom";

export interface Plan {
  code: PlanCode;
  name: string;
  studentQuota: number | null;
}

export interface SchoolUsage {
  school: { id: string; slug: string; name: string };
  plan: PlanCode;
  planName: string;
  studentQuota: number | null;
  enrolled: number;
  year: string | null;
  /** documents stored, in bytes, and what the plan allows (null: no limit) */
  storageUsed?: number;
  storageQuota?: number | null;
}

/** A school's message credits (FR-PL-04). */
export interface SchoolCredits {
  school: { id: string; slug: string; name: string };
  balance: number;
  low: boolean;
}

export interface SupportSession {
  id: string;
  school: { id: string; slug: string; name: string };
  as: { id: string; name: string };
  by: string;
  reason: string;
  readOnly: boolean;
  createdAt: string;
  startedAt: string | null;
  endsAt: string;
  endedAt: string | null;
  endedReason: string | null;
  state: "waiting" | "active" | "ended";
}

export interface SupportTicket {
  id: string;
  ticket: string;
  ticketExpiresInSeconds: number;
  school: { id: string; slug: string; name: string };
  as: { id: string; name: string };
  endsAt: string;
  readOnly: boolean;
}

export interface SchoolPerson {
  id: string;
  email: string;
  name: string;
  roles: string[];
}

export interface Quota {
  plan: PlanCode;
  planName: string;
  studentQuota: number | null;
  enrolled: number;
  year: { id: string; name: string } | null;
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Platform", "Enrollment"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Plans and quotas (FR-PL-02), Super Admin support sessions (FR-PL-03). */
export const supportApi = base.injectEndpoints({
  endpoints: (build) => ({
    getPlans: build.query<Plan[], void>({
      query: () => "/platform/plans",
      transformResponse: unwrap<Plan[]>,
    }),
    getPlatformCredits: build.query<SchoolCredits[], void>({
      query: () => "/platform/credits",
      transformResponse: (r: ApiSuccess<SchoolCredits[]>) => r.data,
      providesTags: ["Platform"],
    }),
    addCredits: build.mutation<SchoolCredits, { schoolId: string; kind: "top_up" | "adjustment"; amount: number; reference: string | null; note: string | null }>({
      query: ({ schoolId, ...body }) => ({ url: `/platform/schools/${schoolId}/credits`, method: "POST", body }),
      transformResponse: (r: ApiSuccess<SchoolCredits>) => r.data,
      invalidatesTags: ["Platform"],
    }),
    getUsage: build.query<SchoolUsage[], void>({
      query: () => "/platform/usage",
      transformResponse: unwrap<SchoolUsage[]>,
      providesTags: ["Platform"],
    }),
    setPlan: build.mutation<SchoolUsage, { schoolId: string; plan: PlanCode; studentQuota?: number | null }>({
      query: ({ schoolId, ...body }) => ({ url: `/platform/schools/${schoolId}/plan`, method: "PUT", body }),
      transformResponse: unwrap<SchoolUsage>,
      invalidatesTags: ["Platform"],
    }),
    getSchoolPeople: build.query<SchoolPerson[], { schoolId: string; search: string }>({
      query: ({ schoolId, search }) => ({ url: `/platform/schools/${schoolId}/users`, params: search ? { search } : {} }),
      transformResponse: unwrap<SchoolPerson[]>,
    }),
    startSupport: build.mutation<SupportTicket, { schoolId: string; userId: string; reason: string; minutes: number; allowChanges: boolean }>({
      query: ({ schoolId, ...body }) => ({ url: `/platform/schools/${schoolId}/support`, method: "POST", body }),
      transformResponse: unwrap<SupportTicket>,
      invalidatesTags: ["Platform"],
    }),
    getSupportSessions: build.query<SupportSession[], void>({
      query: () => "/platform/support",
      transformResponse: unwrap<SupportSession[]>,
      providesTags: ["Platform"],
    }),
    endSupportSession: build.mutation<{ ended: true }, string>({
      query: (id) => ({ url: `/platform/support/${id}/end`, method: "POST" }),
      transformResponse: unwrap<{ ended: true }>,
      invalidatesTags: ["Platform"],
    }),
    /** In the school: trade the one-time ticket for the support session. */
    redeemSupport: build.mutation<AuthSession, string>({
      query: (ticket) => ({ url: "/auth/support/redeem", method: "POST", body: { ticket } }),
      transformResponse: unwrap<AuthSession>,
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(baseApi.util.resetApiState());
          dispatch(signedIn(data));
        } catch {
          // The page shows the error.
        }
      },
    }),
    /** In the school: the Super Admin leaves. */
    endMySupport: build.mutation<{ ended: true }, void>({
      query: () => ({ url: "/auth/support/end", method: "POST" }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
        } catch {
          // Signed out locally anyway.
        }
        dispatch(signedOut("The support session has ended."));
        dispatch(baseApi.util.resetApiState());
      },
    }),
    getQuota: build.query<Quota, void>({
      query: () => "/enrollment/quota",
      transformResponse: unwrap<Quota>,
      providesTags: ["Enrollment"],
    }),
  }),
});

export const {
  useGetPlansQuery,
  useGetUsageQuery,
  useGetPlatformCreditsQuery,
  useAddCreditsMutation,
  useSetPlanMutation,
  useGetSchoolPeopleQuery,
  useStartSupportMutation,
  useGetSupportSessionsQuery,
  useEndSupportSessionMutation,
  useRedeemSupportMutation,
  useEndMySupportMutation,
  useGetQuotaQuery,
} = supportApi;

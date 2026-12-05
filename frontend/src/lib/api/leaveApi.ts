import { baseApi, type ApiSuccess } from "./baseApi";

export type LeaveType = "annual" | "sick" | "maternity" | "paternity" | "compassionate" | "study" | "unpaid";
export type LeaveStatus = "pending" | "recommended" | "approved" | "rejected" | "cancelled";
export type LeaveAction = "recommend" | "approve" | "reject" | "cancel";

export interface LeaveRequest {
  id: string;
  staff: { id: string; name: string };
  type: LeaveType;
  typeName: string;
  startDate: string;
  endDate: string;
  /** working days, Monday to Friday */
  days: number;
  reason: string;
  status: LeaveStatus;
  review: { by: string | null; at: string | null; note: string | null } | null;
  decision: { by: string | null; at: string | null; note: string | null } | null;
  requestedAt: string;
}

export interface LeaveBalance {
  type: LeaveType;
  name: string;
  /** null: no yearly limit */
  entitlement: number | null;
  taken: number;
  waiting: number;
  remaining: number | null;
}

export interface LeaveYear {
  start: string;
  end: string;
  name: string;
}

export interface MyLeave {
  /** null: the account is not linked to a staff record */
  staff: { id: string; name: string; position: string } | null;
  year: LeaveYear | null;
  balances: LeaveBalance[];
  requests: LeaveRequest[];
  /** lessons this staff member covers for colleagues on leave, from today */
  covering: { date: string; period: number; section: string; subject: string; for: string }[];
}

export interface LeaveDetail {
  request: LeaveRequest;
  year: LeaveYear;
  balances: LeaveBalance[];
  can: { recommend: boolean; approve: boolean; reject: boolean; cancel: boolean; cover: boolean };
}

export interface CoverLesson {
  date: string;
  day: number;
  period: number;
  time: string | null;
  slotId: string;
  section: { id: string; label: string };
  subject: { id: string; code: string; name: string };
  substitute: { id: string; name: string } | null;
  /** free teachers, best suited first */
  candidates: { id: string; name: string; sameSubject: boolean; lessonsThatDay: number }[];
}

export interface CoverPlan {
  request: LeaveRequest;
  lessons: CoverLesson[];
}

export interface PolicyLine {
  type: LeaveType;
  name: string;
  days: number | null;
  isDefault: boolean;
}

const leaveBase = baseApi.enhanceEndpoints({ addTagTypes: ["Leave"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Staff leave (module "leave"): requests, two-step approval, entitlements and cover. */
export const leaveApi = leaveBase.injectEndpoints({
  endpoints: (build) => ({
    getMyLeave: build.query<MyLeave, void>({
      query: () => "/leave/mine",
      transformResponse: unwrap<MyLeave>,
      providesTags: ["Leave"],
    }),
    requestLeave: build.mutation<LeaveRequest, { type: LeaveType; startDate: string; endDate: string; reason: string }>({
      query: (body) => ({ url: "/leave", method: "POST", body }),
      transformResponse: unwrap<LeaveRequest>,
      invalidatesTags: ["Leave"],
    }),
    getLeaveRequests: build.query<LeaveRequest[], { status?: string }>({
      query: ({ status }) => (status ? `/leave?status=${status}` : "/leave"),
      transformResponse: unwrap<LeaveRequest[]>,
      providesTags: ["Leave"],
    }),
    getLeave: build.query<LeaveDetail, string>({
      query: (id) => `/leave/${id}`,
      transformResponse: unwrap<LeaveDetail>,
      providesTags: ["Leave"],
    }),
    actOnLeave: build.mutation<LeaveRequest, { id: string; action: LeaveAction; note?: string }>({
      query: ({ id, ...body }) => ({ url: `/leave/${id}/action`, method: "POST", body }),
      transformResponse: unwrap<LeaveRequest>,
      invalidatesTags: ["Leave"],
    }),
    getCoverPlan: build.query<CoverPlan, string>({
      query: (id) => `/leave/${id}/cover`,
      transformResponse: unwrap<CoverPlan>,
      providesTags: ["Leave"],
    }),
    setCover: build.mutation<CoverPlan, { id: string; date: string; slotId: string; substituteStaffMemberId: string | null }>({
      query: ({ id, ...body }) => ({ url: `/leave/${id}/cover`, method: "PUT", body }),
      transformResponse: unwrap<CoverPlan>,
      invalidatesTags: ["Leave"],
    }),
    getLeavePolicy: build.query<PolicyLine[], void>({
      query: () => "/leave/policy",
      transformResponse: unwrap<PolicyLine[]>,
      providesTags: ["Leave"],
    }),
    saveLeavePolicy: build.mutation<PolicyLine[], { type: LeaveType; days: number | null }[]>({
      query: (lines) => ({ url: "/leave/policy", method: "PUT", body: { lines } }),
      transformResponse: unwrap<PolicyLine[]>,
      invalidatesTags: ["Leave"],
    }),
  }),
});

export const {
  useGetMyLeaveQuery,
  useRequestLeaveMutation,
  useGetLeaveRequestsQuery,
  useGetLeaveQuery,
  useActOnLeaveMutation,
  useGetCoverPlanQuery,
  useSetCoverMutation,
  useGetLeavePolicyQuery,
  useSaveLeavePolicyMutation,
} = leaveApi;

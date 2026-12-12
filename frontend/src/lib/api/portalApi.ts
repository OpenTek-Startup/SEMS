import type { SectionWeek } from "./timetableApi";
import { baseApi, type ApiSuccess } from "./baseApi";
import type { Balance } from "./financeApi";
import type { GradingSummary, ReportCardData } from "./resultsApi";

export interface Guardian {
  userId: string;
  fullName: string;
  email: string;
  relationship: string | null;
  status: string;
  /** has not signed in yet */
  pending: boolean;
}

export interface ChildTerm {
  termId: string;
  name: string;
  publishedAt: string;
  sectionId: string;
  average: number | null;
  rank: number | null;
  classified: number;
  classAverage: number | null;
  passed: boolean;
  appreciation: string | null;
  gpa: number | null;
  credits: { attempted: number; earned: number } | null;
  grading: GradingSummary | null;
}

export interface Child {
  student: { id: string; fullName: string; matricule: string; gender: string };
  relationship: string | null;
  year: { id: string; name: string } | null;
  section: { id: string; label: string } | null;
  /** published results only (null: Results is not used by the school) */
  results: ChildTerm[] | null;
  attendance: { present: number; absent: number; late: number; excused: number; days: number; rate: number | null } | null;
  fees:
    | (Balance & {
        gross?: number;
        reduced?: number;
        /** scholarships, bursaries and the sibling discount, with what each takes off this year */
        reductions?: { label: string; amount: number }[];
        payments: { receiptNumber: string; amount: number; paidOn: string; method: string }[];
      })
    | null;
}

const portalBase = baseApi.enhanceEndpoints({ addTagTypes: ["Guardians", "Portal"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Guardians of a student (school side) and the parent portal. */
export const portalApi = portalBase.injectEndpoints({
  endpoints: (build) => ({
    getGuardians: build.query<Guardian[], string>({
      query: (studentId) => `/students/${studentId}/guardians`,
      transformResponse: unwrap<Guardian[]>,
      providesTags: (_r, _e, id) => [{ type: "Guardians", id }],
    }),
    addGuardian: build.mutation<
      { guardian: Guardian; created: boolean; temporaryPassword: string | null },
      { studentId: string; email: string; firstName?: string; lastName?: string; relationship?: string }
    >({
      query: ({ studentId, ...body }) => ({ url: `/students/${studentId}/guardians`, method: "POST", body }),
      transformResponse: unwrap<{ guardian: Guardian; created: boolean; temporaryPassword: string | null }>,
      invalidatesTags: (_r, _e, { studentId }) => [{ type: "Guardians", id: studentId }],
    }),
    removeGuardian: build.mutation<{ removed: true }, { studentId: string; userId: string }>({
      query: ({ studentId, userId }) => ({ url: `/students/${studentId}/guardians/${userId}`, method: "DELETE" }),
      transformResponse: unwrap<{ removed: true }>,
      invalidatesTags: (_r, _e, { studentId }) => [{ type: "Guardians", id: studentId }],
    }),
    getChildren: build.query<Child[], void>({
      query: () => "/portal/children",
      transformResponse: unwrap<Child[]>,
      providesTags: ["Portal"],
    }),
    /** The student portal (FR-CM-05): the signed-in student's own class, timetable, results, attendance and fees. */
    getMyPortal: build.query<Child & { timetable: SectionWeek | null }, void>({
      query: () => "/portal/me",
      transformResponse: unwrap<Child & { timetable: SectionWeek | null }>,
      providesTags: ["Portal"],
    }),
    getMyReportCard: build.query<ReportCardData, string>({
      query: (termId) => `/portal/me/report-card?termId=${termId}`,
      transformResponse: unwrap<ReportCardData>,
      providesTags: ["Portal"],
    }),
    getChildReportCard: build.query<ReportCardData, { studentId: string; termId: string }>({
      query: ({ studentId, termId }) => `/portal/report-card?studentId=${studentId}&termId=${termId}`,
      transformResponse: unwrap<ReportCardData>,
      providesTags: ["Portal"],
    }),
  }),
});

export const {
  useGetGuardiansQuery,
  useAddGuardianMutation,
  useRemoveGuardianMutation,
  useGetChildrenQuery,
  useGetChildReportCardQuery,
  useGetMyPortalQuery,
  useGetMyReportCardQuery,
} = portalApi;

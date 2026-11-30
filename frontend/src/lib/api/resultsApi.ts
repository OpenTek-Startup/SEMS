import { baseApi, type ApiSuccess } from "./baseApi";

/** How a school grades (GET /results/grading): its tier's default with its own changes. */
export interface GradingProfile {
  tier: "primary" | "secondary" | "university";
  /** averages are out of this */
  scale: number;
  passMark: number;
  /** coefficient (secondary), equal (primary), credits (university) */
  weighting: "coefficient" | "equal" | "credits";
  ranking: boolean;
  /** letter grades, grade points, GPA and credits (university) */
  gpa: boolean;
  /** highest first; the last starts at 0 */
  bands: { min: number; remark: string; letter?: string; points?: number }[];
}

/** What the results were computed with; missing from older published copies (secondary). */
export type GradingSummary = Omit<GradingProfile, "bands">;

/** A school's changes; an empty object goes back to the tier's default. */
export type GradingChanges = Partial<GradingProfile>;

export interface SubjectLine {
  subjectId: string;
  code: string;
  name: string;
  coefficient: number;
  teacher: string | null;
  average: number | null;
  points: number | null;
  rank: number | null;
  appreciation: string | null;
  /** each assessment of the subject (/20), in order; missing from older published copies */
  marks?: { name: string; mark: number | null; absent: boolean }[];
  /** at or above the pass mark (null: no average); missing from older copies */
  passed?: boolean | null;
  /** university: letter grade and grade points (else null) */
  letter?: string | null;
  gradePoints?: number | null;
}

export interface StudentResult {
  student: { studentId: string; matricule: string; fullName: string };
  subjects: SubjectLine[];
  totalCoefficient: number;
  totalPoints: number;
  average: number | null;
  rank: number | null;
  passed: boolean;
  appreciation: string | null;
  /** university: GPA on 4.00 and credits (else null or missing) */
  gpa?: number | null;
  credits?: { attempted: number; earned: number } | null;
}

export interface ClassStats {
  size: number;
  classified: number;
  classAverage: number | null;
  highest: number | null;
  lowest: number | null;
  passed: number;
  passRate: number | null;
}

export interface SectionResults {
  year: { id: string; name: string };
  term: { id: string; name: string };
  section: { id: string; label: string };
  provisional: boolean;
  counted: { id: string; subjectId: string; name: string; status: string }[];
  pending: number;
  results: {
    students: StudentResult[];
    subjects: { subjectId: string; code: string; name: string; classAverage: number | null; highest: number | null; lowest: number | null }[];
    stats: ClassStats;
    grading?: GradingSummary;
  };
  /** null: not published */
  publication: PublicationInfo | null;
  /** students whose average or rank would change if republished now */
  changesSincePublication: ResultChange[];
}

export interface PublicationInfo {
  version: number;
  publishedAt: string;
  publishedBy: string;
}

export interface ResultChange {
  studentId: string;
  fullName: string;
  before: { average: number | null; rank: number | null } | null;
  after: { average: number | null; rank: number | null } | null;
}

export interface AnnualResults {
  year: { id: string; name: string };
  section: { id: string; label: string };
  terms: { termId: string; name: string; published: boolean }[];
  students: {
    student: { studentId: string; matricule: string; fullName: string };
    terms: { termId: string; average: number | null; rank: number | null }[];
    average: number | null;
    rank: number | null;
    decision: "promoted" | "repeat" | null;
    appreciation: string | null;
    /** university: the year's GPA and credits earned */
    gpa?: number | null;
    creditsEarned?: number | null;
  }[];
  stats: { size: number; classified: number; classAverage: number | null; promoted: number; repeat: number };
}

/** One student's report card for a term (GET /results/report-cards): the published copy, or provisional. */
export interface ReportCardData {
  school: { name: string };
  published: boolean;
  publishedAt: string | null;
  year: { id: string; name: string };
  term: { id: string; name: string };
  section: { id: string; label: string };
  result: StudentResult;
  stats: ClassStats;
  subjectStats: { subjectId: string; code: string; name: string; classAverage: number | null; highest: number | null; lowest: number | null }[];
  /** the term's registers, when the school uses Attendance */
  attendance?: { absent: number; excused: number; late: number; days: number };
  /** how the results were computed; missing from older published copies (secondary) */
  grading?: GradingSummary;
}

/** One student's results over a year (GET /results/student). */
export interface StudentYearResults {
  year: { id: string; name: string };
  student: { id: string; fullName: string; matricule: string };
  /** the student's class that year; null when not enrolled */
  section: { id: string; label: string } | null;
  terms: {
    termId: string;
    name: string;
    published: boolean;
    result: StudentResult | null;
    classified: number;
    classAverage: number | null;
  }[];
  annual: {
    average: number | null;
    rank: number | null;
    decision: "promoted" | "repeat" | null;
    appreciation: string | null;
    /** university: the year's GPA and credits earned */
    gpa?: number | null;
    creditsEarned?: number | null;
  } | null;
  classified: number;
}

/** The school's figures for a term (GET /results/summary). */
export interface TermSummary {
  term: { id: string; name: string };
  classes: {
    sectionId: string;
    label: string;
    state: "published" | "final" | "in_progress";
    size: number;
    classified: number;
    classAverage: number | null;
    passed: number;
    passRate: number | null;
  }[];
  subjects: {
    subjectId: string;
    code: string;
    name: string;
    graded: number;
    passed: number;
    passRate: number | null;
    average: number | null;
    byClass: Record<string, number | null>;
  }[];
  totals: { size: number; classified: number; passed: number; passRate: number | null; average: number | null };
}

export interface PublicationOverview {
  term: { id: string; name: string };
  sections: { sectionId: string; label: string; publication: PublicationInfo | null }[];
}

const resultsBase = baseApi.enhanceEndpoints({ addTagTypes: ["Assessment", "Enrollment", "Academic", "Publication"] });

/** Results (module "results"), computed by the backend from the marks. */
export const resultsApi = resultsBase.injectEndpoints({
  endpoints: (build) => ({
    getResults: build.query<SectionResults, { termId: string; sectionId: string; provisional: boolean }>({
      query: ({ termId, sectionId, provisional }) =>
        `/results?termId=${termId}&sectionId=${sectionId}${provisional ? "&provisional=true" : ""}`,
      transformResponse: (response: ApiSuccess<SectionResults>) => response.data,
      providesTags: ["Assessment", "Enrollment", "Academic", "Publication"],
    }),
    getReportCards: build.query<ReportCardData[], { termId: string; sectionId: string }>({
      query: ({ termId, sectionId }) => `/results/report-cards?termId=${termId}&sectionId=${sectionId}`,
      transformResponse: (response: ApiSuccess<ReportCardData[]>) => response.data,
      providesTags: ["Assessment", "Enrollment", "Academic", "Publication"],
    }),
    getStudentResults: build.query<StudentYearResults, string>({
      query: (studentId) => `/results/student?studentId=${studentId}`,
      transformResponse: (response: ApiSuccess<StudentYearResults>) => response.data,
      providesTags: ["Assessment", "Enrollment", "Academic", "Publication"],
    }),
    getSummary: build.query<TermSummary, string>({
      query: (termId) => `/results/summary?termId=${termId}`,
      transformResponse: (response: ApiSuccess<TermSummary>) => response.data,
      providesTags: ["Assessment", "Enrollment", "Academic", "Publication"],
    }),
    getAnnual: build.query<AnnualResults, string>({
      query: (sectionId) => `/results/annual?sectionId=${sectionId}`,
      transformResponse: (response: ApiSuccess<AnnualResults>) => response.data,
      providesTags: ["Assessment", "Enrollment", "Academic", "Publication"],
    }),
    getGrading: build.query<GradingProfile, void>({
      query: () => "/results/grading",
      transformResponse: (response: ApiSuccess<GradingProfile>) => response.data,
      providesTags: ["Academic"],
    }),
    saveGrading: build.mutation<GradingProfile, GradingChanges>({
      query: (body) => ({ url: "/results/grading", method: "PUT", body }),
      transformResponse: (response: ApiSuccess<GradingProfile>) => response.data,
      invalidatesTags: ["Academic"],
    }),
    getPublications: build.query<PublicationOverview, string>({
      query: (termId) => `/results/publications?termId=${termId}`,
      transformResponse: (response: ApiSuccess<PublicationOverview>) => response.data,
      providesTags: ["Publication", "Academic"],
    }),
    publishResults: build.mutation<SectionResults, { termId: string; sectionId: string }>({
      query: (body) => ({ url: "/results/publish", method: "POST", body }),
      transformResponse: (response: ApiSuccess<SectionResults>) => response.data,
      invalidatesTags: ["Publication"],
    }),
    unpublishResults: build.mutation<SectionResults, { termId: string; sectionId: string; reason: string }>({
      query: (body) => ({ url: "/results/unpublish", method: "POST", body }),
      transformResponse: (response: ApiSuccess<SectionResults>) => response.data,
      invalidatesTags: ["Publication"],
    }),
  }),
});

export const {
  useGetResultsQuery,
  useGetAnnualQuery,
  useGetSummaryQuery,
  useGetStudentResultsQuery,
  useGetReportCardsQuery,
  useGetPublicationsQuery,
  useGetGradingQuery,
  useSaveGradingMutation,
  usePublishResultsMutation,
  useUnpublishResultsMutation,
} = resultsApi;

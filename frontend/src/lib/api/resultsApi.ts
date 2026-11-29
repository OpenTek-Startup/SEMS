import { baseApi, type ApiSuccess } from "./baseApi";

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
  usePublishResultsMutation,
  useUnpublishResultsMutation,
} = resultsApi;

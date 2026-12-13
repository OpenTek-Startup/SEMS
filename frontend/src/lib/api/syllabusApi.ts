import { baseApi, type ApiSuccess } from "./baseApi";

export type Pace = "ahead" | "on_track" | "behind" | "not_planned";

export interface Progress {
  topics: number;
  covered: number;
  due: number;
  overdue: number;
  coveredLate: number;
  percent: number | null;
  expectedPercent: number | null;
  pace: Pace;
}

/** The student portal's syllabus tracker (FR-CM-05). */
export interface MyClassSyllabus {
  section: { id: string; label: string } | null;
  today: string;
  subjects: {
    subject: { id: string; code: string; name: string };
    progress: Progress;
    topics: { title: string; plannedDate: string | null; coveredOn: string | null }[];
  }[];
}

export interface Topic {
  id: string;
  position: number;
  title: string;
  plannedDate: string | null;
  term: { id: string; name: string } | null;
}

export interface Plan {
  year: { id: string; name: string; start: string; end: string };
  terms: { id: string; name: string; start: string; end: string }[];
  sections: number;
  topics: (Topic & { coveredIn: number })[];
}

export interface SectionProgress {
  year: { id: string; name: string };
  today: string;
  section: { id: string; label: string };
  subject: { id: string; code: string; name: string };
  teacher: { id: string; name: string } | null;
  canRecord: boolean;
  progress: Progress;
  terms: { id: string; name: string; progress: Progress }[];
  topics: (Topic & { coveredOn: string | null; note: string | null; recordedBy: string | null })[];
}

export interface ProgressLine {
  section: { id: string; label: string };
  subject: { id: string; code: string; name: string };
  teacher: string | null;
  progress: Progress;
}

export interface ProgressReport {
  year: { id: string; name: string };
  term: { id: string; name: string } | null;
  today: string;
  lines: ProgressLine[];
  totals: { lines: number; behind: number; onTrack: number; ahead: number };
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Syllabus"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;
const qs = (params: Record<string, string | undefined>) =>
  Object.entries(params)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`)
    .join("&");

/** Syllabus progress (module "syllabus"). */
export const syllabusApi = base.injectEndpoints({
  endpoints: (build) => ({
    getPlan: build.query<Plan, { classId: string; subjectId: string }>({
      query: (p) => `/syllabus/plan?${qs(p)}`,
      transformResponse: unwrap<Plan>,
      providesTags: ["Syllabus"],
    }),
    addTopic: build.mutation<Topic, { classId: string; subjectId: string; termId: string | null; title: string; plannedDate: string | null }>({
      query: (body) => ({ url: "/syllabus/topics", method: "POST", body }),
      transformResponse: unwrap<Topic>,
      invalidatesTags: ["Syllabus"],
    }),
    updateTopic: build.mutation<Topic, { id: string; termId: string | null; title: string; plannedDate: string | null }>({
      query: ({ id, ...body }) => ({ url: `/syllabus/topics/${id}`, method: "PUT", body }),
      transformResponse: unwrap<Topic>,
      invalidatesTags: ["Syllabus"],
    }),
    removeTopic: build.mutation<{ removed: true }, string>({
      query: (id) => ({ url: `/syllabus/topics/${id}`, method: "DELETE" }),
      transformResponse: unwrap<{ removed: true }>,
      invalidatesTags: ["Syllabus"],
    }),
    reorderTopics: build.mutation<Plan, { classId: string; subjectId: string; topicIds: string[] }>({
      query: (body) => ({ url: "/syllabus/plan/order", method: "PUT", body }),
      transformResponse: unwrap<Plan>,
      invalidatesTags: ["Syllabus"],
    }),
    getSectionProgress: build.query<SectionProgress, { sectionId: string; subjectId: string }>({
      query: (p) => `/syllabus/section?${qs(p)}`,
      transformResponse: unwrap<SectionProgress>,
      providesTags: ["Syllabus"],
    }),
    coverTopic: build.mutation<SectionProgress, { topicId: string; sectionId: string; coveredOn: string; note?: string | null }>({
      query: (body) => ({ url: "/syllabus/coverage", method: "PUT", body }),
      transformResponse: unwrap<SectionProgress>,
      invalidatesTags: ["Syllabus"],
    }),
    uncoverTopic: build.mutation<SectionProgress, { topicId: string; sectionId: string }>({
      query: (p) => ({ url: `/syllabus/coverage?${qs(p)}`, method: "DELETE" }),
      transformResponse: unwrap<SectionProgress>,
      invalidatesTags: ["Syllabus"],
    }),
    getProgressReport: build.query<ProgressReport, { termId?: string }>({
      query: (p) => `/syllabus/report?${qs(p)}`,
      transformResponse: unwrap<ProgressReport>,
      providesTags: ["Syllabus"],
    }),
    getMySyllabus: build.query<{ year: { id: string; name: string }; lines: ProgressLine[] }, void>({
      query: () => "/syllabus/mine",
      transformResponse: unwrap<{ year: { id: string; name: string }; lines: ProgressLine[] }>,
      providesTags: ["Syllabus"],
    }),
    /** The report as CSV text, to save as a file. */
    getMyClassSyllabus: build.query<MyClassSyllabus, void>({
      query: () => "/syllabus/my-class",
      transformResponse: unwrap<MyClassSyllabus>,
    }),
    downloadProgressCsv: build.mutation<string, { termId?: string }>({
      query: (p) => ({ url: `/syllabus/report.csv?${qs(p)}`, responseHandler: (r: Response) => r.text() }),
    }),
  }),
});

export const {
  useGetPlanQuery,
  useAddTopicMutation,
  useUpdateTopicMutation,
  useRemoveTopicMutation,
  useReorderTopicsMutation,
  useGetSectionProgressQuery,
  useCoverTopicMutation,
  useUncoverTopicMutation,
  useGetProgressReportQuery,
  useGetMySyllabusQuery,
  useGetMyClassSyllabusQuery,
  useDownloadProgressCsvMutation,
} = syllabusApi;

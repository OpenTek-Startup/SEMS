import { baseApi, type ApiSuccess } from "./baseApi";

export interface TranscriptSubject {
  subjectId: string;
  code: string;
  name: string;
  coefficient: number;
  average: number | null;
  passed: boolean | null;
  letter: string | null;
  gradePoints: number | null;
}

export interface TranscriptYear {
  year: { id: string; name: string };
  section: string;
  terms: { name: string; average: number | null; rank: number | null }[];
  subjects: TranscriptSubject[];
  average: number | null;
  rank: number | null;
  classSize: number;
  decision: "promoted" | "repeat" | null;
  appreciation: string | null;
  gpa: number | null;
  credits: { attempted: number; earned: number } | null;
}

export interface Transcript {
  school: { name: string; type: string };
  student: { id: string; fullName: string; matricule: string; dateOfBirth: string | null; placeOfBirth: string | null };
  grading: { scale: number; passMark: number; gpa: boolean };
  years: TranscriptYear[];
  totals: { average: number | null; cgpa: number | null; credits: { attempted: number; earned: number } | null };
  asOf: string;
}

export interface IssuedTranscript {
  id: string;
  number: string;
  issuedOn: string;
  issuedBy: string;
  transcript: Transcript;
  verification: { code: string; school: string };
  voided: { at: string; by: string; reason: string } | null;
}

export interface IssuedListItem {
  id: string;
  number: string;
  issuedOn: string;
  issuedBy: string;
  student: { id: string; fullName: string; matricule: string };
  years: number;
  voided: boolean;
}

export interface Prerequisite {
  subject: { id: string; code: string; name: string };
  requires: { id: string; code: string; name: string }[];
}

export interface PrerequisiteGaps {
  year: { id: string; name: string };
  rules: number;
  students: { student: { id: string; fullName: string; matricule: string }; missing: { subject: string; requires: string }[] }[];
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Transcripts", "Academic"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Transcripts (FR-AC-05) and prerequisites (FR-AC-01). */
export const transcriptsApi = base.injectEndpoints({
  endpoints: (build) => ({
    getTranscript: build.query<Transcript, string>({
      query: (studentId) => `/results/transcript?studentId=${studentId}`,
      transformResponse: unwrap<Transcript>,
      providesTags: ["Transcripts"],
    }),
    getIssuedTranscripts: build.query<IssuedListItem[], string | void>({
      query: (studentId) => (studentId ? `/results/transcripts?studentId=${studentId}` : "/results/transcripts"),
      transformResponse: unwrap<IssuedListItem[]>,
      providesTags: ["Transcripts"],
    }),
    getIssuedTranscript: build.query<IssuedTranscript, string>({
      query: (id) => `/results/transcripts/${id}`,
      transformResponse: unwrap<IssuedTranscript>,
      providesTags: ["Transcripts"],
    }),
    issueTranscript: build.mutation<IssuedTranscript, string>({
      query: (studentId) => ({ url: "/results/transcripts", method: "POST", body: { studentId } }),
      transformResponse: unwrap<IssuedTranscript>,
      invalidatesTags: ["Transcripts"],
    }),
    voidTranscript: build.mutation<IssuedTranscript, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/results/transcripts/${id}/void`, method: "POST", body: { reason } }),
      transformResponse: unwrap<IssuedTranscript>,
      invalidatesTags: ["Transcripts"],
    }),
    getPrerequisites: build.query<Prerequisite[], void>({
      query: () => "/academic/prerequisites",
      transformResponse: unwrap<Prerequisite[]>,
      providesTags: ["Academic"],
    }),
    setPrerequisites: build.mutation<Prerequisite, { subjectId: string; requires: string[] }>({
      query: ({ subjectId, requires }) => ({ url: `/academic/subjects/${subjectId}/prerequisites`, method: "PUT", body: { requires } }),
      transformResponse: unwrap<Prerequisite>,
      invalidatesTags: ["Academic"],
    }),
    getPrerequisiteGaps: build.query<PrerequisiteGaps, string>({
      query: (sectionId) => `/results/prerequisites?sectionId=${sectionId}`,
      transformResponse: unwrap<PrerequisiteGaps>,
      providesTags: ["Academic", "Transcripts"],
    }),
  }),
});

export const {
  useGetTranscriptQuery,
  useGetIssuedTranscriptsQuery,
  useGetIssuedTranscriptQuery,
  useIssueTranscriptMutation,
  useVoidTranscriptMutation,
  useGetPrerequisitesQuery,
  useSetPrerequisitesMutation,
  useGetPrerequisiteGapsQuery,
} = transcriptsApi;

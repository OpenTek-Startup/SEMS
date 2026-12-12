import { baseApi, type ApiSuccess } from "./baseApi";

export type AssignmentStatus = "draft" | "published" | "closed";
export type WorkState = "todo" | "submitted" | "late" | "graded" | "missed";

export interface Assignment {
  id: string;
  title: string;
  instructions: string;
  bookReference: string | null;
  links: string[];
  dueAt: string;
  maxScore: number | null;
  allowLate: boolean;
  status: AssignmentStatus;
  section: { id: string; label: string };
  subject: { id: string; name: string };
  setBy: string;
  publishedAt: string | null;
}

export interface Submission {
  text: string | null;
  link: string | null;
  onPaper: boolean;
  submittedAt: string | null;
  late: boolean;
  score: number | null;
  feedback: string | null;
  gradedAt: string | null;
  gradedBy: string | null;
}

export interface WorkSummary {
  students: number;
  submitted: number;
  late: number;
  graded: number;
  missing: number;
  average: number | null;
}

export interface AssignmentListItem extends Assignment {
  summary: WorkSummary;
}

export interface AssignmentDetail {
  assignment: Assignment;
  summary: WorkSummary;
  students: { student: { id: string; fullName: string; matricule: string }; state: WorkState; submission: Submission | null }[];
}

export interface StudentWork extends Assignment {
  state: WorkState;
  submission: Submission | null;
}

export interface AssignmentInput {
  title: string;
  instructions: string;
  bookReference: string | null;
  links: string[];
  dueAt: string;
  maxScore: number | null;
  allowLate: boolean;
}

export interface TeachingClass {
  section: { id: string; label: string };
  subject: { id: string; name: string };
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Homework"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Homework and assignments (module "homework", FR-AC-04). */
export const homeworkApi = base.injectEndpoints({
  endpoints: (build) => ({
    getHomework: build.query<AssignmentListItem[], { sectionId?: string; subjectId?: string } | void>({
      query: (q) => ({ url: "/homework", params: q ?? {} }),
      transformResponse: unwrap<AssignmentListItem[]>,
      providesTags: ["Homework"],
    }),
    getHomeworkClasses: build.query<TeachingClass[], void>({
      query: () => "/homework/classes",
      transformResponse: unwrap<TeachingClass[]>,
    }),
    getAssignment: build.query<AssignmentDetail, string>({
      query: (id) => `/homework/${id}`,
      transformResponse: unwrap<AssignmentDetail>,
      providesTags: ["Homework"],
    }),
    createAssignment: build.mutation<AssignmentDetail, AssignmentInput & { sectionId: string; subjectId: string }>({
      query: (body) => ({ url: "/homework", method: "POST", body }),
      transformResponse: unwrap<AssignmentDetail>,
      invalidatesTags: ["Homework"],
    }),
    updateAssignment: build.mutation<AssignmentDetail, { id: string; body: AssignmentInput }>({
      query: ({ id, body }) => ({ url: `/homework/${id}`, method: "PATCH", body }),
      transformResponse: unwrap<AssignmentDetail>,
      invalidatesTags: ["Homework"],
    }),
    assignmentAction: build.mutation<AssignmentDetail, { id: string; action: "publish" | "close" }>({
      query: ({ id, action }) => ({ url: `/homework/${id}/${action}`, method: "POST" }),
      transformResponse: unwrap<AssignmentDetail>,
      invalidatesTags: ["Homework"],
    }),
    removeAssignment: build.mutation<{ removed: true }, string>({
      query: (id) => ({ url: `/homework/${id}`, method: "DELETE" }),
      transformResponse: unwrap<{ removed: true }>,
      invalidatesTags: ["Homework"],
    }),
    gradeWork: build.mutation<AssignmentDetail, { id: string; studentId: string; score: number | null; feedback: string | null }>({
      query: ({ id, studentId, score, feedback }) => ({ url: `/homework/${id}/grades/${studentId}`, method: "PUT", body: { score, feedback } }),
      transformResponse: unwrap<AssignmentDetail>,
      invalidatesTags: ["Homework"],
    }),
    getMyHomework: build.query<StudentWork[], void>({
      query: () => "/homework/mine",
      transformResponse: unwrap<StudentWork[]>,
      providesTags: ["Homework"],
    }),
    answerWork: build.mutation<StudentWork, { id: string; text: string | null; link: string | null }>({
      query: ({ id, text, link }) => ({ url: `/homework/${id}/answer`, method: "PUT", body: { text, link } }),
      transformResponse: unwrap<StudentWork>,
      invalidatesTags: ["Homework"],
    }),
    getChildrenHomework: build.query<{ student: { id: string; fullName: string }; work: StudentWork[] }[], void>({
      query: () => "/homework/children",
      transformResponse: unwrap<{ student: { id: string; fullName: string }; work: StudentWork[] }[]>,
      providesTags: ["Homework"],
    }),
  }),
});

export const {
  useGetHomeworkQuery,
  useGetHomeworkClassesQuery,
  useGetAssignmentQuery,
  useCreateAssignmentMutation,
  useUpdateAssignmentMutation,
  useAssignmentActionMutation,
  useRemoveAssignmentMutation,
  useGradeWorkMutation,
  useGetMyHomeworkQuery,
  useAnswerWorkMutation,
  useGetChildrenHomeworkQuery,
} = homeworkApi;

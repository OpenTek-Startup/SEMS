import { baseApi, type ApiSuccess } from "./baseApi";

export type PeriodKind = "lesson" | "break";

export interface Period {
  number: number;
  /** "07:30" */
  start: string;
  end: string;
  kind: PeriodKind;
  label?: string | null;
}

export interface PeriodsView {
  year: { id: string; name: string };
  /** false: the school has not set its own bell times yet (these are the defaults) */
  saved: boolean;
  periods: Period[];
}

export interface Lesson {
  id: string;
  day: number;
  period: number;
  subject: { id: string; code: string; name: string };
  teacher: { id: string; name: string } | null;
  section: { id: string; label: string };
  room: string | null;
}

export interface Week {
  year: { id: string; name: string };
  days: { day: number; name: string }[];
  periods: Period[];
  slots: Lesson[];
}

export interface SectionWeek extends Week {
  section: { id: string; label: string };
  /** every subject of the class, with its lessons a week and its teacher */
  load: { subjectId: string; code: string; name: string; lessons: number; teacher: string | null }[];
}

export interface TeacherWeek extends Week {
  /** null: the signed-in user has no staff record */
  teacher: { id: string; name: string } | null;
}

const timetableBase = baseApi.enhanceEndpoints({ addTagTypes: ["Timetable"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Timetable (module "timetable"): bell times, a class's week, a teacher's week. */
export const timetableApi = timetableBase.injectEndpoints({
  endpoints: (build) => ({
    getPeriods: build.query<PeriodsView, void>({
      query: () => "/timetable/periods",
      transformResponse: unwrap<PeriodsView>,
      providesTags: ["Timetable"],
    }),
    savePeriods: build.mutation<PeriodsView, Period[]>({
      query: (periods) => ({ url: "/timetable/periods", method: "PUT", body: { periods } }),
      transformResponse: unwrap<PeriodsView>,
      invalidatesTags: ["Timetable"],
    }),
    getSectionWeek: build.query<SectionWeek, string>({
      query: (sectionId) => `/timetable/section?sectionId=${sectionId}`,
      transformResponse: unwrap<SectionWeek>,
      providesTags: ["Timetable"],
    }),
    getTeacherWeek: build.query<TeacherWeek, string | undefined>({
      query: (staffMemberId) => (staffMemberId ? `/timetable/teacher?staffMemberId=${staffMemberId}` : "/timetable/teacher"),
      transformResponse: unwrap<TeacherWeek>,
      providesTags: ["Timetable"],
    }),
    setLesson: build.mutation<Lesson, { sectionId: string; day: number; period: number; subjectId: string; room: string | null }>({
      query: (body) => ({ url: "/timetable/slots", method: "PUT", body }),
      transformResponse: unwrap<Lesson>,
      invalidatesTags: ["Timetable"],
    }),
    clearLesson: build.mutation<{ cleared: boolean }, { sectionId: string; day: number; period: number }>({
      query: ({ sectionId, day, period }) => ({ url: `/timetable/slots?sectionId=${sectionId}&day=${day}&period=${period}`, method: "DELETE" }),
      transformResponse: unwrap<{ cleared: boolean }>,
      invalidatesTags: ["Timetable"],
    }),
  }),
});

export const {
  useGetPeriodsQuery,
  useSavePeriodsMutation,
  useGetSectionWeekQuery,
  useGetTeacherWeekQuery,
  useSetLessonMutation,
  useClearLessonMutation,
} = timetableApi;

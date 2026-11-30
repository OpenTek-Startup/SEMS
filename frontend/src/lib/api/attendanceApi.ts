import { baseApi, type ApiSuccess } from "./baseApi";

export type AttendanceStatus = "present" | "absent" | "late" | "excused";

export interface AttendanceCounts {
  present: number;
  absent: number;
  late: number;
  excused: number;
}

export interface RegisterLine {
  studentId: string;
  matricule: string;
  fullName: string;
  status: AttendanceStatus;
  note: string | null;
}

/** GET /attendance/register: the register of a section for a day. */
export interface Register {
  section: { id: string; label: string };
  year: { id: string; name: string };
  day: string;
  weekend: boolean;
  /** null: not taken yet (everyone shown present) */
  taken: { by: string; at: string } | null;
  editable: boolean;
  reason: string | null;
  lines: RegisterLine[];
  counts: AttendanceCounts;
}

export interface AttendanceDay {
  day: string;
  weekend: boolean;
  sections: { sectionId: string; label: string; size: number; taken: { by: string; at: string } | null; counts: AttendanceCounts | null }[];
  totals: AttendanceCounts;
}

export interface StudentAttendance {
  student: { id: string; fullName: string; matricule: string };
  from: string | null;
  to: string | null;
  totals: AttendanceCounts & { days: number };
  rate: number | null;
  days: { day: string; status: Exclude<AttendanceStatus, "present">; note: string | null; section: string }[];
}

/** Students with chronic absences over a period (GET /attendance/alerts). */
export interface AbsenceAlerts {
  from: string;
  to: string;
  /** the term, when the period is the current term */
  period: string | null;
  rule: { absences: number; rate: number; minAbsences: number; minDays: number; severeAbsences: number; severeRate: number };
  alerts: {
    student: { id: string; fullName: string; matricule: string };
    section: string;
    days: number;
    absent: number;
    excused: number;
    late: number;
    absenceRate: number;
    level: "warning" | "severe";
  }[];
}

const attendanceBase = baseApi.enhanceEndpoints({ addTagTypes: ["Attendance", "Enrollment"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Attendance (module "attendance"): daily registers per section. */
export const attendanceApi = attendanceBase.injectEndpoints({
  endpoints: (build) => ({
    getRegister: build.query<Register, { sectionId: string; day?: string }>({
      query: ({ sectionId, day }) => `/attendance/register?sectionId=${sectionId}${day ? `&day=${day}` : ""}`,
      transformResponse: unwrap<Register>,
      providesTags: ["Attendance", "Enrollment"],
    }),
    saveRegister: build.mutation<
      Register,
      { sectionId: string; day?: string; lines: { studentId: string; status: AttendanceStatus; note?: string | null }[] }
    >({
      query: (body) => ({ url: "/attendance/register", method: "PUT", body }),
      transformResponse: unwrap<Register>,
      invalidatesTags: ["Attendance"],
    }),
    getAttendanceDay: build.query<AttendanceDay, string | undefined>({
      query: (day) => (day ? `/attendance/day?day=${day}` : "/attendance/day"),
      transformResponse: unwrap<AttendanceDay>,
      providesTags: ["Attendance", "Enrollment"],
    }),
    getStudentAttendance: build.query<StudentAttendance, string>({
      query: (studentId) => `/attendance/student?studentId=${studentId}`,
      transformResponse: unwrap<StudentAttendance>,
      providesTags: ["Attendance"],
    }),
    getAbsenceAlerts: build.query<AbsenceAlerts, void>({
      query: () => "/attendance/alerts",
      transformResponse: unwrap<AbsenceAlerts>,
      providesTags: ["Attendance", "Enrollment"],
    }),
  }),
});

export const {
  useGetRegisterQuery,
  useSaveRegisterMutation,
  useGetAttendanceDayQuery,
  useGetStudentAttendanceQuery,
  useGetAbsenceAlertsQuery,
} = attendanceApi;

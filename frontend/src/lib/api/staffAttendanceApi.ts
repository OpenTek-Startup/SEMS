import { baseApi, type ApiSuccess } from "./baseApi";

export type StaffDayStatus = "present" | "late" | "absent" | "excused" | "leave";

export interface AttendancePolicy {
  startTime: string;
  graceMinutes: number;
  endTime: string;
  timeZone: string;
  isDefault: boolean;
}

export interface DayRecord {
  date: string;
  status: StaffDayStatus;
  statusName: string;
  checkIn: string | null;
  checkOut: string | null;
  note: string | null;
  /** self: checked in from their own account; office: the register */
  source: string;
  recordedBy: string | null;
}

export interface Summary {
  recorded: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  leave: number;
  punctuality: number | null;
  attendance: number | null;
  averageCheckIn: string | null;
  averageMinutes: number | null;
}

export interface MyAttendance {
  staff: { id: string; name: string; position: string } | null;
  policy: AttendancePolicy;
  today: { date: string; time: string; record: DayRecord | null; onLeave: boolean };
  recent: DayRecord[];
  summary: Summary | null;
}

export interface RegisterDay {
  date: string;
  today: string;
  policy: AttendancePolicy;
  lines: {
    staff: { id: string; name: string; position: string; category: string; staffNumber: string };
    onLeave: boolean;
    record: DayRecord | null;
  }[];
  totals: { staff: number; recorded: number; present: number; late: number; absent: number; excused: number; leave: number };
  changed?: number;
}

export interface RegisterLine {
  staffMemberId: string;
  status: StaffDayStatus;
  checkIn: string | null;
  checkOut: string | null;
  note: string | null;
}

export interface AttendanceReport {
  from: string;
  to: string;
  lines: (Summary & { staff: { id: string; name: string; position: string; category: string } })[];
  totals: Summary;
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["StaffAttendance"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Staff attendance (module "staffattendance"). */
export const staffAttendanceApi = base.injectEndpoints({
  endpoints: (build) => ({
    getMyAttendance: build.query<MyAttendance, void>({
      query: () => "/staff-attendance/me",
      transformResponse: unwrap<MyAttendance>,
      providesTags: ["StaffAttendance"],
    }),
    checkIn: build.mutation<DayRecord, void>({
      query: () => ({ url: "/staff-attendance/check-in", method: "POST" }),
      transformResponse: unwrap<DayRecord>,
      invalidatesTags: ["StaffAttendance"],
    }),
    checkOut: build.mutation<DayRecord, void>({
      query: () => ({ url: "/staff-attendance/check-out", method: "POST" }),
      transformResponse: unwrap<DayRecord>,
      invalidatesTags: ["StaffAttendance"],
    }),
    getStaffRegister: build.query<RegisterDay, string | undefined>({
      query: (date) => (date ? `/staff-attendance/day?date=${date}` : "/staff-attendance/day"),
      transformResponse: unwrap<RegisterDay>,
      providesTags: ["StaffAttendance"],
    }),
    saveStaffRegister: build.mutation<RegisterDay, { date: string; lines: RegisterLine[] }>({
      query: (body) => ({ url: "/staff-attendance/day", method: "PUT", body }),
      transformResponse: unwrap<RegisterDay>,
      invalidatesTags: ["StaffAttendance"],
    }),
    getAttendanceReport: build.query<AttendanceReport, { from: string; to: string }>({
      query: ({ from, to }) => `/staff-attendance/report?from=${from}&to=${to}`,
      transformResponse: unwrap<AttendanceReport>,
      providesTags: ["StaffAttendance"],
    }),
    getAttendancePolicy: build.query<AttendancePolicy, void>({
      query: () => "/staff-attendance/policy",
      transformResponse: unwrap<AttendancePolicy>,
      providesTags: ["StaffAttendance"],
    }),
    saveAttendancePolicy: build.mutation<AttendancePolicy, Omit<AttendancePolicy, "isDefault">>({
      query: (body) => ({ url: "/staff-attendance/policy", method: "PUT", body }),
      transformResponse: unwrap<AttendancePolicy>,
      invalidatesTags: ["StaffAttendance"],
    }),
  }),
});

export const {
  useGetMyAttendanceQuery,
  useCheckInMutation,
  useCheckOutMutation,
  useGetStaffRegisterQuery,
  useSaveStaffRegisterMutation,
  useGetAttendanceReportQuery,
  useGetAttendancePolicyQuery,
  useSaveAttendancePolicyMutation,
} = staffAttendanceApi;

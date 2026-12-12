import { baseApi, type ApiSuccess } from "./baseApi";

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export const MAX_CONTACTS = 3;

export interface Background {
  nationality: string | null;
  homeAddress: string | null;
  previousSchool: string | null;
}

export interface EmergencyContact {
  name: string;
  relationship: string | null;
  phone: string;
  /** 1 = call first */
  priority: number;
}

export interface HealthRecord {
  bloodGroup: string | null;
  allergies: string | null;
  conditions: string | null;
  medications: string | null;
  doctorName: string | null;
  doctorPhone: string | null;
  notes: string | null;
}

export interface StudentFile {
  student: { id: string; fullName: string; matricule: string };
  background: Background;
  contacts: EmergencyContact[];
  /** null: nothing recorded yet; "hidden": the user may not read health records */
  health: (HealthRecord & { updatedBy: string; updatedAt: string }) | null | "hidden";
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["StudentFile"] });
const unwrap = (response: ApiSuccess<StudentFile>) => response.data;

/** The student file (FR-ST-01): background, emergency contacts and the health record. */
export const studentFileApi = base.injectEndpoints({
  endpoints: (build) => ({
    getStudentFile: build.query<StudentFile, string>({
      query: (studentId) => `/students/${studentId}/file`,
      transformResponse: unwrap,
      providesTags: (_r, _e, id) => [{ type: "StudentFile", id }],
    }),
    setBackground: build.mutation<StudentFile, { studentId: string; body: Background }>({
      query: ({ studentId, body }) => ({ url: `/students/${studentId}/background`, method: "PUT", body }),
      transformResponse: unwrap,
      invalidatesTags: (_r, _e, a) => [{ type: "StudentFile", id: a.studentId }],
    }),
    setContacts: build.mutation<StudentFile, { studentId: string; contacts: Omit<EmergencyContact, "priority">[] }>({
      query: ({ studentId, contacts }) => ({ url: `/students/${studentId}/contacts`, method: "PUT", body: { contacts } }),
      transformResponse: unwrap,
      invalidatesTags: (_r, _e, a) => [{ type: "StudentFile", id: a.studentId }],
    }),
    setHealth: build.mutation<StudentFile, { studentId: string; body: HealthRecord }>({
      query: ({ studentId, body }) => ({ url: `/students/${studentId}/health`, method: "PUT", body }),
      transformResponse: unwrap,
      invalidatesTags: (_r, _e, a) => [{ type: "StudentFile", id: a.studentId }],
    }),
  }),
});

export const { useGetStudentFileQuery, useSetBackgroundMutation, useSetContactsMutation, useSetHealthMutation } = studentFileApi;

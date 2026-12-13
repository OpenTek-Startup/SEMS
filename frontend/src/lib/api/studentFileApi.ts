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

// ------------------------------------------------------------ documents (FR-ID-03)

export const DOCUMENT_KINDS = [
  { code: "birth_certificate", label: "Birth certificate" },
  { code: "photo", label: "Photo" },
  { code: "previous_report", label: "Previous school report" },
  { code: "transfer_letter", label: "Transfer letter" },
  { code: "id_document", label: "Identity document" },
  { code: "medical", label: "Medical document" },
  { code: "other", label: "Other" },
] as const;
export const ACCEPTED_FILES = "application/pdf,image/png,image/jpeg";
export const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024;

export interface StudentDocument {
  id: string;
  kind: string;
  kindLabel: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  uploadedBy: string;
  uploadedAt: string;
}

export interface StudentDocuments {
  documents: StudentDocument[];
  /** medical documents the user may not see */
  hiddenMedical: number;
  storage: { used: number; quota: number | null };
}

const docsBase = baseApi.enhanceEndpoints({ addTagTypes: ["StudentDocuments"] });

export const studentDocumentsApi = docsBase.injectEndpoints({
  endpoints: (build) => ({
    getStudentDocuments: build.query<StudentDocuments, string>({
      query: (studentId) => `/students/${studentId}/documents`,
      transformResponse: (r: ApiSuccess<StudentDocuments>) => r.data,
      providesTags: (_r, _e, id) => [{ type: "StudentDocuments", id }],
    }),
    /** The file goes as the request body, with its own type. */
    uploadStudentDocument: build.mutation<StudentDocuments, { studentId: string; kind: string; file: File }>({
      query: ({ studentId, kind, file }) => ({
        url: `/students/${studentId}/documents?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(file.name)}`,
        method: "POST",
        body: file,
        headers: { "Content-Type": file.type },
      }),
      transformResponse: (r: ApiSuccess<StudentDocuments>) => r.data,
      invalidatesTags: (_r, _e, a) => [{ type: "StudentDocuments", id: a.studentId }],
    }),
    /** Downloads a document; returns a local address of the file (revoke it once used). */
    downloadStudentDocument: build.mutation<string, { studentId: string; id: string }>({
      query: ({ studentId, id }) => ({ url: `/students/${studentId}/documents/${id}`, responseHandler: async (res: Response) => (res.ok ? URL.createObjectURL(await res.blob()) : res.json()) }),
    }),
    removeStudentDocument: build.mutation<StudentDocuments, { studentId: string; id: string }>({
      query: ({ studentId, id }) => ({ url: `/students/${studentId}/documents/${id}`, method: "DELETE" }),
      transformResponse: (r: ApiSuccess<StudentDocuments>) => r.data,
      invalidatesTags: (_r, _e, a) => [{ type: "StudentDocuments", id: a.studentId }],
    }),
  }),
});

export const { useGetStudentDocumentsQuery, useUploadStudentDocumentMutation, useDownloadStudentDocumentMutation, useRemoveStudentDocumentMutation } = studentDocumentsApi;

/** 1536 -> "1.5 KB". */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${Number(v.toFixed(v < 10 ? 1 : 0))} ${units[u]}`;
}

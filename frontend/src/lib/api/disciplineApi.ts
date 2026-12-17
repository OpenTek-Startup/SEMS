import { baseApi, type ApiSuccess } from "./baseApi";

export const DISCIPLINE_KINDS = ["commendation", "infraction", "sanction", "suspension", "expulsion"] as const;
export type DisciplineKind = (typeof DISCIPLINE_KINDS)[number];
export const DISCIPLINE_KIND_LABEL: Record<DisciplineKind, string> = {
  commendation: "Commendation",
  infraction: "Infraction",
  sanction: "Sanction",
  suspension: "Suspension",
  expulsion: "Expulsion",
};
/** Kinds a teacher logs; the others are the discipline officer's. */
export const LOGGED_KINDS: readonly DisciplineKind[] = ["commendation", "infraction"];

export const SEVERITIES = ["minor", "major", "serious"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_LABEL: Record<Severity, string> = { minor: "Minor", major: "Major", serious: "Serious" };
export const DEFAULT_DEMERITS: Record<Severity, number> = { minor: 1, major: 3, serious: 5 };

/** Suggestions for the form (any wording is accepted). */
export const SUGGESTED_CATEGORIES: Record<DisciplineKind, readonly string[]> = {
  commendation: ["Academic excellence", "Good conduct", "Leadership", "Helping others", "Sports", "Improvement"],
  infraction: ["Lateness", "Absence without excuse", "Uniform", "Disrespect", "Fighting", "Phone in class", "Cheating", "Damage to property", "Bullying"],
  sanction: ["Verbal warning", "Written warning", "Detention", "Community work", "Parents summoned", "Disciplinary council"],
  suspension: ["Suspension"],
  expulsion: ["Expulsion"],
};

export interface DisciplineRecord {
  id: string;
  student: { id: string; fullName: string; matricule: string };
  kind: DisciplineKind;
  kindLabel: string;
  category: string;
  severity: Severity | null;
  severityLabel: string | null;
  /** merits positive, demerits negative */
  points: number;
  description: string;
  occurredOn: string;
  startsOn: string | null;
  endsOn: string | null;
  infraction: { id: string; category: string; occurredOn: string } | null;
  /** staff views only */
  staffOnly?: boolean;
  recordedBy: string;
  recordedAt: string;
  voided?: { at: string; by: string; reason: string } | null;
  canVoid?: boolean;
}

export interface ConductSummary {
  commendations: number;
  infractions: number;
  sanctions: number;
  suspensions: number;
  expulsions: number;
  merits: number;
  demerits: number;
  balance: number;
  suspendedUntil: string | null;
  suspensionFrom: string | null;
}

export interface StudentConduct {
  student: { id: string; fullName: string; matricule: string };
  /** school: everything; mine: a teacher who only logs (their own records); family: parents and the student */
  view: "school" | "mine" | "family";
  summary: ConductSummary | null;
  canLog?: boolean;
  canManage?: boolean;
  records: DisciplineRecord[];
}

export interface DisciplineLog {
  records: DisciplineRecord[];
  suspended: { recordId: string; student: { id: string; fullName: string; matricule: string }; startsOn: string; endsOn: string; now: boolean }[];
  canManage: boolean;
  view: "school" | "mine";
}

export interface RecordInput {
  studentId: string;
  kind: DisciplineKind;
  category: string;
  severity?: Severity | null;
  points?: number | null;
  description: string;
  occurredOn: string;
  startsOn?: string | null;
  endsOn?: string | null;
  infractionId?: string | null;
  staffOnly?: boolean;
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Discipline"] });
const unwrap = <T,>(r: ApiSuccess<T>) => r.data;

/** Discipline tracking (FR-AC-08). */
export const disciplineApi = base.injectEndpoints({
  endpoints: (build) => ({
    getStudentConduct: build.query<StudentConduct, string>({
      query: (studentId) => `/discipline/students/${studentId}`,
      transformResponse: unwrap<StudentConduct>,
      providesTags: ["Discipline"],
    }),
    getDisciplineLog: build.query<DisciplineLog, { kind?: DisciplineKind | ""; from?: string; to?: string; voided?: boolean }>({
      query: ({ kind, from, to, voided }) => {
        const p = new URLSearchParams();
        if (kind) p.set("kind", kind);
        if (from) p.set("from", from);
        if (to) p.set("to", to);
        if (voided) p.set("voided", "true");
        const q = p.toString();
        return q ? `/discipline?${q}` : "/discipline";
      },
      transformResponse: unwrap<DisciplineLog>,
      providesTags: ["Discipline"],
    }),
    recordConduct: build.mutation<DisciplineRecord, RecordInput>({
      query: (body) => ({ url: "/discipline/records", method: "POST", body }),
      transformResponse: unwrap<DisciplineRecord>,
      invalidatesTags: ["Discipline"],
    }),
    voidConduct: build.mutation<DisciplineRecord, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/discipline/records/${id}/void`, method: "POST", body: { reason } }),
      transformResponse: unwrap<DisciplineRecord>,
      invalidatesTags: ["Discipline"],
    }),
  }),
});

export const { useGetStudentConductQuery, useGetDisciplineLogQuery, useRecordConductMutation, useVoidConductMutation } = disciplineApi;

/** "+2" / "−3" / "0" */
export const pointsText = (p: number) => (p > 0 ? `+${p}` : p < 0 ? `−${-p}` : "0");

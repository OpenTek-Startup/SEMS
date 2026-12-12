import { baseApi, type ApiSuccess } from "./baseApi";

export const CLUB_KINDS = ["club", "team", "society", "other"] as const;
export type ClubKind = (typeof CLUB_KINDS)[number];
export const KIND_LABEL: Record<ClubKind, string> = { club: "Club", team: "Team", society: "Society", other: "Other" };

export const CLUB_ROLES = ["member", "captain", "vice_captain", "president", "secretary", "treasurer"] as const;
export type ClubRole = (typeof CLUB_ROLES)[number];
export const ROLE_LABEL: Record<ClubRole, string> = {
  member: "Member",
  captain: "Captain",
  vice_captain: "Vice-captain",
  president: "President",
  secretary: "Secretary",
  treasurer: "Treasurer",
};

export interface Club {
  id: string;
  name: string;
  kind: ClubKind;
  description: string | null;
  meets: string | null;
  capacity: number | null;
  patron: { id: string; name: string } | null;
  active: boolean;
  members: number;
}

export interface ClubMember {
  student: { id: string; fullName: string; matricule: string };
  role: ClubRole;
  roleLabel: string;
  joinedOn: string;
  leftOn: string | null;
  leftReason: string | null;
}

export interface ClubDetail {
  club: Club;
  /** the caller may change the members (clubs.manage, or the club's patron) */
  canRun: boolean;
  members: ClubMember[];
  former: ClubMember[];
}

export interface StudentClub {
  club: { id: string; name: string; kind: ClubKind };
  role: ClubRole;
  roleLabel: string;
  joinedOn: string;
  leftOn: string | null;
}

export interface ClubInput {
  name: string;
  kind: ClubKind;
  description?: string | null;
  meets?: string | null;
  capacity?: number | null;
  patronId?: string | null;
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Clubs"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Clubs, teams and societies (module "clubs", FR-ST-04). */
export const clubsApi = base.injectEndpoints({
  endpoints: (build) => ({
    getClubs: build.query<Club[], boolean | void>({
      query: (all) => (all ? "/clubs?all=true" : "/clubs"),
      transformResponse: unwrap<Club[]>,
      providesTags: ["Clubs"],
    }),
    getClub: build.query<ClubDetail, string>({
      query: (id) => `/clubs/${id}`,
      transformResponse: unwrap<ClubDetail>,
      providesTags: ["Clubs"],
    }),
    getStudentClubs: build.query<StudentClub[], string>({
      query: (studentId) => `/clubs/student/${studentId}`,
      transformResponse: unwrap<StudentClub[]>,
      providesTags: ["Clubs"],
    }),
    createClub: build.mutation<ClubDetail, ClubInput>({
      query: (body) => ({ url: "/clubs", method: "POST", body }),
      transformResponse: unwrap<ClubDetail>,
      invalidatesTags: ["Clubs"],
    }),
    updateClub: build.mutation<ClubDetail, { id: string; body: ClubInput }>({
      query: ({ id, body }) => ({ url: `/clubs/${id}`, method: "PATCH", body }),
      transformResponse: unwrap<ClubDetail>,
      invalidatesTags: ["Clubs"],
    }),
    setClubOpen: build.mutation<ClubDetail, { id: string; open: boolean }>({
      query: ({ id, open }) => ({ url: `/clubs/${id}/${open ? "reopen" : "close"}`, method: "POST" }),
      transformResponse: unwrap<ClubDetail>,
      invalidatesTags: ["Clubs"],
    }),
    joinClub: build.mutation<ClubDetail, { id: string; studentIds: string[] }>({
      query: ({ id, studentIds }) => ({ url: `/clubs/${id}/members`, method: "POST", body: { studentIds } }),
      transformResponse: unwrap<ClubDetail>,
      invalidatesTags: ["Clubs"],
    }),
    setClubRole: build.mutation<ClubDetail, { id: string; studentId: string; role: ClubRole }>({
      query: ({ id, studentId, role }) => ({ url: `/clubs/${id}/members/${studentId}/role`, method: "PUT", body: { role } }),
      transformResponse: unwrap<ClubDetail>,
      invalidatesTags: ["Clubs"],
    }),
    leaveClub: build.mutation<ClubDetail, { id: string; studentId: string; reason?: string }>({
      query: ({ id, studentId, reason }) => ({ url: `/clubs/${id}/members/${studentId}/leave`, method: "POST", body: { reason } }),
      transformResponse: unwrap<ClubDetail>,
      invalidatesTags: ["Clubs"],
    }),
  }),
});

export const {
  useGetClubsQuery,
  useGetClubQuery,
  useGetStudentClubsQuery,
  useCreateClubMutation,
  useUpdateClubMutation,
  useSetClubOpenMutation,
  useJoinClubMutation,
  useSetClubRoleMutation,
  useLeaveClubMutation,
} = clubsApi;

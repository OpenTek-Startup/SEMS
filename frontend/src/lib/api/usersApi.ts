import { baseApi, type ApiSuccess } from "./baseApi";
import type { RoleArchetype } from "@/lib/auth/types";

export interface SchoolUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  status: "active" | "disabled";
  /** left_school: the student left (enrolling again switches it on); manual: an administrator */
  disabledReason?: "left_school" | "manual" | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  roles: { id: string; name: string; archetype: RoleArchetype | null }[];
}

export interface SchoolRole {
  id: string;
  name: string;
  description: string | null;
  archetype: RoleArchetype | null;
  isSystem: boolean;
  permissions: string[];
  /** how many people hold the role */
  users?: number;
}

/** What a custom role can be given, grouped by module (active modules only). */
export interface PermissionGroup {
  module: { code: string; name: string };
  /** yours: you hold it, so you can give it to a role */
  permissions: { code: string; description: string | null; yours?: boolean }[];
}

export interface RoleInput {
  name: string;
  description: string | null;
  permissions: string[];
}

/** Returned once after creating a user or resetting a password. */
export interface UserWithTemporaryPassword {
  user: SchoolUser;
  temporaryPassword: string;
}

export interface CreateUserRequest {
  email: string;
  firstName: string;
  lastName: string;
  roleIds: string[];
}

const usersBase = baseApi.enhanceEndpoints({ addTagTypes: ["User", "Role"] });

export const usersApi = usersBase.injectEndpoints({
  endpoints: (build) => ({
    getUsers: build.query<SchoolUser[], void>({
      query: () => "/users",
      transformResponse: (response: ApiSuccess<SchoolUser[]>) => response.data,
      providesTags: ["User"],
    }),
    getRoles: build.query<SchoolRole[], void>({
      query: () => "/roles",
      transformResponse: (response: ApiSuccess<SchoolRole[]>) => response.data,
      providesTags: ["Role"],
    }),
    getPermissionCatalogue: build.query<PermissionGroup[], void>({
      query: () => "/roles/permissions",
      transformResponse: (response: ApiSuccess<PermissionGroup[]>) => response.data,
      providesTags: ["Role"],
    }),
    createRole: build.mutation<SchoolRole[], RoleInput>({
      query: (body) => ({ url: "/roles", method: "POST", body }),
      transformResponse: (response: ApiSuccess<SchoolRole[]>) => response.data,
      invalidatesTags: ["Role"],
    }),
    updateRole: build.mutation<SchoolRole[], { id: string; body: RoleInput }>({
      query: ({ id, body }) => ({ url: `/roles/${id}`, method: "PUT", body }),
      transformResponse: (response: ApiSuccess<SchoolRole[]>) => response.data,
      invalidatesTags: ["Role", "User"],
    }),
    deleteRole: build.mutation<SchoolRole[], string>({
      query: (id) => ({ url: `/roles/${id}`, method: "DELETE" }),
      transformResponse: (response: ApiSuccess<SchoolRole[]>) => response.data,
      invalidatesTags: ["Role"],
    }),
    createUser: build.mutation<UserWithTemporaryPassword, CreateUserRequest>({
      query: (body) => ({ url: "/users", method: "POST", body }),
      transformResponse: (response: ApiSuccess<UserWithTemporaryPassword>) => response.data,
      invalidatesTags: ["User"],
    }),
    setUserStatus: build.mutation<SchoolUser, { id: string; status: "active" | "disabled" }>({
      query: ({ id, status }) => ({ url: `/users/${id}/status`, method: "PATCH", body: { status } }),
      transformResponse: (response: ApiSuccess<SchoolUser>) => response.data,
      invalidatesTags: ["User"],
    }),
    setUserRoles: build.mutation<SchoolUser, { id: string; roleIds: string[] }>({
      query: ({ id, roleIds }) => ({ url: `/users/${id}/roles`, method: "PUT", body: { roleIds } }),
      transformResponse: (response: ApiSuccess<SchoolUser>) => response.data,
      invalidatesTags: ["User", "Role"],
    }),
    resetUserPassword: build.mutation<UserWithTemporaryPassword, { id: string }>({
      query: ({ id }) => ({ url: `/users/${id}/reset-password`, method: "POST" }),
      transformResponse: (response: ApiSuccess<UserWithTemporaryPassword>) => response.data,
      invalidatesTags: ["User"],
    }),
  }),
});

export const {
  useGetUsersQuery,
  useGetRolesQuery,
  useGetPermissionCatalogueQuery,
  useCreateRoleMutation,
  useUpdateRoleMutation,
  useDeleteRoleMutation,
  useCreateUserMutation,
  useSetUserStatusMutation,
  useSetUserRolesMutation,
  useResetUserPasswordMutation,
} = usersApi;

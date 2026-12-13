import { baseApi, type ApiSuccess } from "./baseApi";

/** A module as the current school sees it (GET /modules). */
export interface SchoolModule {
  code: string;
  name: string;
  category: string;
  description: string | null;
  dependsOn: string[];
  core: boolean;
  active: boolean;
}

/** A catalogue entry (Super Admin). */
export interface CatalogueModule {
  code: string;
  name: string;
  category: string;
  description: string | null;
  dependsOn: string[];
}

/** A school with its active module codes (Super Admin). */
export interface PlatformSchool {
  id: string;
  slug: string;
  name: string;
  type: string;
  status: string;
  activeModules: string[];
}

export type InstitutionType = "primary" | "secondary" | "university";

export interface CreateSchoolRequest {
  name: string;
  slug: string;
  type: InstitutionType;
  adminEmail: string;
  adminFirstName: string;
  adminLastName: string;
}

/** Returned once after creating a school: the first administrator's one-time password. */
export interface CreatedSchool {
  school: PlatformSchool;
  admin: { email: string; firstName: string; lastName: string };
  temporaryPassword: string;
}

const modulesBase = baseApi.enhanceEndpoints({ addTagTypes: ["Modules", "Schools"] });

export const modulesApi = modulesBase.injectEndpoints({
  endpoints: (build) => ({
    getSchoolModules: build.query<SchoolModule[], void>({
      query: () => "/modules",
      transformResponse: (response: ApiSuccess<SchoolModule[]>) => response.data,
      providesTags: ["Modules"],
    }),
    getCatalogue: build.query<CatalogueModule[], void>({
      query: () => "/platform/modules",
      transformResponse: (response: ApiSuccess<CatalogueModule[]>) => response.data,
    }),
    getPlatformSchools: build.query<PlatformSchool[], void>({
      query: () => "/platform/schools",
      transformResponse: (response: ApiSuccess<PlatformSchool[]>) => response.data,
      providesTags: ["Schools"],
    }),
    setSchoolModule: build.mutation<PlatformSchool, { schoolId: string; code: string; active: boolean }>({
      query: ({ schoolId, code, active }) => ({
        url: `/platform/schools/${schoolId}/modules/${code}`,
        method: "PUT",
        body: { active },
      }),
      transformResponse: (response: ApiSuccess<PlatformSchool>) => response.data,
      // The answer is the school as now saved: show it at once, without waiting for the list to reload.
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(putSchool(data));
        } catch {
          // The page shows the mutation's own error.
        }
      },
      invalidatesTags: ["Modules"],
    }),
    createSchool: build.mutation<CreatedSchool, CreateSchoolRequest>({
      query: (body) => ({ url: "/platform/schools", method: "POST", body }),
      transformResponse: (response: ApiSuccess<CreatedSchool>) => response.data,
      invalidatesTags: ["Schools"],
    }),
    setSchoolStatus: build.mutation<PlatformSchool, { schoolId: string; status: "active" | "suspended" }>({
      query: ({ schoolId, status }) => ({
        url: `/platform/schools/${schoolId}/status`,
        method: "PATCH",
        body: { status },
      }),
      transformResponse: (response: ApiSuccess<PlatformSchool>) => response.data,
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(putSchool(data));
        } catch {
          // The page shows the mutation's own error.
        }
      },
    }),
  }),
});

export const {
  useGetSchoolModulesQuery,
  useGetCatalogueQuery,
  useGetPlatformSchoolsQuery,
  useSetSchoolModuleMutation,
  useCreateSchoolMutation,
  useSetSchoolStatusMutation,
} = modulesApi;

/**
 * Writes a school returned by a change into the cached list. Reloading the
 * whole list after each switch could fail on its own (a dropped connection)
 * and leave the page showing the old state although the change was saved.
 */
function putSchool(school: PlatformSchool) {
  return modulesApi.util.updateQueryData("getPlatformSchools", undefined, (list) => {
    const i = list.findIndex((x) => x.id === school.id);
    if (i >= 0) list[i] = school;
  });
}

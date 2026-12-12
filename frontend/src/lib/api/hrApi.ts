import { baseApi, type ApiSuccess } from "./baseApi";
import type { StaffMember } from "./staffApi";

export const CONTRACT_TYPES = ["permanent", "fixed_term", "part_time", "temporary", "volunteer"] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];
export const CONTRACT_LABEL: Record<ContractType, string> = {
  permanent: "Permanent",
  fixed_term: "Fixed term",
  part_time: "Part time",
  temporary: "Temporary",
  volunteer: "Volunteer",
};

export interface Department {
  id: string;
  name: string;
  head: { id: string; name: string } | null;
  /** active staff in it */
  members: number;
}

export interface EndingContract {
  staff: { id: string; staffNumber: string; fullName: string; position: string };
  department: string | null;
  contractType: string | null;
  contractLabel: string | null;
  contractEnd: string;
  /** negative: already ended */
  daysLeft: number;
}

export interface ContractInput {
  departmentId: string | null;
  contractType: ContractType;
  contractStart: string;
  contractEnd: string | null;
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Departments", "Staff"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Departments and employment contracts (module "staff", FR-HR-01). */
export const hrApi = base.injectEndpoints({
  endpoints: (build) => ({
    getDepartments: build.query<Department[], void>({
      query: () => "/hr/departments",
      transformResponse: unwrap<Department[]>,
      providesTags: ["Departments"],
    }),
    createDepartment: build.mutation<Department[], { name: string; headStaffId: string | null }>({
      query: (body) => ({ url: "/hr/departments", method: "POST", body }),
      transformResponse: unwrap<Department[]>,
      invalidatesTags: ["Departments", "Staff"],
    }),
    updateDepartment: build.mutation<Department[], { id: string; name: string; headStaffId: string | null }>({
      query: ({ id, ...body }) => ({ url: `/hr/departments/${id}`, method: "PATCH", body }),
      transformResponse: unwrap<Department[]>,
      invalidatesTags: ["Departments", "Staff"],
    }),
    deleteDepartment: build.mutation<Department[], string>({
      query: (id) => ({ url: `/hr/departments/${id}`, method: "DELETE" }),
      transformResponse: unwrap<Department[]>,
      invalidatesTags: ["Departments"],
    }),
    setContract: build.mutation<StaffMember, { staffId: string; body: ContractInput }>({
      query: ({ staffId, body }) => ({ url: `/hr/staff/${staffId}/contract`, method: "PUT", body }),
      transformResponse: unwrap<StaffMember>,
      invalidatesTags: ["Departments", "Staff"],
    }),
    getEndingContracts: build.query<{ today: string; within: number; contracts: EndingContract[] }, number | void>({
      query: (within) => `/hr/contracts/ending?within=${within ?? 60}`,
      transformResponse: unwrap<{ today: string; within: number; contracts: EndingContract[] }>,
      providesTags: ["Staff"],
    }),
  }),
});

export const {
  useGetDepartmentsQuery,
  useCreateDepartmentMutation,
  useUpdateDepartmentMutation,
  useDeleteDepartmentMutation,
  useSetContractMutation,
  useGetEndingContractsQuery,
} = hrApi;

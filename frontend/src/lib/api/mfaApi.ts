import { baseApi, type ApiSuccess } from "./baseApi";
import { userUpdated } from "@/lib/auth/authSlice";
import type { AuthUser } from "@/lib/auth/types";

export interface MfaStatus {
  enabled: boolean;
  required: boolean;
  schoolRequires: boolean;
  recoveryCodesLeft: number;
  withheld: string[];
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Mfa"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Second factor of the signed-in person (NFR 7.1). */
export const mfaApi = base.injectEndpoints({
  endpoints: (build) => ({
    getMfa: build.query<MfaStatus, void>({
      query: () => "/auth/mfa",
      transformResponse: unwrap<MfaStatus>,
      providesTags: ["Mfa"],
    }),
    startMfa: build.mutation<{ secret: string; otpauthUrl: string; account: string }, void>({
      query: () => ({ url: "/auth/mfa/setup", method: "POST" }),
      transformResponse: unwrap<{ secret: string; otpauthUrl: string; account: string }>,
    }),
    enableMfa: build.mutation<{ recoveryCodes: string[]; user: AuthUser }, string>({
      query: (code) => ({ url: "/auth/mfa/enable", method: "POST", body: { code } }),
      transformResponse: unwrap<{ recoveryCodes: string[]; user: AuthUser }>,
      invalidatesTags: ["Mfa"],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          dispatch(userUpdated((await queryFulfilled).data.user));
        } catch {
          // The form shows the error.
        }
      },
    }),
    disableMfa: build.mutation<{ user: AuthUser }, { password: string; code: string }>({
      query: (body) => ({ url: "/auth/mfa/disable", method: "POST", body }),
      transformResponse: unwrap<{ user: AuthUser }>,
      invalidatesTags: ["Mfa"],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          dispatch(userUpdated((await queryFulfilled).data.user));
        } catch {
          // The form shows the error.
        }
      },
    }),
    setMfaPolicy: build.mutation<{ required: boolean }, boolean>({
      query: (required) => ({ url: "/auth/mfa/policy", method: "PUT", body: { required } }),
      transformResponse: unwrap<{ required: boolean }>,
      invalidatesTags: ["Mfa"],
    }),
  }),
});

export const { useGetMfaQuery, useStartMfaMutation, useEnableMfaMutation, useDisableMfaMutation, useSetMfaPolicyMutation } = mfaApi;

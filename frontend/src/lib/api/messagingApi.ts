import { baseApi, type ApiSuccess } from "./baseApi";

export type PartyKind = "staff" | "parent" | "student" | "other";

export interface Contact {
  userId: string;
  name: string;
  kind: PartyKind;
  detail: string;
  students: { id: string; name: string }[];
}

export interface ThreadSummary {
  id: string;
  subject: string;
  student: { id: string; name: string } | null;
  with: { userId: string; name: string; kind: string };
  last: { senderName: string; preview: string; at: string; mine: boolean } | null;
  unread: number;
}

export interface ThreadView {
  id: string;
  subject: string;
  student: { id: string; name: string } | null;
  with: { userId: string; name: string; kind: string };
  messages: { id: string; senderName: string; mine: boolean; body: string; at: string }[];
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Messages"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Messaging (module "messaging"). */
export const messagingApi = base.injectEndpoints({
  endpoints: (build) => ({
    getContacts: build.query<Contact[], void>({
      query: () => "/messaging/contacts",
      transformResponse: unwrap<Contact[]>,
    }),
    getThreads: build.query<ThreadSummary[], void>({
      query: () => "/messaging/threads",
      transformResponse: unwrap<ThreadSummary[]>,
      providesTags: ["Messages"],
    }),
    getUnreadMessages: build.query<{ threads: number; messages: number }, void>({
      query: () => "/messaging/unread",
      transformResponse: unwrap<{ threads: number; messages: number }>,
      providesTags: ["Messages"],
    }),
    getThread: build.query<ThreadView, string>({
      query: (id) => `/messaging/threads/${id}`,
      transformResponse: unwrap<ThreadView>,
    }),
    startThread: build.mutation<ThreadView, { recipientUserId: string; subject: string; body: string; studentId?: string }>({
      query: (body) => ({ url: "/messaging/threads", method: "POST", body }),
      transformResponse: unwrap<ThreadView>,
      invalidatesTags: ["Messages"],
    }),
    sendMessage: build.mutation<ThreadView, { id: string; body: string }>({
      query: ({ id, body }) => ({ url: `/messaging/threads/${id}/messages`, method: "POST", body: { body } }),
      transformResponse: unwrap<ThreadView>,
      invalidatesTags: ["Messages"],
    }),
  }),
});

export const {
  useGetContactsQuery,
  useGetThreadsQuery,
  useGetUnreadMessagesQuery,
  useGetThreadQuery,
  useStartThreadMutation,
  useSendMessageMutation,
} = messagingApi;

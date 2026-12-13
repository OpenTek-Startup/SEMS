import { baseApi, type ApiSuccess } from "./baseApi";

export interface NotificationItem {
  id: string;
  category: string;
  categoryName: string;
  title: string;
  body: string;
  at: string;
  read: boolean;
}

export interface Broadcast {
  id: string;
  category: string;
  categoryName: string;
  audience: string;
  title: string;
  body: string;
  sentBy: string;
  at: string;
  recipients: number;
  sent: number;
  failed: number;
  inAppOnly: number;
}

export interface SendResult extends Broadcast {
  skipped: number;
  /** students nobody could be told about (absence alerts, fee reminders) */
  unreachable?: string[];
  /** message credits this send used and what is left (FR-PL-04) */
  credits?: { used: number; left: number; low: boolean };
}

export interface Delivery {
  recipient: string;
  student: string | null;
  status: "sent" | "failed" | "in_app";
  channel: string | null;
  address: string | null;
  attempts: { channel: string; ok: boolean; error: string | null }[];
}

/** The school's message credits (FR-PL-04). */
export interface Credits {
  balance: number;
  low: boolean;
  costs: Record<"whatsapp" | "sms" | "email", number>;
  movements: { id: string; kind: "opening" | "top_up" | "adjustment" | "usage"; amount: number; balanceAfter: number; reference: string | null; note: string | null; byName: string; createdAt: string }[];
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Bell", "Broadcasts"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Notifications (module "notifications"). */
export const notificationsApi = base.injectEndpoints({
  endpoints: (build) => ({
    getMyNotifications: build.query<{ unread: number; items: NotificationItem[] }, void>({
      query: () => "/notifications/mine",
      transformResponse: unwrap<{ unread: number; items: NotificationItem[] }>,
      providesTags: ["Bell"],
    }),
    markNotificationsRead: build.mutation<{ unread: number; items: NotificationItem[] }, string | null>({
      query: (id) => ({ url: id ? `/notifications/mine/${id}/read` : "/notifications/mine/read-all", method: "POST" }),
      transformResponse: unwrap<{ unread: number; items: NotificationItem[] }>,
      invalidatesTags: ["Bell"],
    }),
    getChannels: build.query<{ channels: { channel: string; configured: boolean }[] }, void>({
      query: () => "/notifications/channels",
      transformResponse: unwrap<{ channels: { channel: string; configured: boolean }[] }>,
    }),
    getCredits: build.query<Credits, void>({
      query: () => "/notifications/credits",
      transformResponse: unwrap<Credits>,
      providesTags: ["Broadcasts"],
    }),
    getBroadcasts: build.query<Broadcast[], void>({
      query: () => "/notifications/broadcasts",
      transformResponse: unwrap<Broadcast[]>,
      providesTags: ["Broadcasts"],
    }),
    getBroadcast: build.query<{ broadcast: Broadcast; deliveries: Delivery[] }, string>({
      query: (id) => `/notifications/broadcasts/${id}`,
      transformResponse: unwrap<{ broadcast: Broadcast; deliveries: Delivery[] }>,
    }),
    sendBroadcast: build.mutation<SendResult, { category: "emergency" | "general"; audience: string; title: string; body: string }>({
      query: (body) => ({ url: "/notifications/broadcasts", method: "POST", body }),
      transformResponse: unwrap<SendResult>,
      invalidatesTags: ["Broadcasts", "Bell"],
    }),
    sendAbsenceAlerts: build.mutation<SendResult, string>({
      query: (day) => ({ url: "/notifications/absence-alerts", method: "POST", body: { day } }),
      transformResponse: unwrap<SendResult>,
      invalidatesTags: ["Broadcasts", "Bell"],
    }),
    sendFeeReminders: build.mutation<SendResult, void>({
      query: () => ({ url: "/notifications/fee-reminders", method: "POST" }),
      transformResponse: unwrap<SendResult>,
      invalidatesTags: ["Broadcasts", "Bell"],
    }),
  }),
});

export const {
  useGetMyNotificationsQuery,
  useMarkNotificationsReadMutation,
  useGetChannelsQuery,
  useGetCreditsQuery,
  useGetBroadcastsQuery,
  useGetBroadcastQuery,
  useSendBroadcastMutation,
  useSendAbsenceAlertsMutation,
  useSendFeeRemindersMutation,
} = notificationsApi;

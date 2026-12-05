import { baseApi, type ApiSuccess } from "./baseApi";

export type EventCategory = "exam" | "holiday" | "meeting" | "sports" | "cultural" | "deadline" | "other";
export type Audience = "everyone" | "staff" | "parents" | "students";

export interface CalendarItem {
  id: string;
  /** event: added by the school; term: from the academic structure (read-only) */
  source: "event" | "term";
  title: string;
  category: EventCategory | "term";
  categoryName: string;
  audience: Audience;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  description: string | null;
  createdBy: string | null;
}

export interface CalendarRange {
  from: string;
  to: string;
  canManage: boolean;
  items: CalendarItem[];
}

export interface EventInput {
  title: string;
  category: EventCategory;
  audience: Audience;
  startDate: string;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  description: string | null;
}

const calendarBase = baseApi.enhanceEndpoints({ addTagTypes: ["Calendar"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** The school's master calendar (module "calendar"). */
export const calendarApi = calendarBase.injectEndpoints({
  endpoints: (build) => ({
    getCalendar: build.query<CalendarRange, { from: string; to: string }>({
      query: ({ from, to }) => `/calendar?from=${from}&to=${to}`,
      transformResponse: unwrap<CalendarRange>,
      providesTags: ["Calendar"],
    }),
    addEvent: build.mutation<CalendarItem, EventInput>({
      query: (body) => ({ url: "/calendar/events", method: "POST", body }),
      transformResponse: unwrap<CalendarItem>,
      invalidatesTags: ["Calendar"],
    }),
    updateEvent: build.mutation<CalendarItem, EventInput & { id: string }>({
      query: ({ id, ...body }) => ({ url: `/calendar/events/${id}`, method: "PUT", body }),
      transformResponse: unwrap<CalendarItem>,
      invalidatesTags: ["Calendar"],
    }),
    removeEvent: build.mutation<{ removed: true }, string>({
      query: (id) => ({ url: `/calendar/events/${id}`, method: "DELETE" }),
      transformResponse: unwrap<{ removed: true }>,
      invalidatesTags: ["Calendar"],
    }),
  }),
});

export const { useGetCalendarQuery, useAddEventMutation, useUpdateEventMutation, useRemoveEventMutation } = calendarApi;

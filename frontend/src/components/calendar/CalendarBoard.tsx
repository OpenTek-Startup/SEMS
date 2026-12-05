"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useAddEventMutation,
  useGetCalendarQuery,
  useRemoveEventMutation,
  useUpdateEventMutation,
  type Audience,
  type CalendarItem,
  type EventCategory,
  type EventInput,
} from "@/lib/api/calendarApi";
import { useActiveModules } from "@/lib/modules/useModules";
import { Field, Notice, dangerButton, formatDay, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

const CATEGORIES: { value: EventCategory; label: string }[] = [
  { value: "exam", label: "Exams" },
  { value: "holiday", label: "Holiday" },
  { value: "meeting", label: "Meeting" },
  { value: "sports", label: "Sports" },
  { value: "cultural", label: "Cultural" },
  { value: "deadline", label: "Deadline" },
  { value: "other", label: "Other" },
];

const AUDIENCES: { value: Audience; label: string }[] = [
  { value: "everyone", label: "Everyone" },
  { value: "staff", label: "Staff only" },
  { value: "parents", label: "Parents (and staff)" },
  { value: "students", label: "Students (and staff)" },
];

/** Colour of each kind of event, on the grid and in the list. */
const TONE: Record<CalendarItem["category"], string> = {
  term: "bg-ground text-muted",
  exam: "bg-err-bg text-err",
  holiday: "bg-ok-bg text-ok",
  meeting: "bg-brand-tint text-brand",
  sports: "bg-warn-bg text-warn",
  cultural: "bg-warn-bg text-warn",
  deadline: "bg-err-bg text-err",
  other: "bg-ground text-ink",
};

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
function todayIso(): string {
  const now = new Date();
  return iso(now.getFullYear(), now.getMonth(), now.getDate());
}
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The six weeks shown for a month, Monday first. */
function monthGrid(year: number, month: number): string[] {
  const first = iso(year, month, 1);
  const weekday = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const start = addDays(first, -weekday);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

function when(e: CalendarItem): string {
  const dates = e.startDate === e.endDate ? formatDay(e.startDate) : `${formatDay(e.startDate)} – ${formatDay(e.endDate)}`;
  const time = e.startTime ? ` · ${e.startTime}${e.endTime ? `–${e.endTime}` : ""}` : "";
  return dates + time;
}

/**
 * /calendar — the school's master calendar (module "calendar", SRS FR-CM-04):
 * a month grid and the list of the month's events. Term dates come from the
 * academic structure. Whoever manages the calendar adds, edits and removes
 * events; a parent only sees the events meant for parents and for everyone.
 */
export default function CalendarBoard() {
  const modules = useActiveModules();
  const active = modules.codes.has("calendar");
  const today = todayIso();
  const [month, setMonth] = useState(() => ({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 }));
  const grid = monthGrid(month.year, month.month);
  const calendar = useGetCalendarQuery({ from: grid[0], to: grid[41] }, { skip: !active });
  const [selected, setSelected] = useState<CalendarItem | null>(null);
  const [adding, setAdding] = useState<string | null>(null);

  const monthName = new Date(Date.UTC(month.year, month.month, 1)).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  const move = (delta: number) => {
    setSelected(null);
    setMonth((m) => {
      const total = m.year * 12 + m.month + delta;
      return { year: Math.floor(total / 12), month: total % 12 };
    });
  };
  const items = calendar.data?.items ?? [];
  const canManage = calendar.data?.canManage ?? false;
  const monthPrefix = iso(month.year, month.month, 1).slice(0, 7);
  const inMonth = items.filter((e) => e.startDate.slice(0, 7) <= monthPrefix && monthPrefix <= e.endDate.slice(0, 7));

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
        <p className="text-sm text-muted">Overview</p>
        <h1 className="mt-1 text-[28px] leading-tight font-semibold">Calendar</h1>
        {!modules.isLoading && !active ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            The Calendar module is not active for your school.
          </p>
        ) : calendar.error ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {apiErrorMessage(calendar.error)}
          </p>
        ) : (
          <div className="mt-5 grid gap-6 lg:grid-cols-[1fr_340px]">
            <section>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => move(-1)} className={smallButton} aria-label="Previous month">
                    ‹
                  </button>
                  <h2 className="w-48 text-center text-lg font-semibold">{monthName}</h2>
                  <button type="button" onClick={() => move(1)} className={smallButton} aria-label="Next month">
                    ›
                  </button>
                  <button
                    type="button"
                    onClick={() => setMonth({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 })}
                    className={smallButton}
                  >
                    Today
                  </button>
                </div>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(null);
                      setAdding(today.slice(0, 7) === monthPrefix ? today : `${monthPrefix}-01`);
                    }}
                    className={smallPrimaryButton}
                  >
                    Add an event
                  </button>
                )}
              </div>
              <div className="mt-3 overflow-hidden rounded-xl border border-line bg-white">
                <div className="grid grid-cols-7 bg-ground text-center text-xs font-medium uppercase tracking-wide text-muted">
                  {WEEK.map((d) => (
                    <div key={d} className="py-2">
                      {d}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7">
                  {grid.map((day) => {
                    const own = day.slice(0, 7) === monthPrefix;
                    const events = items.filter((e) => e.startDate <= day && day <= e.endDate);
                    return (
                      <div
                        key={day}
                        className={`min-h-24 border-t border-l border-line p-1.5 text-xs first:border-l-0 [&:nth-child(7n+1)]:border-l-0 ${own ? "" : "bg-ground/50 text-muted"}`}
                      >
                        <div className="flex items-center justify-between">
                          <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full ${day === today ? "bg-brand font-semibold text-white" : ""}`}>
                            {Number(day.slice(8))}
                          </span>
                          {canManage && own && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelected(null);
                                setAdding(day);
                              }}
                              aria-label={`Add an event on ${day}`}
                              className="h-6 w-6 rounded text-muted hover:bg-ground hover:text-ink"
                            >
                              +
                            </button>
                          )}
                        </div>
                        <ul className="mt-1 space-y-0.5">
                          {events.slice(0, 3).map((e) => (
                            <li key={`${e.source}:${e.id}`}>
                              <button
                                type="button"
                                onClick={() => {
                                  setAdding(null);
                                  setSelected(e);
                                }}
                                title={e.title}
                                className={`block w-full truncate rounded px-1 py-0.5 text-left ${TONE[e.category]}`}
                              >
                                {e.startTime && e.startDate === day ? `${e.startTime} ` : ""}
                                {e.title}
                              </button>
                            </li>
                          ))}
                          {events.length > 3 && <li className="px-1 text-muted">+{events.length - 3} more</li>}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            <aside className="space-y-4">
              {adding && <EventForm key={`new:${adding}`} day={adding} onDone={() => setAdding(null)} />}
              {selected && !adding && (
                <EventPanel key={`${selected.source}:${selected.id}`} event={selected} canManage={canManage} onClose={() => setSelected(null)} />
              )}
              <div className="rounded-xl border border-line bg-white p-4">
                <p className="font-semibold">This month</p>
                {calendar.isLoading ? (
                  <p className="mt-2 text-sm text-muted">Loading…</p>
                ) : inMonth.length === 0 ? (
                  <p className="mt-2 text-sm text-muted">Nothing planned.</p>
                ) : (
                  <ul className="mt-2 divide-y divide-line text-sm">
                    {inMonth.map((e) => (
                      <li key={`${e.source}:${e.id}`}>
                        <button
                          type="button"
                          onClick={() => {
                            setAdding(null);
                            setSelected(e);
                          }}
                          className="block w-full py-2 text-left hover:bg-ground"
                        >
                          <span className={`mr-2 rounded px-1.5 py-0.5 text-xs font-medium ${TONE[e.category]}`}>{e.categoryName}</span>
                          <span className="font-medium">{e.title}</span>
                          <span className="block text-xs text-muted">{when(e)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}

function EventPanel({ event, canManage, onClose }: { event: CalendarItem; canManage: boolean; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const [remove, { isLoading }] = useRemoveEventMutation();
  const [message, setMessage] = useState<Message>(null);

  if (editing) return <EventForm event={event} day={event.startDate} onDone={onClose} />;

  async function drop() {
    setMessage(null);
    try {
      await remove(event.id).unwrap();
      onClose();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  const audience = AUDIENCES.find((a) => a.value === event.audience)?.label ?? event.audience;
  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${TONE[event.category]}`}>{event.categoryName}</span>
        <button type="button" onClick={onClose} aria-label="Close" className="text-muted hover:text-ink">
          ×
        </button>
      </div>
      <p className="mt-2 text-lg font-semibold">{event.title}</p>
      <p className="text-sm">{when(event)}</p>
      {event.location && <p className="text-sm text-muted">{event.location}</p>}
      {event.description && <p className="mt-2 whitespace-pre-line text-sm">{event.description}</p>}
      <p className="mt-2 text-xs text-muted">
        {event.source === "term" ? "From the academic structure" : `For: ${audience}${event.createdBy ? ` · added by ${event.createdBy}` : ""}`}
      </p>
      <Notice message={message} />
      {canManage && event.source === "event" && (
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={() => setEditing(true)} className={smallButton}>
            Edit
          </button>
          <button type="button" onClick={() => void drop()} disabled={isLoading} className={dangerButton}>
            Remove
          </button>
        </div>
      )}
    </div>
  );
}

function EventForm({ event, day, onDone }: { event?: CalendarItem; day: string; onDone: () => void }) {
  const [title, setTitle] = useState(event?.title ?? "");
  const [category, setCategory] = useState<EventCategory>(event && event.category !== "term" ? event.category : "meeting");
  const [audience, setAudience] = useState<Audience>(event?.audience ?? "everyone");
  const [startDate, setStart] = useState(event?.startDate ?? day);
  const [endDate, setEnd] = useState(event && event.endDate !== event.startDate ? event.endDate : "");
  const [startTime, setStartTime] = useState(event?.startTime ?? "");
  const [endTime, setEndTime] = useState(event?.endTime ?? "");
  const [location, setLocation] = useState(event?.location ?? "");
  const [description, setDescription] = useState(event?.description ?? "");
  const [message, setMessage] = useState<Message>(null);
  const [add, { isLoading: adding }] = useAddEventMutation();
  const [update, { isLoading: saving }] = useUpdateEventMutation();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const body: EventInput = {
      title,
      category,
      audience,
      startDate,
      endDate: endDate || null,
      startTime: startTime || null,
      endTime: endTime || null,
      location: location || null,
      description: description || null,
    };
    try {
      if (event) await update({ id: event.id, ...body }).unwrap();
      else await add(body).unwrap();
      onDone();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="rounded-xl border border-line bg-white p-4">
      <p className="font-semibold">{event ? "Edit the event" : "Add an event"}</p>
      <div className="mt-3 space-y-3">
        <Field label="Title" value={title} onChange={setTitle} width="w-full" placeholder="Parent-teacher meeting" />
        <div className="flex gap-3">
          <label className="block flex-1 text-xs font-medium text-muted">
            Kind
            <select value={category} onChange={(e) => setCategory(e.target.value as EventCategory)} className={inputClass}>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block flex-1 text-xs font-medium text-muted">
            For
            <select value={audience} onChange={(e) => setAudience(e.target.value as Audience)} className={inputClass}>
              {AUDIENCES.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex gap-3">
          <Field label="From" type="date" value={startDate} onChange={setStart} width="flex-1" />
          <Field label="To (optional)" type="date" value={endDate} onChange={setEnd} width="flex-1" required={false} />
        </div>
        {(!endDate || endDate === startDate) && (
          <div className="flex gap-3">
            <label className="block flex-1 text-xs font-medium text-muted">
              Starts at
              <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={inputClass} />
            </label>
            <label className="block flex-1 text-xs font-medium text-muted">
              Ends at
              <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className={inputClass} />
            </label>
          </div>
        )}
        <Field label="Place (optional)" value={location} onChange={setLocation} width="w-full" required={false} />
        <label className="block text-xs font-medium text-muted">
          Details (optional)
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
            rows={3}
            className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
        </label>
      </div>
      <Notice message={message} />
      <div className="mt-3 flex gap-2">
        <button type="submit" disabled={adding || saving} className={smallPrimaryButton}>
          {adding || saving ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onDone} className={smallButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

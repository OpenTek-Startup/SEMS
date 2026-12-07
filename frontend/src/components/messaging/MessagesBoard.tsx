"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useGetContactsQuery,
  useGetThreadQuery,
  useGetThreadsQuery,
  useSendMessageMutation,
  useStartThreadMutation,
  type ThreadSummary,
} from "@/lib/api/messagingApi";
import { useActiveModules } from "@/lib/modules/useModules";
import { Notice, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";
const areaClass = "mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink";

const KIND: Record<string, string> = { staff: "Staff", parent: "Parent", student: "Student" };

/** "14:05" today, "Mon 14:05" this week, "3 Dec" otherwise. */
function when(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return time;
  if (now.getTime() - d.getTime() < 6 * 86_400_000) return `${d.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/**
 * /messages — conversations between teachers, parents and staff (module
 * "messaging", SRS FR-CM-01 and FR-CM-02). The list of people one may write
 * to comes from the server, which applies the communication firewall: a
 * parent sees only their children's teachers, never an administrator.
 * Open conversations refresh every few seconds.
 */
export default function MessagesBoard() {
  const modules = useActiveModules();
  const threads = useGetThreadsQuery(undefined, { pollingInterval: 15_000 });
  const [open, setOpen] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);

  if (!modules.isLoading && !modules.codes.has("messaging")) {
    return (
      <main className="mx-auto w-full max-w-7xl px-6 py-8">
        <h1 className="text-[28px] font-semibold">Messages</h1>
        <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
          The Messaging module is not active for your school.
        </p>
      </main>
    );
  }

  const list = threads.data ?? [];
  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
        <p className="text-sm text-muted">Overview</p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[28px] leading-tight font-semibold">Messages</h1>
          <button
            type="button"
            onClick={() => {
              setWriting(true);
              setOpen(null);
            }}
            className={smallPrimaryButton}
          >
            New conversation
          </button>
        </div>
        <div className="mt-5 grid min-h-[60vh] gap-4 lg:grid-cols-[340px_1fr]">
          <section aria-label="Conversations" className="overflow-hidden rounded-xl border border-line bg-white">
            {threads.isLoading ? (
              <p className="p-4 text-sm text-muted">Loading…</p>
            ) : threads.error ? (
              <p role="alert" className="p-4 text-sm text-warn">
                {apiErrorMessage(threads.error)}
              </p>
            ) : list.length === 0 ? (
              <p className="p-4 text-sm text-muted">No conversation yet.</p>
            ) : (
              <ul>
                {list.map((t) => (
                  <ThreadRow
                    key={t.id}
                    thread={t}
                    active={t.id === open}
                    onOpen={() => {
                      setOpen(t.id);
                      setWriting(false);
                    }}
                  />
                ))}
              </ul>
            )}
          </section>
          <section className="rounded-xl border border-line bg-white">
            {writing ? (
              <NewConversation
                onStarted={(id) => {
                  setWriting(false);
                  setOpen(id);
                }}
                onCancel={() => setWriting(false)}
              />
            ) : open ? (
              <Conversation key={open} id={open} />
            ) : (
              <p className="p-6 text-sm text-muted">Choose a conversation, or start a new one.</p>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}

function ThreadRow({ thread, active, onOpen }: { thread: ThreadSummary; active: boolean; onOpen: () => void }) {
  return (
    <li className="border-b border-line last:border-b-0">
      <button type="button" onClick={onOpen} className={`block w-full px-4 py-3 text-left ${active ? "bg-brand-tint" : "hover:bg-ground"}`}>
        <span className="flex items-baseline justify-between gap-2">
          <span className={`truncate text-sm ${thread.unread > 0 ? "font-semibold" : "font-medium"}`}>{thread.with.name}</span>
          {thread.last && <span className="shrink-0 text-xs text-muted">{when(thread.last.at)}</span>}
        </span>
        <span className="block truncate text-xs text-muted">
          {thread.subject}
          {thread.student && ` · ${thread.student.name}`}
        </span>
        <span className="mt-0.5 flex items-center justify-between gap-2">
          <span className="truncate text-xs text-ink/70">
            {thread.last ? `${thread.last.mine ? "You: " : ""}${thread.last.preview}` : ""}
          </span>
          {thread.unread > 0 && <span className="shrink-0 rounded-full bg-brand px-1.5 py-0.5 text-[11px] font-semibold text-white">{thread.unread}</span>}
        </span>
      </button>
    </li>
  );
}

function Conversation({ id }: { id: string }) {
  const thread = useGetThreadQuery(id, { pollingInterval: 5_000 });
  const [send, sending] = useSendMessageMutation();
  const [text, setText] = useState("");
  const [message, setMessage] = useState<Message>(null);
  const end = useRef<HTMLDivElement>(null);
  const count = thread.data?.messages.length ?? 0;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [count]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await send({ id, body: text }).unwrap();
      setText("");
      void thread.refetch();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  if (thread.isLoading) return <p className="p-6 text-sm text-muted">Loading…</p>;
  if (thread.error || !thread.data) {
    return (
      <p role="alert" className="p-6 text-sm text-warn">
        {apiErrorMessage(thread.error)}
      </p>
    );
  }
  const t = thread.data;
  return (
    <div className="flex h-full max-h-[75vh] flex-col">
      <header className="border-b border-line px-5 py-3">
        <p className="font-semibold">{t.with.name}</p>
        <p className="text-xs text-muted">
          {KIND[t.with.kind] ?? ""} · {t.subject}
          {t.student && ` · about ${t.student.name}`}
        </p>
      </header>
      <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {t.messages.map((m) => (
          <div key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[80%] rounded-2xl px-4 py-2 text-sm ${m.mine ? "bg-brand text-white" : "bg-ground text-ink"}`}>
              <p className="whitespace-pre-wrap">{m.body}</p>
              <p className={`mt-1 text-[11px] ${m.mine ? "text-white/75" : "text-muted"}`}>
                {m.mine ? "You" : m.senderName} · {when(m.at)}
              </p>
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="border-t border-line p-3">
        <label className="sr-only" htmlFor="reply">
          Your reply
        </label>
        <textarea id="reply" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a reply…" className={areaClass} />
        <div className="mt-2 flex items-center justify-between gap-2">
          <Notice message={message} />
          <button type="submit" disabled={sending.isLoading || text.trim() === ""} className={smallPrimaryButton}>
            {sending.isLoading ? "Sending…" : "Send"}
          </button>
        </div>
      </form>
    </div>
  );
}

function NewConversation({ onStarted, onCancel }: { onStarted: (id: string) => void; onCancel: () => void }) {
  const contacts = useGetContactsQuery();
  const [start, starting] = useStartThreadMutation();
  const [to, setTo] = useState("");
  const [studentId, setStudentId] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [message, setMessage] = useState<Message>(null);
  const chosen = contacts.data?.find((c) => c.userId === to);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const made = await start({ recipientUserId: to, subject, body, ...(studentId ? { studentId } : {}) }).unwrap();
      onStarted(made.id);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  if (contacts.isLoading) return <p className="p-6 text-sm text-muted">Loading…</p>;
  if (contacts.error) {
    return (
      <p role="alert" className="p-6 text-sm text-warn">
        {apiErrorMessage(contacts.error)}
      </p>
    );
  }
  const list = contacts.data ?? [];
  return (
    <form onSubmit={submit} className="max-w-2xl space-y-4 p-6">
      <h2 className="text-lg font-semibold">New conversation</h2>
      {list.length === 0 ? (
        <p className="text-sm text-muted">There is nobody you can write to yet. Parents can write to the teachers of their children.</p>
      ) : (
        <>
          <label className="block text-xs font-medium text-muted">
            To
            <select
              required
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setStudentId("");
              }}
              className={inputClass}
            >
              <option value="">Choose a person…</option>
              {list.map((c) => (
                <option key={c.userId} value={c.userId}>
                  {c.name} — {c.detail}
                </option>
              ))}
            </select>
          </label>
          {chosen && chosen.students.length > 0 && (
            <label className="block text-xs font-medium text-muted">
              About
              <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className={inputClass}>
                <option value="">No particular student</option>
                {chosen.students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block text-xs font-medium text-muted">
            Subject
            <input required value={subject} maxLength={120} onChange={(e) => setSubject(e.target.value)} className={inputClass} />
          </label>
          <label className="block text-xs font-medium text-muted">
            Message
            <textarea required rows={6} value={body} onChange={(e) => setBody(e.target.value)} className={areaClass} />
          </label>
        </>
      )}
      <Notice message={message} />
      <div className="flex gap-2">
        {list.length > 0 && (
          <button type="submit" disabled={starting.isLoading} className={smallPrimaryButton}>
            {starting.isLoading ? "Sending…" : "Send"}
          </button>
        )}
        <button type="button" onClick={onCancel} className={smallButton}>
          Cancel
        </button>
      </div>
      <p className="text-xs text-muted">Parents and students cannot write to the school administration directly.</p>
    </form>
  );
}

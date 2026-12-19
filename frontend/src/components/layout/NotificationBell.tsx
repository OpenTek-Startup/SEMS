"use client";

import { useEffect, useRef, useState } from "react";
import { useGetMyNotificationsQuery, useMarkNotificationsReadMutation } from "@/lib/api/notificationsApi";

function ago(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

const DOT: Record<string, string> = { emergency: "bg-err", absence: "bg-warn", fee_reminder: "bg-brand", payment: "bg-ok", discipline: "bg-warn", general: "bg-muted" };

/** The bell in the top bar (SRS 6.1): the person's notifications, checked every minute. */
export default function NotificationBell() {
  const bell = useGetMyNotificationsQuery(undefined, { pollingInterval: 60_000 });
  const [markRead] = useMarkNotificationsReadMutation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const unread = bell.data?.unread ?? 0;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        className="relative flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-ground hover:text-ink"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] rounded-full bg-err px-1 text-center text-[10px] leading-[18px] font-semibold text-white ring-2 ring-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <p className="text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <button type="button" onClick={() => void markRead(null)} className="text-xs font-medium text-brand hover:underline">
                Mark all read
              </button>
            )}
          </div>
          <ul className="max-h-[60vh] overflow-y-auto">
            {(bell.data?.items ?? []).length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">Nothing yet.</li>}
            {(bell.data?.items ?? []).map((n) => (
              <li key={n.id} className="border-b border-line last:border-b-0">
                <button
                  type="button"
                  onClick={() => {
                    if (!n.read) void markRead(n.id);
                  }}
                  className={`block w-full px-4 py-3 text-left hover:bg-ground ${n.read ? "" : "bg-brand-tint/40"}`}
                >
                  <span className="flex items-center gap-2 text-xs text-muted">
                    <span className={`h-2 w-2 rounded-full ${DOT[n.category] ?? "bg-muted"}`} aria-hidden="true" />
                    {n.categoryName} · {ago(n.at)}
                  </span>
                  <span className={`mt-0.5 block text-sm ${n.read ? "" : "font-semibold"}`}>{n.title}</span>
                  <span className="mt-0.5 block text-xs text-ink/75">{n.body}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

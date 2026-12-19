"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { useGetStudentsQuery } from "@/lib/api/studentsApi";

/** The value of `value`, settled for `ms` (one request when typing stops). */
function useDebounced<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * The search box of the top bar (mockups 04 to 11): type two letters of a
 * name or a matricule, pick a student, and their page opens. Arrow keys
 * move through the list, Enter opens, Escape closes.
 */
export default function GlobalSearch() {
  const router = useRouter();
  const listId = useId();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const query = useDebounced(text.trim());
  const found = useGetStudentsQuery({ search: query }, { skip: query.length < 2 });
  const results = query.length < 2 ? [] : (found.data ?? []).slice(0, 8);
  const show = open && text.trim().length >= 2;

  function go(id: string) {
    setOpen(false);
    setText("");
    router.push(`/students/${id}`);
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      setOpen(false);
      return;
    }
    if (!show || results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((active + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((active - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(results[Math.min(active, results.length - 1)].id);
    }
  }

  return (
    <div className="relative w-full max-w-md">
      <div className="flex h-9 items-center gap-2 rounded-md border border-line bg-ground px-3 focus-within:border-brand focus-within:bg-white focus-within:ring-2 focus-within:ring-brand/20">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-muted" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-4-4" />
        </svg>
        <input
          type="search"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKey}
          placeholder="Search a student by name or matricule"
          aria-label="Search a student"
          role="combobox"
          aria-expanded={show}
          aria-controls={listId}
          aria-autocomplete="list"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </div>
      {show && (
        <div id={listId} role="listbox" className="absolute top-11 right-0 left-0 z-30 overflow-hidden rounded-lg border border-line bg-white shadow-lg">
          {found.isFetching && results.length === 0 ? (
            <p className="px-3 py-2.5 text-sm text-muted">Searching…</p>
          ) : results.length === 0 ? (
            <p className="px-3 py-2.5 text-sm text-muted">No student matches “{text.trim()}”.</p>
          ) : (
            results.map((s, i) => (
              <button
                key={s.id}
                type="button"
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => go(s.id)}
                onMouseEnter={() => setActive(i)}
                className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${i === active ? "bg-brand-tint" : ""}`}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{s.fullName}</span>
                  <span className="block font-mono text-xs text-muted">{s.matricule}</span>
                </span>
                <span className="shrink-0 text-xs text-muted">{s.current?.label ?? (s.status === "active" ? "No class" : "Left")}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

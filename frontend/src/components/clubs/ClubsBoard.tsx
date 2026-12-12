"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  CLUB_KINDS,
  CLUB_ROLES,
  KIND_LABEL,
  ROLE_LABEL,
  useCreateClubMutation,
  useGetClubQuery,
  useGetClubsQuery,
  useJoinClubMutation,
  useLeaveClubMutation,
  useSetClubOpenMutation,
  useSetClubRoleMutation,
  useUpdateClubMutation,
  type Club,
  type ClubDetail,
  type ClubInput,
  type ClubKind,
  type ClubRole,
} from "@/lib/api/clubsApi";
import { useGetStaffQuery } from "@/lib/api/staffApi";
import { useGetStudentsQuery } from "@/lib/api/studentsApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { Badge, Notice, dangerButton, formatDay, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";
const labelClass = "block text-xs font-medium text-muted";

/**
 * /clubs — clubs, teams and societies (module "clubs", SRS FR-ST-04).
 * The administrator creates each club and names a staff patron; the patron
 * (or the administrator) adds students, gives the roles (one captain, one
 * president… at a time) and records who leaves and why. Past members stay on
 * record.
 */
export default function ClubsBoard() {
  const modules = useActiveModules();
  const canSee = useCan(PERMISSIONS.clubsView);
  const canManage = useCan(PERMISSIONS.clubsManage);
  const params = useSearchParams();
  const router = useRouter();
  const selected = params.get("club");
  const [showClosed, setShowClosed] = useState(false);
  const [creating, setCreating] = useState(false);
  const on = canSee && modules.codes.has("clubs");
  const clubs = useGetClubsQuery(showClosed, { skip: !on });

  let blocked: string | null = null;
  if (!canSee) blocked = "You do not have permission to see clubs and teams.";
  else if (!modules.isLoading && !modules.codes.has("clubs")) blocked = "The Clubs & teams module is not active for your school.";

  const select = (id: string | null) => router.replace(id ? `/clubs?club=${id}` : "/clubs");

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Clubs &amp; teams</h1>
            <p className="mt-1 text-sm text-muted">Clubs, sports teams and societies, their patrons and members.</p>
          </div>
          {on && canManage && !creating && (
            <button type="button" className={smallPrimaryButton} onClick={() => setCreating(true)}>
              New club or team
            </button>
          )}
        </div>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : (
          <>
            {creating && (
              <ClubForm
                onDone={(id) => {
                  setCreating(false);
                  if (id) select(id);
                }}
              />
            )}
            <div className="mt-6 grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
              <section aria-label="Clubs" className="rounded-xl border border-line bg-white p-4">
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
                  Show closed clubs
                </label>
                {clubs.isLoading && <p className="mt-3 text-sm text-muted">Loading…</p>}
                {clubs.error && (
                  <p role="alert" className="mt-3 text-sm text-err">
                    {apiErrorMessage(clubs.error)}
                  </p>
                )}
                {clubs.data && clubs.data.length === 0 && <p className="mt-3 text-sm text-muted">No club yet.</p>}
                <ul className="mt-3 space-y-1">
                  {(clubs.data ?? []).map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => select(c.id)}
                        className={`w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-ground ${selected === c.id ? "bg-brand-tint" : ""}`}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="font-medium">{c.name}</span>
                          <Badge tone={c.active ? "brand" : "muted"}>{c.active ? KIND_LABEL[c.kind] : "Closed"}</Badge>
                        </span>
                        <span className="block text-xs text-muted">
                          {c.members}
                          {c.capacity !== null ? ` / ${c.capacity}` : ""} member{c.members === 1 ? "" : "s"}
                          {c.patron && ` · ${c.patron.name}`}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
              <div className="min-w-0">
                {selected ? (
                  <ClubPanel key={selected} id={selected} />
                ) : (
                  <p className="rounded-xl border border-dashed border-line p-6 text-sm text-muted">Choose a club to see its members.</p>
                )}
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function ClubForm({ club, onDone }: { club?: Club; onDone: (id: string | null) => void }) {
  const staff = useGetStaffQuery({ status: "active" });
  const [create, creating] = useCreateClubMutation();
  const [update, updating] = useUpdateClubMutation();
  const [form, setForm] = useState({
    name: club?.name ?? "",
    kind: (club?.kind ?? "club") as ClubKind,
    description: club?.description ?? "",
    meets: club?.meets ?? "",
    capacity: club?.capacity ? String(club.capacity) : "",
    patronId: club?.patron?.id ?? "",
  });
  const [message, setMessage] = useState<Message>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body: ClubInput = {
      name: form.name.trim(),
      kind: form.kind,
      description: form.description.trim() || null,
      meets: form.meets.trim() || null,
      capacity: form.capacity ? Number(form.capacity) : null,
      patronId: form.patronId || null,
    };
    try {
      const r = club ? await update({ id: club.id, body }).unwrap() : await create(body).unwrap();
      onDone(r.club.id);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 rounded-xl border border-line bg-white p-5">
      <h2 className="text-base font-semibold">{club ? `Change ${club.name}` : "New club or team"}</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className={labelClass}>
          Name
          <input className={inputClass} required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className={labelClass}>
          Kind
          <select className={inputClass} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as ClubKind })}>
            {CLUB_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          Patron (staff in charge)
          <select className={inputClass} value={form.patronId} onChange={(e) => setForm({ ...form, patronId: e.target.value })}>
            <option value="">None</option>
            {(staff.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          Meets
          <input className={inputClass} maxLength={80} placeholder="Wednesdays 15:00, field" value={form.meets} onChange={(e) => setForm({ ...form, meets: e.target.value })} />
        </label>
        <label className={labelClass}>
          Places (empty: no limit)
          <input className={inputClass} type="number" min={1} max={1000} value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
        </label>
        <label className={`${labelClass} sm:col-span-3`}>
          Description
          <input className={inputClass} maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </label>
      </div>
      <div className="mt-4 flex gap-2">
        <button type="submit" className={smallPrimaryButton} disabled={creating.isLoading || updating.isLoading}>
          {club ? "Save" : "Create"}
        </button>
        <button type="button" className={smallButton} onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
      <Notice message={message} />
    </form>
  );
}

function ClubPanel({ id }: { id: string }) {
  const canManage = useCan(PERMISSIONS.clubsManage);
  const detail = useGetClubQuery(id);
  const [setOpen, opening] = useSetClubOpenMutation();
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const d = detail.data;

  if (detail.error) {
    return (
      <p role="alert" className="rounded-xl border border-line bg-white p-5 text-sm text-err">
        {apiErrorMessage(detail.error)}
      </p>
    );
  }
  if (!d) return <p className="text-sm text-muted">Loading…</p>;
  const c = d.club;

  async function toggle() {
    const closing = c.active;
    if (closing && !window.confirm(`Close ${c.name}? Its members stay on record; no one can join until it reopens.`)) return;
    try {
      await setOpen({ id: c.id, open: !closing }).unwrap();
      setMessage({ kind: "ok", text: closing ? `${c.name} closed.` : `${c.name} reopened.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <section aria-labelledby="club-title" className="space-y-4">
      <div className="rounded-xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="club-title" className="text-xl font-semibold">
              {c.name} <Badge tone={c.active ? "brand" : "muted"}>{c.active ? KIND_LABEL[c.kind] : "Closed"}</Badge>
            </h2>
            {c.description && <p className="mt-1 text-sm">{c.description}</p>}
            <p className="mt-1 text-sm text-muted">
              Patron: {c.patron?.name ?? "none"}
              {c.meets && ` · Meets ${c.meets}`} · {c.members}
              {c.capacity !== null ? ` of ${c.capacity} places` : " members"}
            </p>
          </div>
          {canManage && (
            <div className="flex gap-2">
              {!editing && (
                <button type="button" className={smallButton} onClick={() => setEditing(true)}>
                  Change
                </button>
              )}
              <button type="button" className={c.active ? dangerButton : smallButton} onClick={toggle} disabled={opening.isLoading}>
                {c.active ? "Close" : "Reopen"}
              </button>
            </div>
          )}
        </div>
        {editing && <ClubForm club={c} onDone={() => setEditing(false)} />}
        <Notice message={message} />
      </div>
      {d.canRun && c.active && <AddMembers detail={d} />}
      <Members detail={d} />
    </section>
  );
}

function AddMembers({ detail }: { detail: ClubDetail }) {
  const [search, setSearch] = useState("");
  const students = useGetStudentsQuery({ search, status: "active" }, { skip: search.trim().length < 2 });
  const [join, joining] = useJoinClubMutation();
  const [message, setMessage] = useState<Message>(null);
  const inClub = new Set(detail.members.map((m) => m.student.id));
  const full = detail.club.capacity !== null && detail.club.members >= detail.club.capacity;

  async function add(studentId: string, name: string) {
    try {
      await join({ id: detail.club.id, studentIds: [studentId] }).unwrap();
      setMessage({ kind: "ok", text: `${name} joined ${detail.club.name}.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="rounded-xl border border-line bg-white p-5">
      <h3 className="text-base font-semibold">Add members</h3>
      {full ? (
        <p className="mt-2 text-sm text-muted">Every place is taken. Raise the number of places or wait for someone to leave.</p>
      ) : (
        <>
          <label className={`${labelClass} mt-2 max-w-sm`}>
            Find a student (name or matricule)
            <input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          {search.trim().length >= 2 && (
            <ul className="mt-2 divide-y divide-line text-sm">
              {(students.data ?? []).slice(0, 8).map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                  <span>
                    {s.fullName} <span className="text-xs text-muted">{s.matricule}{s.current ? ` · ${s.current.label}` : ""}</span>
                  </span>
                  {inClub.has(s.id) ? (
                    <span className="text-xs text-muted">Already a member</span>
                  ) : (
                    <button type="button" className={smallButton} disabled={joining.isLoading} onClick={() => add(s.id, s.fullName)}>
                      Add
                    </button>
                  )}
                </li>
              ))}
              {students.data && students.data.length === 0 && <li className="py-2 text-muted">No student found.</li>}
            </ul>
          )}
        </>
      )}
      <Notice message={message} />
    </div>
  );
}

function Members({ detail }: { detail: ClubDetail }) {
  const [setRole] = useSetClubRoleMutation();
  const [leave] = useLeaveClubMutation();
  const [message, setMessage] = useState<Message>(null);
  const runs = detail.canRun && detail.club.active;

  async function changeRole(studentId: string, role: ClubRole) {
    try {
      await setRole({ id: detail.club.id, studentId, role }).unwrap();
      setMessage(null);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function remove(studentId: string, name: string) {
    const reason = window.prompt(`Why is ${name} leaving ${detail.club.name}? (optional)`);
    if (reason === null) return;
    try {
      await leave({ id: detail.club.id, studentId, reason: reason.trim() || undefined }).unwrap();
      setMessage({ kind: "ok", text: `${name} left ${detail.club.name}. The membership stays on record.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="rounded-xl border border-line bg-white p-5">
      <h3 className="text-base font-semibold">Members</h3>
      {detail.members.length === 0 ? (
        <p className="mt-2 text-sm text-muted">No member yet.</p>
      ) : (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-1 font-medium">Student</th>
              <th className="py-1 font-medium">Role</th>
              <th className="py-1 font-medium">Since</th>
              {runs && <th className="py-1" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {detail.members.map((m) => (
              <tr key={m.student.id}>
                <td className="py-2">
                  <Link href={`/students/${m.student.id}`} className="text-brand hover:underline">
                    {m.student.fullName}
                  </Link>{" "}
                  <span className="text-xs text-muted">{m.student.matricule}</span>
                </td>
                <td className="py-2">
                  {runs ? (
                    <select
                      aria-label={`Role of ${m.student.fullName}`}
                      className="h-8 rounded-lg border border-line bg-white px-2 text-sm"
                      value={m.role}
                      onChange={(e) => changeRole(m.student.id, e.target.value as ClubRole)}
                    >
                      {CLUB_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    m.roleLabel
                  )}
                </td>
                <td className="py-2">{formatDay(m.joinedOn)}</td>
                {runs && (
                  <td className="py-2 text-right">
                    <button type="button" className={smallButton} onClick={() => remove(m.student.id, m.student.fullName)}>
                      Leaves
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {runs && <p className="mt-2 text-xs text-muted">Giving a captain&apos;s or officer&apos;s role to someone moves it from the member who held it.</p>}
      {detail.former.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium">Former members ({detail.former.length})</summary>
          <ul className="mt-2 space-y-1 text-sm">
            {detail.former.map((m, i) => (
              <li key={`${m.student.id}-${i}`}>
                {m.student.fullName} <span className="text-muted">({m.roleLabel})</span> · {formatDay(m.joinedOn)} to {m.leftOn ? formatDay(m.leftOn) : "—"}
                {m.leftReason && <span className="text-muted"> · {m.leftReason}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      <Notice message={message} />
    </div>
  );
}

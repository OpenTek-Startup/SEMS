"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useCreateRoleMutation,
  useDeleteRoleMutation,
  useGetPermissionCatalogueQuery,
  useGetRolesQuery,
  useUpdateRoleMutation,
  type SchoolRole,
} from "@/lib/api/usersApi";
import { useReveal } from "@/lib/ui/useReveal";
import { Notice, dangerButton, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";
const labelClass = "block text-xs font-medium text-muted";

/**
 * Roles of the school (SRS FR-ID-01). The four base roles are shown as they
 * are; custom roles (Bursar, Principal, Discipline Master…) are created from
 * the permissions of the modules the school uses, changed, and removed once
 * nobody holds them. Shown to holders of core.role.manage.
 */
export default function RolesPanel() {
  const roles = useGetRolesQuery();
  const [remove] = useDeleteRoleMutation();
  const [editing, setEditing] = useState<SchoolRole | "new" | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);

  async function drop(r: SchoolRole) {
    if (!window.confirm(`Remove the role ${r.name}?`)) return;
    try {
      await remove(r.id).unwrap();
      setMessage({ kind: "ok", text: `${r.name} removed.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <section aria-labelledby="roles-title" className="mt-8 rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="roles-title" className="text-lg font-semibold">
            Roles
          </h2>
          <p className="mt-1 text-sm text-muted">
            The four base roles are fixed. Create custom roles (Principal, Discipline Master, Librarian…) from the permissions of the modules your school uses.
          </p>
        </div>
        {editing === null && (
          <button type="button" className={smallPrimaryButton} onClick={() => setEditing("new")}>
            Create a role
          </button>
        )}
      </div>
      {editing !== null && (
        <RoleForm
          key={editing === "new" ? "new" : editing.id}
          role={editing === "new" ? null : editing}
          onDone={(text) => {
            setEditing(null);
            if (text) setMessage({ kind: "ok", text });
          }}
        />
      )}
      <Notice message={message} />
      {roles.error && (
        <p role="alert" className="mt-3 text-sm text-err">
          {apiErrorMessage(roles.error)}
        </p>
      )}
      <ul className="mt-4 divide-y divide-line">
        {(roles.data ?? []).map((r) => (
          <li key={r.id} className="py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-medium">
                  {r.name}{" "}
                  <span className="text-xs font-normal text-muted">
                    {r.isSystem ? "base role" : "custom role"} · {r.permissions.length} permission{r.permissions.length === 1 ? "" : "s"}
                    {r.users !== undefined && ` · held by ${r.users}`}
                  </span>
                </p>
                {r.description && <p className="text-sm text-muted">{r.description}</p>}
              </div>
              <div className="flex gap-2">
                <button type="button" className={smallButton} onClick={() => setOpen(open === r.id ? null : r.id)}>
                  {open === r.id ? "Hide permissions" : "Permissions"}
                </button>
                {!r.isSystem && (
                  <>
                    <button type="button" className={smallButton} onClick={() => setEditing(r)}>
                      Change
                    </button>
                    {r.users === 0 && (
                      <button type="button" className={dangerButton} onClick={() => void drop(r)}>
                        Remove
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
            {open === r.id && (
              <ul className="mt-2 flex flex-wrap gap-1">
                {r.permissions.map((code) => (
                  <li key={code} className="rounded bg-ground px-2 py-0.5 font-mono text-xs">
                    {code}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function RoleForm({ role, onDone }: { role: SchoolRole | null; onDone: (text: string | null) => void }) {
  const catalogue = useGetPermissionCatalogueQuery();
  const [create, creating] = useCreateRoleMutation();
  const [update, updating] = useUpdateRoleMutation();
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [picked, setPicked] = useState<Set<string>>(new Set(role?.permissions ?? []));
  const [message, setMessage] = useState<Message>(null);
  const reveal = useReveal<HTMLFormElement>();

  const toggle = (code: string) => {
    const next = new Set(picked);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setPicked(next);
  };
  const setGroup = (codes: string[], on: boolean) => {
    const next = new Set(picked);
    for (const c of codes) {
      if (on) next.add(c);
      else next.delete(c);
    }
    setPicked(next);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = { name: name.trim(), description: description.trim() || null, permissions: [...picked] };
    try {
      if (role) await update({ id: role.id, body }).unwrap();
      else await create(body).unwrap();
      onDone(role ? `${body.name} saved.` : `${body.name} created. Give it to people on their row above (Roles).`);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form ref={reveal} onSubmit={submit} className="mt-4 scroll-mt-4 rounded-lg border border-line p-4">
      <h3 className="font-semibold">{role ? `Change ${role.name}` : "Create a role"}</h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>
          Name
          <input className={inputClass} required maxLength={60} placeholder="Principal" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className={labelClass}>
          Description (optional)
          <input className={inputClass} maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
      </div>
      <p className="mt-4 text-xs font-medium text-muted">
        Permissions ({picked.size} chosen). You can only give permissions you hold yourself.
      </p>
      {catalogue.isLoading && <p className="mt-2 text-sm text-muted">Loading…</p>}
      {catalogue.error && (
        <p role="alert" className="mt-2 text-sm text-err">
          {apiErrorMessage(catalogue.error)}
        </p>
      )}
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {(catalogue.data ?? []).map((g) => {
          // Only what you hold can be given; "All of" ticks those.
          const codes = g.permissions.filter((p) => p.yours !== false).map((p) => p.code);
          const all = codes.length > 0 && codes.every((c) => picked.has(c));
          return (
            <fieldset key={g.module.code} className="rounded-lg border border-line p-3">
              <legend className="px-1 text-sm font-semibold">{g.module.name}</legend>
              <label className="flex items-center gap-2 text-xs text-muted">
                <input type="checkbox" checked={all} disabled={codes.length === 0} onChange={() => setGroup(codes, !all)} /> All of {g.module.name}
              </label>
              <ul className="mt-1 space-y-1">
                {g.permissions.map((p) => {
                  const notYours = p.yours === false;
                  // A permission you do not hold can be taken off a role, never put on it.
                  const locked = notYours && !picked.has(p.code);
                  return (
                    <li key={p.code}>
                      <label className={`flex items-start gap-2 text-sm ${locked ? "text-muted" : ""}`}>
                        <input type="checkbox" className="mt-1" checked={picked.has(p.code)} disabled={locked} onChange={() => toggle(p.code)} />
                        <span>
                          {p.description ?? p.code}
                          <span className="block font-mono text-xs text-muted">
                            {p.code}
                            {notYours && " · you do not hold this, so you cannot give it"}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          );
        })}
      </div>
      <div className="mt-4 flex gap-2">
        <button type="submit" className={smallPrimaryButton} disabled={creating.isLoading || updating.isLoading || picked.size === 0}>
          {role ? "Save" : "Create the role"}
        </button>
        <button type="button" className={smallButton} onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
      <Notice message={message} />
    </form>
  );
}

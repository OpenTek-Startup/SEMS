"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useAddGuardianMutation, useGetGuardiansQuery, useRemoveGuardianMutation } from "@/lib/api/portalApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { Notice, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

/**
 * Guardian accounts of a student (FR-ID-04): who can follow the child in the
 * parent portal. A new email gets a Parent account and a temporary password,
 * shown once here; an email that already has an account (a brother or sister
 * at the school) is just linked to this child too.
 */
export default function GuardianAccounts({ studentId, defaults }: { studentId: string; defaults?: { name: string | null; relationship: string | null } }) {
  const canSee = useCan(PERMISSIONS.studentView);
  const canManage = useCan(PERMISSIONS.guardianManage);
  const guardians = useGetGuardiansQuery(studentId, { skip: !canSee });
  const [add, adding] = useAddGuardianMutation();
  const [remove] = useRemoveGuardianMutation();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState(defaults?.name?.split(" ").slice(1).join(" ") ?? "");
  const [lastName, setLastName] = useState(defaults?.name?.split(" ")[0] ?? "");
  const [relationship, setRelationship] = useState(defaults?.relationship ?? "");
  const [message, setMessage] = useState<Message>(null);
  const [password, setPassword] = useState<{ email: string; value: string } | null>(null);

  if (!canSee) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setPassword(null);
    try {
      const r = await add({
        studentId,
        email: email.trim(),
        firstName: firstName.trim() || undefined,
        lastName: lastName.trim() || undefined,
        relationship: relationship.trim() || undefined,
      }).unwrap();
      setOpen(false);
      setEmail("");
      if (r.temporaryPassword) setPassword({ email: r.guardian.email, value: r.temporaryPassword });
      setMessage({
        kind: "ok",
        text: r.created
          ? `Account created for ${r.guardian.fullName} and linked.`
          : `${r.guardian.fullName} already had an account: now linked to this child too.`,
      });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function unlink(userId: string, name: string) {
    if (!window.confirm(`Unlink ${name}? They will no longer see this child. Their account stays.`)) return;
    try {
      await remove({ studentId, userId }).unwrap();
      setMessage({ kind: "ok", text: `${name} unlinked.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  const list = guardians.data ?? [];
  return (
    <section aria-labelledby="guardians-title" className="rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="guardians-title" className="text-lg font-semibold">
          Parent portal accounts
        </h3>
        {canManage && !open && (
          <button type="button" className={smallButton} onClick={() => setOpen(true)}>
            Link a parent…
          </button>
        )}
      </div>
      <p className="mt-0.5 text-sm text-muted">Parents and guardians who follow this child&apos;s published results, attendance and fees.</p>
      <Notice message={message} />
      {password && (
        <div role="status" className="mt-3 rounded-lg border border-brand/30 bg-brand-tint p-3 text-sm">
          Temporary password for <strong>{password.email}</strong>:{" "}
          <code className="rounded bg-white px-1.5 py-0.5 font-mono text-base">{password.value}</code>
          <p className="mt-1 text-xs text-muted">
            Give it to the parent now: it is shown only once. They choose their own password at first sign-in, with the school code of
            this school.
          </p>
        </div>
      )}

      {guardians.isLoading ? (
        <p className="mt-2 text-sm text-muted">Loading…</p>
      ) : list.length === 0 ? (
        <p className="mt-2 text-sm text-muted">No account linked yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line text-sm">
          {list.map((g) => (
            <li key={g.userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <span className="font-medium">{g.fullName}</span>
                {g.relationship && <span className="text-muted"> ({g.relationship})</span>}
                <span className="block text-xs text-muted">
                  {g.email}
                  {g.pending ? " · has not signed in yet" : ""}
                  {g.status !== "active" ? ` · ${g.status}` : ""}
                </span>
              </span>
              {canManage && (
                <button type="button" className={smallButton} onClick={() => void unlink(g.userId, g.fullName)}>
                  Unlink
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {open && (
        <form onSubmit={submit} className="mt-3 rounded-lg border border-line bg-ground p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-xs font-medium text-muted sm:col-span-2">
              Email of the parent
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={160} className={inputClass} />
            </label>
            <label className="block text-xs font-medium text-muted">
              First name
              <input value={firstName} onChange={(e) => setFirstName(e.target.value)} maxLength={80} className={inputClass} />
            </label>
            <label className="block text-xs font-medium text-muted">
              Last name
              <input value={lastName} onChange={(e) => setLastName(e.target.value)} maxLength={80} className={inputClass} />
            </label>
            <label className="block text-xs font-medium text-muted">
              Relationship
              <input value={relationship} onChange={(e) => setRelationship(e.target.value)} placeholder="Mother, Father…" maxLength={40} className={inputClass} />
            </label>
          </div>
          <p className="mt-2 text-xs text-muted">Names are needed only for a new account. An email already in the school is just linked.</p>
          <div className="mt-3 flex gap-2">
            <button type="submit" disabled={adding.isLoading} className={smallPrimaryButton}>
              {adding.isLoading ? "Linking…" : "Link the parent"}
            </button>
            <button type="button" className={smallButton} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

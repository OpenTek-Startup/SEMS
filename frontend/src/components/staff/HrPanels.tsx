"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  CONTRACT_LABEL,
  CONTRACT_TYPES,
  useCreateDepartmentMutation,
  useDeleteDepartmentMutation,
  useGetDepartmentsQuery,
  useAddCertificationMutation,
  useGetCertificationsQuery,
  useGetEndingContractsQuery,
  useGetExpiringCertificationsQuery,
  useRemoveCertificationMutation,
  useSetContractMutation,
  useUpdateDepartmentMutation,
  type ContractType,
  type Department,
} from "@/lib/api/hrApi";
import { useGetStaffQuery, type StaffMember } from "@/lib/api/staffApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useReveal } from "@/lib/ui/useReveal";
import { Notice, dangerButton, formatDay, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";
const labelClass = "block text-xs font-medium text-muted";

/** "Fixed term to 30 Jun 2027" — the contract in one line, for the staff table. */
export function contractSummary(m: StaffMember): string | null {
  if (!m.contract) return null;
  const label = CONTRACT_LABEL[m.contract.type as ContractType] ?? m.contract.type;
  return m.contract.end ? `${label} to ${formatDay(m.contract.end)}` : label;
}

/**
 * A staff member's department and contract (FR-HR-01). A permanent contract
 * has no end; every other type ends after it starts.
 */
export function ContractForm({ member, onDone }: { member: StaffMember; onDone: () => void }) {
  const departments = useGetDepartmentsQuery();
  const [save, saving] = useSetContractMutation();
  const [form, setForm] = useState({
    departmentId: member.departmentId ?? "",
    type: (member.contract?.type ?? "permanent") as ContractType,
    start: member.contract?.start ?? member.hireDate ?? "",
    end: member.contract?.end ?? "",
  });
  const [message, setMessage] = useState<Message>(null);
  const reveal = useReveal<HTMLFormElement>();
  const permanent = form.type === "permanent";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await save({
        staffId: member.id,
        body: { departmentId: form.departmentId || null, contractType: form.type, contractStart: form.start, contractEnd: permanent ? null : form.end || null },
      }).unwrap();
      onDone();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form ref={reveal} onSubmit={submit} className="mt-6 scroll-mt-4 rounded-xl border border-line bg-white p-5">
      <h2 className="font-semibold">Department and contract · {member.fullName}</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-4">
        <label className={labelClass}>
          Department
          <select className={inputClass} value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
            <option value="">None</option>
            {(departments.data ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          Contract
          <select className={inputClass} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as ContractType })}>
            {CONTRACT_TYPES.map((t) => (
              <option key={t} value={t}>
                {CONTRACT_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          Starts
          <input type="date" required className={inputClass} value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
        </label>
        <label className={labelClass}>
          Ends
          <input
            type="date"
            required={!permanent}
            disabled={permanent}
            className={inputClass}
            value={permanent ? "" : form.end}
            onChange={(e) => setForm({ ...form, end: e.target.value })}
          />
        </label>
      </div>
      {permanent && <p className="mt-2 text-xs text-muted">A permanent contract has no end date.</p>}
      <div className="mt-4 flex gap-2">
        <button type="submit" className={smallPrimaryButton} disabled={saving.isLoading}>
          {saving.isLoading ? "Saving…" : "Save"}
        </button>
        <button type="button" className={smallButton} onClick={onDone}>
          Cancel
        </button>
      </div>
      <Notice message={message} />
    </form>
  );
}

/** Contracts of active staff ending within 60 days, or already ended, and certifications expiring. */
export function EndingContracts() {
  const ending = useGetEndingContractsQuery(60);
  const certs = useGetExpiringCertificationsQuery(60).data ?? [];
  const list = ending.data?.contracts ?? [];
  if (!ending.data || (list.length === 0 && certs.length === 0)) return null;
  return (
    <section aria-labelledby="ending-title" className="mt-6 rounded-xl border border-warn/40 bg-warn-bg p-5">
      <h2 id="ending-title" className="font-semibold text-warn">
        Contracts to renew
      </h2>
      <p className="mt-1 text-sm">Active staff whose contract ends within {ending.data.within} days, or has already ended.</p>
      <ul className="mt-3 space-y-1 text-sm">
        {list.map((c) => (
          <li key={c.staff.id}>
            <strong>{c.staff.fullName}</strong> <span className="text-muted">({c.staff.position}{c.department ? `, ${c.department}` : ""})</span> ·{" "}
            {c.contractLabel} ·{" "}
            <span className={c.daysLeft < 0 ? "font-semibold text-err" : ""}>
              {c.daysLeft < 0
                ? `ended ${formatDay(c.contractEnd)} (${-c.daysLeft} day${c.daysLeft === -1 ? "" : "s"} ago)`
                : c.daysLeft === 0
                  ? "ends today"
                  : `ends ${formatDay(c.contractEnd)} (in ${c.daysLeft} day${c.daysLeft === 1 ? "" : "s"})`}
            </span>
          </li>
        ))}
      </ul>
      {certs.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-semibold">Certifications to renew</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {certs.map((c) => (
              <li key={c.id}>
                <strong>{c.staff.fullName}</strong> · {c.title} ·{" "}
                <span className={c.daysLeft < 0 ? "font-semibold text-err" : ""}>
                  {c.daysLeft < 0 ? `expired ${formatDay(c.expiresOn)}` : `expires ${formatDay(c.expiresOn)} (in ${c.daysLeft} day${c.daysLeft === 1 ? "" : "s"})`}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/**
 * Qualifications on a staff dossier (FR-ID-05): teaching diploma, first aid,
 * licence… with who issued them, when, and until when.
 */
export function CertificationsPanel({ member, onDone }: { member: StaffMember; onDone: () => void }) {
  const canEdit = useCan(PERMISSIONS.staffEdit);
  const certs = useGetCertificationsQuery(member.id);
  const [add, adding] = useAddCertificationMutation();
  const [remove] = useRemoveCertificationMutation();
  const [form, setForm] = useState({ title: "", issuer: "", reference: "", issuedOn: "", expiresOn: "" });
  const [message, setMessage] = useState<Message>(null);
  const reveal = useReveal<HTMLElement>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await add({
        staffId: member.id,
        body: { title: form.title, issuer: form.issuer, reference: form.reference.trim() || null, issuedOn: form.issuedOn, expiresOn: form.expiresOn || null },
      }).unwrap();
      setForm({ title: "", issuer: "", reference: "", issuedOn: "", expiresOn: "" });
      setMessage({ kind: "ok", text: "Certification added." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function drop(id: string, title: string) {
    if (!window.confirm(`Remove "${title}" from ${member.fullName}'s file?`)) return;
    try {
      await remove({ id, staffId: member.id }).unwrap();
      setMessage({ kind: "ok", text: `${title} removed.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <section ref={reveal} aria-label={`Certifications of ${member.fullName}`} className="mt-6 scroll-mt-4 rounded-xl border border-line bg-white p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Certifications · {member.fullName}</h2>
        <button type="button" className={smallButton} onClick={onDone}>
          Close
        </button>
      </div>
      {certs.data && certs.data.length === 0 && <p className="mt-2 text-sm text-muted">No certification recorded yet.</p>}
      {(certs.data ?? []).length > 0 && (
        <ul className="mt-3 divide-y divide-line text-sm">
          {certs.data!.map((c) => (
            <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <span>
                <strong>{c.title}</strong> · {c.issuer}
                {c.reference && <span className="font-mono text-xs text-muted"> · {c.reference}</span>}
                <span className="block text-xs text-muted">
                  Issued {formatDay(c.issuedOn)}
                  {c.expiresOn ? (c.expired ? ` · expired ${formatDay(c.expiresOn)}` : ` · valid until ${formatDay(c.expiresOn)}`) : " · does not expire"}
                </span>
              </span>
              {canEdit && (
                <button type="button" className={dangerButton} onClick={() => void drop(c.id, c.title)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form onSubmit={submit} className="mt-4 grid gap-3 rounded-lg border border-line p-4 sm:grid-cols-3">
          <label className={`${labelClass} sm:col-span-2`}>
            Certification
            <input className={inputClass} required maxLength={120} placeholder="Teaching diploma (DIPES II)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label className={labelClass}>
            Issued by
            <input className={inputClass} required maxLength={120} placeholder="ENS Yaoundé" value={form.issuer} onChange={(e) => setForm({ ...form, issuer: e.target.value })} />
          </label>
          <label className={labelClass}>
            Reference (optional)
            <input className={inputClass} maxLength={60} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          </label>
          <label className={labelClass}>
            Issued on
            <input type="date" className={inputClass} required value={form.issuedOn} onChange={(e) => setForm({ ...form, issuedOn: e.target.value })} />
          </label>
          <label className={labelClass}>
            Expires on (if it does)
            <input type="date" className={inputClass} value={form.expiresOn} onChange={(e) => setForm({ ...form, expiresOn: e.target.value })} />
          </label>
          <div className="sm:col-span-3">
            <button type="submit" className={smallPrimaryButton} disabled={adding.isLoading}>
              Add the certification
            </button>
          </div>
        </form>
      )}
      <Notice message={message} />
    </section>
  );
}

/** Departments with their head (FR-HR-01). Only an empty department can be removed. */
export function DepartmentsPanel() {
  const canEdit = useCan(PERMISSIONS.staffEdit);
  const departments = useGetDepartmentsQuery();
  const [remove] = useDeleteDepartmentMutation();
  const [editing, setEditing] = useState<Department | "new" | null>(null);
  const [message, setMessage] = useState<Message>(null);

  async function drop(d: Department) {
    if (!window.confirm(`Remove the ${d.name} department?`)) return;
    try {
      await remove(d.id).unwrap();
      setMessage({ kind: "ok", text: `${d.name} removed.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  const list = departments.data ?? [];
  return (
    <section aria-labelledby="departments-title" className="mt-6 rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="departments-title" className="font-semibold">
          Departments
        </h2>
        {canEdit && editing === null && (
          <button type="button" className={smallButton} onClick={() => setEditing("new")}>
            Add a department
          </button>
        )}
      </div>
      {editing !== null && (
        <DepartmentForm
          key={editing === "new" ? "new" : editing.id}
          department={editing === "new" ? null : editing}
          onDone={(text) => {
            setEditing(null);
            if (text) setMessage({ kind: "ok", text });
          }}
        />
      )}
      {departments.error && (
        <p role="alert" className="mt-3 text-sm text-err">
          {apiErrorMessage(departments.error)}
        </p>
      )}
      {departments.data && list.length === 0 && <p className="mt-3 text-sm text-muted">No department yet: add Sciences, Languages, Administration…</p>}
      {list.length > 0 && (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="py-1 font-medium">Department</th>
              <th className="py-1 font-medium">Head</th>
              <th className="py-1 font-medium">Staff</th>
              {canEdit && <th className="py-1" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {list.map((d) => (
              <tr key={d.id}>
                <td className="py-2 font-medium">{d.name}</td>
                <td className="py-2">{d.head?.name ?? <span className="text-muted">None</span>}</td>
                <td className="py-2">{d.members}</td>
                {canEdit && (
                  <td className="py-2">
                    <div className="flex justify-end gap-2">
                      <button type="button" className={smallButton} onClick={() => setEditing(d)}>
                        Edit
                      </button>
                      {d.members === 0 && (
                        <button type="button" className={dangerButton} onClick={() => void drop(d)}>
                          Remove
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Notice message={message} />
    </section>
  );
}

function DepartmentForm({ department, onDone }: { department: Department | null; onDone: (text: string | null) => void }) {
  const staff = useGetStaffQuery({ status: "active" });
  const [create, creating] = useCreateDepartmentMutation();
  const [update, updating] = useUpdateDepartmentMutation();
  const [name, setName] = useState(department?.name ?? "");
  const [headStaffId, setHead] = useState(department?.head?.id ?? "");
  const [message, setMessage] = useState<Message>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = { name: name.trim(), headStaffId: headStaffId || null };
    try {
      if (department) await update({ id: department.id, ...body }).unwrap();
      else await create(body).unwrap();
      onDone(department ? `${body.name} saved.` : `${body.name} added.`);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 rounded-lg border border-line p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>
          Name
          <input className={inputClass} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className={labelClass}>
          Head of department
          <select className={inputClass} value={headStaffId} onChange={(e) => setHead(e.target.value)}>
            <option value="">None</option>
            {(staff.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mt-2 text-xs text-muted">The head is placed in this department.</p>
      <div className="mt-3 flex gap-2">
        <button type="submit" className={smallPrimaryButton} disabled={creating.isLoading || updating.isLoading}>
          Save
        </button>
        <button type="button" className={smallButton} onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
      <Notice message={message} />
    </form>
  );
}

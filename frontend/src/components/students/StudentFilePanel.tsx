"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  BLOOD_GROUPS,
  MAX_CONTACTS,
  useGetStudentFileQuery,
  useSetBackgroundMutation,
  useSetContactsMutation,
  useSetHealthMutation,
  type Background,
  type EmergencyContact,
  type HealthRecord,
  type StudentFile,
} from "@/lib/api/studentFileApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { Notice, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";
const areaClass =
  "mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";
const labelClass = "block text-xs font-medium text-muted";

const orNull = (v: string) => (v.trim() ? v.trim() : null);

/**
 * The student file (FR-ST-01): background, emergency contacts and the health
 * record. Health details are confidential: without student.health.view the
 * panel says they exist but shows nothing, and every reading is audited.
 */
export default function StudentFilePanel({ studentId }: { studentId: string }) {
  const canSee = useCan(PERMISSIONS.studentView);
  const file = useGetStudentFileQuery(studentId, { skip: !canSee });
  if (!canSee) return null;
  return (
    <section aria-labelledby="file-title" className="rounded-xl border border-line bg-white p-5">
      <h3 id="file-title" className="text-lg font-semibold">
        Student file
      </h3>
      {file.error && (
        <p role="alert" className="mt-3 text-sm text-err">
          {apiErrorMessage(file.error)}
        </p>
      )}
      {file.isLoading && <p className="mt-3 text-sm text-muted">Loading…</p>}
      {file.data && (
        <div className="mt-4 space-y-6">
          <BackgroundPart key={`b-${file.data.student.id}`} file={file.data} />
          <ContactsPart key={`c-${file.data.student.id}`} file={file.data} />
          <HealthPart key={`h-${file.data.student.id}`} file={file.data} />
        </div>
      )}
    </section>
  );
}

function BackgroundPart({ file }: { file: StudentFile }) {
  const canEdit = useCan(PERMISSIONS.studentEdit);
  const [save, saving] = useSetBackgroundMutation();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<keyof Background, string>>({ nationality: "", homeAddress: "", previousSchool: "" });
  const [message, setMessage] = useState<Message>(null);
  const b = file.background;

  function open() {
    setForm({ nationality: b.nationality ?? "", homeAddress: b.homeAddress ?? "", previousSchool: b.previousSchool ?? "" });
    setMessage(null);
    setEditing(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await save({
        studentId: file.student.id,
        body: { nationality: orNull(form.nationality), homeAddress: orNull(form.homeAddress), previousSchool: orNull(form.previousSchool) },
      }).unwrap();
      setEditing(false);
      setMessage({ kind: "ok", text: "Background saved." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div>
      <PartTitle title="Background" action={canEdit && !editing ? <button type="button" className={smallButton} onClick={open}>Edit</button> : null} />
      {editing ? (
        <form onSubmit={submit} className="mt-2 grid gap-3 sm:grid-cols-3">
          <label className={labelClass}>
            Nationality
            <input className={inputClass} maxLength={60} value={form.nationality} onChange={(e) => setForm({ ...form, nationality: e.target.value })} />
          </label>
          <label className={labelClass}>
            Home address
            <input className={inputClass} maxLength={200} value={form.homeAddress} onChange={(e) => setForm({ ...form, homeAddress: e.target.value })} />
          </label>
          <label className={labelClass}>
            Previous school
            <input className={inputClass} maxLength={120} value={form.previousSchool} onChange={(e) => setForm({ ...form, previousSchool: e.target.value })} />
          </label>
          <div className="flex gap-2 sm:col-span-3">
            <button type="submit" className={smallPrimaryButton} disabled={saving.isLoading}>
              {saving.isLoading ? "Saving…" : "Save"}
            </button>
            <button type="button" className={smallButton} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <dl className="mt-2 grid gap-3 text-sm sm:grid-cols-3">
          <Item label="Nationality" value={b.nationality} />
          <Item label="Home address" value={b.homeAddress} />
          <Item label="Previous school" value={b.previousSchool} />
        </dl>
      )}
      <Notice message={message} />
    </div>
  );
}

type ContactForm = { name: string; relationship: string; phone: string };
const emptyContact: ContactForm = { name: "", relationship: "", phone: "" };

function ContactsPart({ file }: { file: StudentFile }) {
  const canEdit = useCan(PERMISSIONS.studentEdit);
  const [save, saving] = useSetContactsMutation();
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<ContactForm[]>([]);
  const [message, setMessage] = useState<Message>(null);

  function open() {
    setRows(
      file.contacts.length
        ? file.contacts.map((c: EmergencyContact) => ({ name: c.name, relationship: c.relationship ?? "", phone: c.phone }))
        : [{ ...emptyContact }],
    );
    setMessage(null);
    setEditing(true);
  }

  const change = (i: number, patch: Partial<ContactForm>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, by: -1 | 1) => {
    const next = [...rows];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setRows(next);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const contacts = rows
      .filter((r) => r.name.trim() || r.phone.trim())
      .map((r) => ({ name: r.name.trim(), relationship: orNull(r.relationship), phone: r.phone.trim() }));
    try {
      await save({ studentId: file.student.id, contacts }).unwrap();
      setEditing(false);
      setMessage({ kind: "ok", text: contacts.length ? "Emergency contacts saved." : "Emergency contacts removed." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div>
      <PartTitle title="Emergency contacts" action={canEdit && !editing ? <button type="button" className={smallButton} onClick={open}>Edit</button> : null} />
      {editing ? (
        <form onSubmit={submit} className="mt-2 space-y-3">
          <p className="text-xs text-muted">Up to {MAX_CONTACTS} people, in the order the school should call them.</p>
          {rows.map((r, i) => (
            <div key={i} className="grid items-end gap-2 sm:grid-cols-[2rem_1fr_1fr_1fr_auto]">
              <span className="pb-2 text-sm font-semibold text-muted">{i + 1}.</span>
              <label className={labelClass}>
                Name
                <input className={inputClass} maxLength={80} value={r.name} onChange={(e) => change(i, { name: e.target.value })} />
              </label>
              <label className={labelClass}>
                Relationship
                <input className={inputClass} maxLength={40} value={r.relationship} onChange={(e) => change(i, { relationship: e.target.value })} />
              </label>
              <label className={labelClass}>
                Phone
                <input className={inputClass} inputMode="tel" value={r.phone} onChange={(e) => change(i, { phone: e.target.value })} />
              </label>
              <div className="flex gap-1">
                <button type="button" className={smallButton} disabled={i === 0} onClick={() => move(i, -1)} aria-label="Call earlier">
                  ↑
                </button>
                <button type="button" className={smallButton} disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Call later">
                  ↓
                </button>
                <button type="button" className={smallButton} onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove">
                  ×
                </button>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {rows.length < MAX_CONTACTS && (
              <button type="button" className={smallButton} onClick={() => setRows([...rows, { ...emptyContact }])}>
                Add a contact
              </button>
            )}
            <button type="submit" className={smallPrimaryButton} disabled={saving.isLoading}>
              {saving.isLoading ? "Saving…" : "Save"}
            </button>
            <button type="button" className={smallButton} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : file.contacts.length === 0 ? (
        <p className="mt-2 text-sm text-muted">No emergency contact recorded.</p>
      ) : (
        <ol className="mt-2 space-y-1 text-sm">
          {file.contacts.map((c) => (
            <li key={c.priority}>
              <span className="font-semibold">{c.priority}.</span> {c.name}
              {c.relationship && <span className="text-muted"> ({c.relationship})</span>} ·{" "}
              <a href={`tel:${c.phone.replace(/\s/g, "")}`} className="text-brand hover:underline">
                {c.phone}
              </a>
            </li>
          ))}
        </ol>
      )}
      <Notice message={message} />
    </div>
  );
}

const HEALTH_FIELDS: { key: Exclude<keyof HealthRecord, "bloodGroup">; label: string; long?: boolean; max: number }[] = [
  { key: "allergies", label: "Allergies", long: true, max: 500 },
  { key: "conditions", label: "Conditions", long: true, max: 500 },
  { key: "medications", label: "Medications", long: true, max: 500 },
  { key: "doctorName", label: "Doctor", max: 80 },
  { key: "doctorPhone", label: "Doctor's phone", max: 30 },
  { key: "notes", label: "Notes", long: true, max: 1000 },
];

function HealthPart({ file }: { file: StudentFile }) {
  const canEdit = useCan(PERMISSIONS.healthEdit);
  const [save, saving] = useSetHealthMutation();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<keyof HealthRecord, string>>({
    bloodGroup: "",
    allergies: "",
    conditions: "",
    medications: "",
    doctorName: "",
    doctorPhone: "",
    notes: "",
  });
  const [message, setMessage] = useState<Message>(null);
  const h = file.health;

  if (h === "hidden") {
    return (
      <div>
        <PartTitle title="Health" action={null} />
        <p className="mt-2 text-sm text-muted">Health details are confidential. Ask the school nurse or the administrator.</p>
      </div>
    );
  }

  const record = h;
  function open() {
    const h = record;
    setForm({
      bloodGroup: h?.bloodGroup ?? "",
      allergies: h?.allergies ?? "",
      conditions: h?.conditions ?? "",
      medications: h?.medications ?? "",
      doctorName: h?.doctorName ?? "",
      doctorPhone: h?.doctorPhone ?? "",
      notes: h?.notes ?? "",
    });
    setMessage(null);
    setEditing(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, orNull(v)])) as unknown as HealthRecord;
    try {
      await save({ studentId: file.student.id, body }).unwrap();
      setEditing(false);
      setMessage({ kind: "ok", text: "Health record saved." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div>
      <PartTitle title="Health" action={canEdit && !editing ? <button type="button" className={smallButton} onClick={open}>{h ? "Edit" : "Add"}</button> : null} />
      {editing ? (
        <form onSubmit={submit} className="mt-2 grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            Blood group
            <select className={inputClass} value={form.bloodGroup} onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })}>
              <option value="">Not known</option>
              {BLOOD_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          {HEALTH_FIELDS.map((f) => (
            <label key={f.key} className={`${labelClass} ${f.long ? "sm:col-span-2" : ""}`}>
              {f.label}
              {f.long ? (
                <textarea className={areaClass} rows={2} maxLength={f.max} value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
              ) : (
                <input className={inputClass} maxLength={f.max} value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
              )}
            </label>
          ))}
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" className={smallPrimaryButton} disabled={saving.isLoading}>
              {saving.isLoading ? "Saving…" : "Save"}
            </button>
            <button type="button" className={smallButton} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : !h ? (
        <p className="mt-2 text-sm text-muted">No health record yet.</p>
      ) : (
        <>
          <dl className="mt-2 grid gap-3 text-sm sm:grid-cols-2">
            <Item label="Blood group" value={h.bloodGroup} />
            {HEALTH_FIELDS.map((f) => (
              <Item key={f.key} label={f.label} value={h[f.key]} wide={f.long} />
            ))}
          </dl>
          <p className="mt-2 text-xs text-muted">
            Last updated by {h.updatedBy} on {new Date(h.updatedAt).toLocaleDateString()}. Every reading of this record is logged.
          </p>
        </>
      )}
      <Notice message={message} />
    </div>
  );
}

function PartTitle({ title, action }: { title: string; action: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-line pb-1">
      <h4 className="text-sm font-semibold">{title}</h4>
      {action}
    </div>
  );
}

function Item({ label, value, wide }: { label: string; value: string | null; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line">{value ?? <span className="text-muted">—</span>}</dd>
    </div>
  );
}

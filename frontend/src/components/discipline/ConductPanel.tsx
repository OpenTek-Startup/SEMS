"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  DEFAULT_DEMERITS,
  DISCIPLINE_KIND_LABEL,
  LOGGED_KINDS,
  SEVERITIES,
  SEVERITY_LABEL,
  SUGGESTED_CATEGORIES,
  pointsText,
  useGetStudentConductQuery,
  useRecordConductMutation,
  useVoidConductMutation,
  type ConductSummary,
  type DisciplineKind,
  type DisciplineRecord,
  type Severity,
} from "@/lib/api/disciplineApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { Notice, dangerButton, formatDay, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";
const areaClass =
  "mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";
const labelClass = "block text-xs font-medium text-muted";

/** Today as YYYY-MM-DD on this computer. */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const KIND_TONE: Record<DisciplineKind, string> = {
  commendation: "bg-ok-bg text-ok",
  infraction: "bg-warn-bg text-warn",
  sanction: "bg-err-bg text-err",
  suspension: "bg-err-bg text-err",
  expulsion: "bg-err text-white",
};

export function KindBadge({ kind, label }: { kind: DisciplineKind; label: string }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${KIND_TONE[kind]}`}>{label}</span>;
}

/**
 * The conduct record on a student's page (FR-AC-08), for staff: the summary,
 * the records and a form to add one. Teachers log commendations and
 * infractions; the discipline officer also gives sanctions, suspensions and
 * expulsions and voids records. Hidden when the module is off or the user
 * has no discipline permission.
 */
export default function ConductPanel({ studentId }: { studentId: string }) {
  const modules = useActiveModules();
  const canView = useCan(PERMISSIONS.disciplineView);
  const canLog = useCan(PERMISSIONS.disciplineLog);
  const canManage = useCan(PERMISSIONS.disciplineManage);
  const on = modules.codes.has("discipline") && (canView || canLog || canManage);
  const conduct = useGetStudentConductQuery(studentId, { skip: !on });
  const [adding, setAdding] = useState(false);
  if (!on) return null;
  const c = conduct.data;
  return (
    <section aria-labelledby="conduct-title" className="rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="conduct-title" className="text-lg font-semibold">
          Conduct
        </h3>
        {(canLog || canManage) && !adding && (
          <button type="button" className={smallButton} onClick={() => setAdding(true)}>
            Add a record
          </button>
        )}
      </div>
      {conduct.error && (
        <p role="alert" className="mt-3 text-sm text-err">
          {apiErrorMessage(conduct.error)}
        </p>
      )}
      {conduct.isLoading && <p className="mt-3 text-sm text-muted">Loading…</p>}
      {c && (
        <>
          {c.summary ? <SummaryLine summary={c.summary} /> : <p className="mt-2 text-xs text-muted">You see the records you logged yourself.</p>}
          {adding && <RecordForm studentId={studentId} canManage={canManage} infractions={c.records.filter((r) => r.kind === "infraction" && !r.voided)} onDone={() => setAdding(false)} />}
          <RecordList records={c.records} staff />
        </>
      )}
    </section>
  );
}

export function SummaryLine({ summary: s }: { summary: ConductSummary }) {
  return (
    <div className="mt-3 space-y-2">
      {s.suspendedUntil && (
        <p role="status" className="rounded-lg bg-err-bg p-2 text-sm font-semibold text-err">
          Suspended until {formatDay(s.suspendedUntil)} (included).
        </p>
      )}
      {!s.suspendedUntil && s.suspensionFrom && <p className="rounded-lg bg-warn-bg p-2 text-sm text-warn">Suspension starting {formatDay(s.suspensionFrom)}.</p>}
      <p className="text-sm">
        <strong className="text-ok">{s.commendations}</strong> commendation{s.commendations === 1 ? "" : "s"} · <strong className={s.infractions ? "text-warn" : ""}>{s.infractions}</strong> infraction
        {s.infractions === 1 ? "" : "s"} · {s.sanctions} sanction{s.sanctions === 1 ? "" : "s"} · {s.suspensions} suspension{s.suspensions === 1 ? "" : "s"}
        {s.expulsions > 0 && ` · ${s.expulsions} expulsion`}
        <span className="block text-xs text-muted">
          Points: +{s.merits} merit, −{s.demerits} demerit, balance <span className={s.balance < 0 ? "font-semibold text-err" : "font-semibold"}>{pointsText(s.balance)}</span>
        </span>
      </p>
    </div>
  );
}

export function RecordList({ records, staff = false }: { records: DisciplineRecord[]; staff?: boolean }) {
  const [voiding, setVoiding] = useState<string | null>(null);
  if (records.length === 0) return <p className="mt-3 text-sm text-muted">No conduct record.</p>;
  return (
    <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
      {records.map((r) => (
        <li key={r.id} className={`p-3 text-sm ${r.voided ? "opacity-60" : ""}`}>
          <div className="flex flex-wrap items-center gap-2">
            <KindBadge kind={r.kind} label={r.kindLabel} />
            <strong className={r.voided ? "line-through" : ""}>{r.category}</strong>
            {r.severityLabel && <span className="text-xs text-muted">{r.severityLabel}</span>}
            {r.points !== 0 && <span className={`font-mono text-xs ${r.points < 0 ? "text-err" : "text-ok"}`}>{pointsText(r.points)}</span>}
            {staff && r.staffOnly && <span className="rounded-full bg-ground px-2 py-0.5 text-xs text-muted">Staff only</span>}
            <span className="ml-auto text-xs text-muted">{formatDay(r.occurredOn)}</span>
          </div>
          {r.kind === "suspension" && r.startsOn && r.endsOn && (
            <p className="mt-1 text-xs font-semibold">
              Away from school from {formatDay(r.startsOn)} to {formatDay(r.endsOn)}
            </p>
          )}
          {r.infraction && (
            <p className="mt-1 text-xs text-muted">
              For: {r.infraction.category} ({formatDay(r.infraction.occurredOn)})
            </p>
          )}
          <p className="mt-1 whitespace-pre-wrap">{r.description}</p>
          <p className="mt-1 text-xs text-muted">Recorded by {r.recordedBy}</p>
          {r.voided && (
            <p className="mt-1 text-xs text-err">
              Voided by {r.voided.by} on {new Date(r.voided.at).toLocaleDateString()}: {r.voided.reason}
            </p>
          )}
          {staff && r.canVoid && voiding !== r.id && (
            <button type="button" className={`${dangerButton} mt-2`} onClick={() => setVoiding(r.id)}>
              Void
            </button>
          )}
          {voiding === r.id && <VoidForm id={r.id} onDone={() => setVoiding(null)} />}
        </li>
      ))}
    </ul>
  );
}

function VoidForm({ id, onDone }: { id: string; onDone: () => void }) {
  const [voidRecord, voiding] = useVoidConductMutation();
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<Message>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await voidRecord({ id, reason }).unwrap();
      onDone();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }
  return (
    <form onSubmit={submit} className="mt-2">
      <label className={labelClass}>
        Why is this record voided? (it stays on file, marked as voided)
        <input className={inputClass} required minLength={5} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="mt-2 flex gap-2">
        <button type="submit" className={dangerButton} disabled={voiding.isLoading}>
          {voiding.isLoading ? "Voiding…" : "Void the record"}
        </button>
        <button type="button" className={smallButton} onClick={onDone}>
          Cancel
        </button>
      </div>
      <Notice message={message} />
    </form>
  );
}

function RecordForm({ studentId, canManage, infractions, onDone }: { studentId: string; canManage: boolean; infractions: DisciplineRecord[]; onDone: () => void }) {
  const [record, saving] = useRecordConductMutation();
  const kinds = (canManage ? (Object.keys(DISCIPLINE_KIND_LABEL) as DisciplineKind[]) : LOGGED_KINDS) as DisciplineKind[];
  const today = localToday();
  const [kind, setKind] = useState<DisciplineKind>("commendation");
  const [category, setCategory] = useState("");
  const [severity, setSeverity] = useState<Severity>("minor");
  const [points, setPoints] = useState("");
  const [description, setDescription] = useState("");
  const [occurredOn, setOccurredOn] = useState(today);
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const [infractionId, setInfractionId] = useState("");
  const [staffOnly, setStaffOnly] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const responds = kind === "sanction" || kind === "suspension" || kind === "expulsion";
  const scored = kind === "commendation" || kind === "infraction";
  const defaultPoints = kind === "infraction" ? DEFAULT_DEMERITS[severity] : 1;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await record({
        studentId,
        kind,
        category: kind === "suspension" || kind === "expulsion" ? category || DISCIPLINE_KIND_LABEL[kind] : category,
        description,
        occurredOn,
        ...(kind === "infraction" ? { severity, staffOnly } : {}),
        ...(scored && points !== "" ? { points: Number(points) } : {}),
        ...(kind === "suspension" ? { startsOn, endsOn } : {}),
        ...(responds && infractionId ? { infractionId } : {}),
      }).unwrap();
      onDone();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 rounded-lg border border-line bg-ground/40 p-4">
      <fieldset>
        <legend className={labelClass}>Kind of record</legend>
        <div className="mt-2 flex flex-wrap gap-3 text-sm">
          {kinds.map((k) => (
            <label key={k} className="flex items-center gap-1">
              <input
                type="radio"
                name="kind"
                checked={kind === k}
                onChange={() => {
                  setKind(k);
                  setCategory("");
                  setPoints("");
                }}
              />
              {DISCIPLINE_KIND_LABEL[k]}
            </label>
          ))}
        </div>
        {!canManage && <p className="mt-1 text-xs text-muted">Sanctions, suspensions and expulsions are given by the discipline officer.</p>}
      </fieldset>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {kind !== "suspension" && kind !== "expulsion" && (
          <label className={labelClass}>
            Reason
            <input className={inputClass} required minLength={2} maxLength={80} list={`categories-${kind}`} value={category} onChange={(e) => setCategory(e.target.value)} />
            <datalist id={`categories-${kind}`}>
              {SUGGESTED_CATEGORIES[kind].map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
        )}
        {kind === "infraction" && (
          <label className={labelClass}>
            How serious
            <select className={inputClass} value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {SEVERITY_LABEL[s]} ({DEFAULT_DEMERITS[s]} demerit{DEFAULT_DEMERITS[s] === 1 ? "" : "s"})
                </option>
              ))}
            </select>
          </label>
        )}
        {scored && (
          <label className={labelClass}>
            {kind === "infraction" ? "Demerit points" : "Merit points"}
            <input className={inputClass} type="number" min={0} max={20} step={1} placeholder={String(defaultPoints)} value={points} onChange={(e) => setPoints(e.target.value)} />
          </label>
        )}
        <label className={labelClass}>
          {kind === "suspension" ? "Decided on" : "Date"}
          <input className={inputClass} type="date" required max={today} value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} />
        </label>
        {kind === "suspension" && (
          <>
            <label className={labelClass}>
              First day away
              <input className={inputClass} type="date" required min={occurredOn} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            </label>
            <label className={labelClass}>
              Last day away
              <input className={inputClass} type="date" required min={startsOn} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
            </label>
          </>
        )}
        {responds && (
          <label className={`${labelClass} sm:col-span-2`}>
            For the infraction {kind === "expulsion" ? "(required)" : "(optional)"}
            <select className={inputClass} required={kind === "expulsion"} value={infractionId} onChange={(e) => setInfractionId(e.target.value)}>
              <option value="">{infractions.length ? "Choose…" : "No infraction on record"}</option>
              {infractions.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.category} · {formatDay(i.occurredOn)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label className={`${labelClass} mt-3`}>
        What happened
        <textarea className={areaClass} rows={3} required minLength={5} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      {kind === "infraction" && (
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={staffOnly} onChange={(e) => setStaffOnly(e.target.checked)} />
          Staff only for now (the family is not shown it, e.g. while it is looked into)
        </label>
      )}
      <p className="mt-2 text-xs text-muted">
        {kind === "infraction" && staffOnly ? "The family is not told." : "The student's parents and the student see this record in the portal and get a notice."} Records are never
        changed afterwards: a mistake is voided with a reason.
      </p>
      <div className="mt-3 flex gap-2">
        <button type="submit" className={smallPrimaryButton} disabled={saving.isLoading}>
          {saving.isLoading ? "Saving…" : `Record the ${DISCIPLINE_KIND_LABEL[kind].toLowerCase()}`}
        </button>
        <button type="button" className={smallButton} onClick={onDone}>
          Cancel
        </button>
      </div>
      <Notice message={message} />
    </form>
  );
}

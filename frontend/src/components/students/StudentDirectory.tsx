"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import {
  useCreateStudentMutation,
  useGetStudentQuery,
  useGetStudentsQuery,
  useSetStudentStatusMutation,
  useUpdateStudentMutation,
  type Gender,
  type Student,
  type StudentStatus,
} from "@/lib/api/studentsApi";
import { useGetGradingQuery, useGetStudentResultsQuery } from "@/lib/api/resultsApi";
import { formatGpa, SECONDARY_GRADING, useTier } from "@/lib/tiers";
import GuardianAccounts from "@/components/students/GuardianAccounts";
import StudentFilePanel from "@/components/students/StudentFilePanel";
import StudentDocumentsPanel from "@/components/students/StudentDocumentsPanel";
import ConductPanel from "@/components/discipline/ConductPanel";
import MatriculeTemplate from "@/components/students/MatriculeTemplate";
import { useGetStudentClubsQuery } from "@/lib/api/clubsApi";
import StudentImport from "@/components/students/StudentImport";
import { francs, useGetStatementQuery } from "@/lib/api/financeApi";
import { useGetStudentAttendanceQuery, useGetStudentLessonsQuery } from "@/lib/api/attendanceApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { useAppSelector } from "@/store/hooks";
import { fieldClass, labelClass, secondaryButtonClass } from "@/components/ui/styles";

function formatDay(value: string | null): string {
  if (!value) return "—";
  return new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The value of `value`, settled for `ms` (search as you type without a request per key). */
function useDebounced<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

type Panel = { kind: "create" } | { kind: "import" } | { kind: "edit"; student: Student } | { kind: "view"; id: string } | null;

/** /students — student records of the school (module "student", needs student.record.view). */
export default function StudentDirectory() {
  const me = useAppSelector((state) => state.auth.user);
  const canView = useCan(PERMISSIONS.studentView);
  const canEdit = useCan(PERMISSIONS.studentEdit);
  const modules = useActiveModules();
  const moduleOn = modules.codes.has("student");

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StudentStatus | "">("active");
  const debouncedSearch = useDebounced(search);
  const students = useGetStudentsQuery(
    { search: debouncedSearch, status: status || undefined },
    { skip: !canView || !moduleOn },
  );
  const [panel, setPanel] = useState<Panel>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [setStudentStatus] = useSetStudentStatusMutation();
  const { words } = useTier();

  if (modules.isLoading) {
    return (
      <div className="flex flex-1 flex-col">
        <main className="mx-auto w-full max-w-5xl px-6 py-8">
          <p className="text-sm text-muted">Loading…</p>
        </main>
      </div>
    );
  }

  if (!canView || !moduleOn) {
    return (
      <div className="flex flex-1 flex-col">
        <main className="mx-auto w-full max-w-5xl px-6 py-8">
          <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {!moduleOn
              ? "The Students module is not active for this school."
              : "You do not have permission to see the students of this school."}
          </p>
        </main>
      </div>
    );
  }

  async function toggleStatus(student: Student) {
    const next: StudentStatus = student.status === "active" ? "inactive" : "active";
    const question =
      next === "inactive"
        ? `Mark ${student.fullName} as having left the school? The record is kept.`
        : `Mark ${student.fullName} as active again?`;
    if (!window.confirm(question)) return;
    setActionError(null);
    try {
      await setStudentStatus({ id: student.id, status: next }).unwrap();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  const rows = students.data ?? [];

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm text-muted">People</p>
            <h1 className="mt-1 text-[24px] leading-tight font-semibold">{words.learners} &amp; guardians</h1>
            <p className="mt-1 text-sm text-muted">
              {words.learners} of {me?.school?.name ?? "this school"}. Put them in {words.groups.toLowerCase()} on the Classes
              page.
            </p>
          </div>
          {canEdit && panel?.kind !== "create" && panel?.kind !== "import" && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPanel({ kind: "import" })}
                className="h-10 rounded-lg border border-line bg-white px-4 text-sm font-medium hover:bg-ground"
              >
                Import from a spreadsheet
              </button>
              <button
                type="button"
                onClick={() => setPanel({ kind: "create" })}
                className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark"
              >
                Add a student
              </button>
            </div>
          )}
        </div>

        {(panel?.kind === "create" || panel?.kind === "edit") && (
          <StudentForm
            key={panel.kind === "edit" ? panel.student.id : "new"}
            student={panel.kind === "edit" ? panel.student : null}
            onDone={() => setPanel(null)}
          />
        )}
        {panel?.kind === "import" && <StudentImport onDone={() => setPanel(null)} />}
        {panel?.kind === "view" && <StudentCard id={panel.id} onClose={() => setPanel(null)} />}

        <div className="mt-6 flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <label htmlFor="studentSearch" className={labelClass}>
              Search
            </label>
            <input
              id="studentSearch"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, matricule, guardian…"
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="studentStatus" className={labelClass}>
              Status
            </label>
            <select
              id="studentStatus"
              value={status}
              onChange={(e) => setStatus(e.target.value as StudentStatus | "")}
              className={fieldClass}
            >
              <option value="active">Active</option>
              <option value="inactive">Left the school</option>
              <option value="">All</option>
            </select>
          </div>
        </div>

        {actionError && (
          <p role="alert" className="mt-4 rounded-lg bg-err-bg p-3 text-sm text-err">
            {actionError}
          </p>
        )}

        <section className="mt-4 overflow-x-auto rounded-xl border border-line bg-white">
          {students.isLoading && <p className="p-5 text-sm text-muted">Loading students…</p>}
          {students.error && (
            <p role="alert" className="p-5 text-sm text-err">
              {apiErrorMessage(students.error)}
            </p>
          )}
          {students.data && rows.length === 0 && (
            <p className="p-5 text-sm text-muted">
              {search || status !== "active" ? "No student matches these filters." : "No student recorded yet."}
            </p>
          )}
          {rows.length > 0 && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-ground text-xs text-muted">
                <tr>
                  <th className="px-4 py-3 font-semibold">Matricule</th>
                  <th className="px-4 py-3 font-semibold">Name</th>
                  <th className="px-4 py-3 font-semibold">Born</th>
                  <th className="px-4 py-3 font-semibold">{words.group}</th>
                  <th className="px-4 py-3 font-semibold">Guardian</th>
                  <th className="px-4 py-3 font-semibold">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className="border-t border-line align-top first:border-t-0">
                    <td className="px-4 py-3 font-mono text-xs">{s.matricule}</td>
                    <td className="px-4 py-3">
                      <button type="button" className="text-left font-semibold hover:underline" onClick={() => setPanel({ kind: "view", id: s.id })}>
                        {s.fullName}
                      </button>
                      <p className="text-xs text-muted">
                        {s.gender === "female" ? "Girl" : "Boy"}
                        {s.status === "inactive" && <span className="ml-1 text-err">· left the school</span>}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">
                      {formatDay(s.dateOfBirth)}
                      {s.placeOfBirth && <span> · {s.placeOfBirth}</span>}
                    </td>
                    <td className="px-4 py-3">{s.current ? s.current.label : <span className="text-xs text-muted">No class</span>}</td>
                    <td className="px-4 py-3 text-xs">
                      {s.guardian ? (
                        <>
                          <p>
                            {s.guardian.name ?? "—"}
                            {s.guardian.relationship && <span className="text-muted"> ({s.guardian.relationship})</span>}
                          </p>
                          <p className="text-muted">{s.guardian.phone}</p>
                        </>
                      ) : (
                        <span className="text-muted">None</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {canEdit && (
                        <div className="flex flex-wrap justify-end gap-2">
                          <button type="button" onClick={() => setPanel({ kind: "edit", student: s })} className={secondaryButtonClass}>
                            Edit
                          </button>
                          <button type="button" onClick={() => void toggleStatus(s)} className={secondaryButtonClass}>
                            {s.status === "active" ? "Has left" : "Reactivate"}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        {rows.length > 0 && (
          <p className="mt-2 text-xs text-muted">
            {rows.length} student{rows.length === 1 ? "" : "s"}
          </p>
        )}
        <MatriculeTemplate />
      </main>
    </div>
  );
}

/** One student with their class history. */
/** A student's record and results; also the content of /students/[id]. */
type RecordTab = "overview" | "results" | "conduct" | "file" | "documents" | "accounts";

/**
 * One student's record: a header with who they are, then tabs, so the page
 * shows one subject at a time (details, results, conduct, file, documents,
 * family accounts). A tab appears only when the user may open it.
 */
export function StudentCard({ id, onClose }: { id: string; onClose: () => void }) {
  const student = useGetStudentQuery(id);
  const s = student.data;
  const { words } = useTier();
  const modules = useActiveModules();
  // Every permission is read on each render (hooks run in the same order).
  const seeResults = useCan(PERMISSIONS.resultsCompute);
  const seeConduct = useCan(PERMISSIONS.disciplineView);
  const logConduct = useCan(PERMISSIONS.disciplineLog);
  const manageConduct = useCan(PERMISSIONS.disciplineManage);
  const canRecord = useCan(PERMISSIONS.studentView);
  const canResults = seeResults && modules.codes.has("results");
  const canConduct = modules.codes.has("discipline") && (seeConduct || logConduct || manageConduct);
  const [tab, setTab] = useState<RecordTab>("overview");
  const tabs: { key: RecordTab; label: string; show: boolean }[] = [
    { key: "overview", label: "Overview", show: true },
    { key: "results", label: "Results", show: canResults },
    { key: "conduct", label: "Conduct", show: canConduct },
    { key: "file", label: "File & health", show: canRecord },
    { key: "documents", label: "Documents", show: canRecord },
    { key: "accounts", label: "Family accounts", show: canRecord },
  ];
  const visible = tabs.filter((t) => t.show);
  const current = visible.some((t) => t.key === tab) ? tab : "overview";

  return (
    <section aria-label="Student record" className="mt-6 overflow-hidden rounded-xl border border-line bg-white">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line px-6 py-5">
        <div className="flex items-center gap-4">
          <div
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-md bg-nav text-lg font-semibold text-white"
            aria-hidden="true"
          >
            {s ? `${s.lastName[0] ?? ""}${s.firstName[0] ?? ""}`.toUpperCase() : "…"}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[22px] leading-tight font-semibold">{s ? s.fullName : "Loading…"}</h2>
              {s && (
                <span
                  className={`rounded px-1.5 py-0.5 text-xs font-medium ${s.status === "active" ? "bg-ok-bg text-ok" : "bg-ground text-muted"}`}
                >
                  {s.status === "active" ? "Active" : "Left the school"}
                </span>
              )}
            </div>
            {s && (
              <p className="mt-1 text-sm text-muted">
                <span className="font-mono text-ink">{s.matricule}</span>
                {" · "}
                {s.current?.label ?? `No ${words.group.toLowerCase()} this year`}
                {" · "}
                {s.gender === "female" ? "Female" : "Male"}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="h-9 rounded-md border border-line bg-white px-3 text-sm font-medium text-muted hover:bg-ground hover:text-ink"
        >
          Close record
        </button>
      </header>

      {visible.length > 1 && (
        <nav aria-label="Record sections" className="flex gap-1 overflow-x-auto border-b border-line px-4">
          {visible.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-current={current === t.key ? "page" : undefined}
              onClick={() => setTab(t.key)}
              className={`-mb-px border-b-2 px-3 py-3 text-sm whitespace-nowrap ${
                current === t.key ? "border-brand font-semibold text-ink" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      )}

      <div className="bg-ground/60 p-5">
        {student.error && (
          <p role="alert" className="mb-4 rounded-lg bg-err-bg p-3 text-sm text-err">
            {apiErrorMessage(student.error)}
          </p>
        )}
        {s && current === "overview" && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-line bg-white">
              <h3 className="border-b border-line px-5 py-3 text-[15px] font-semibold">Personal details</h3>
              <dl className="grid gap-x-6 gap-y-3 px-5 py-4 text-sm sm:grid-cols-2">
                <RecordLine label="Matricule" value={<span className="font-mono">{s.matricule}</span>} />
                <RecordLine label={`${words.group} this year`} value={s.current?.label ?? `No ${words.group.toLowerCase()}`} />
                <RecordLine label="Born" value={`${formatDay(s.dateOfBirth)}${s.placeOfBirth ? `, ${s.placeOfBirth}` : ""}`} />
                <RecordLine label="Gender" value={s.gender === "female" ? "Female" : "Male"} />
                <RecordLine
                  label="Guardian"
                  value={
                    s.guardian ? (
                      <span>
                        {s.guardian.name}
                        {s.guardian.relationship && <span className="text-muted"> ({s.guardian.relationship})</span>}
                        {s.guardian.phone && <span className="block font-mono text-[13px] text-muted">{s.guardian.phone}</span>}
                      </span>
                    ) : (
                      <span className="text-muted">None</span>
                    )
                  }
                />
              </dl>
            </div>
            <div className="rounded-xl border border-line bg-white">
              <h3 className="border-b border-line px-5 py-3 text-[15px] font-semibold">This year</h3>
              <dl className="space-y-3 px-5 py-4 text-sm">
                <AttendanceLine studentId={s.id} />
                <LessonsLine studentId={s.id} />
                <FeesLine studentId={s.id} />
                <ClubsLine studentId={s.id} />
                <TranscriptLine studentId={s.id} />
              </dl>
            </div>
            <div className="rounded-xl border border-line bg-white lg:col-span-2">
              <h3 className="border-b border-line px-5 py-3 text-[15px] font-semibold">
                {words.groups} by year
              </h3>
              {s.enrollments.length === 0 ? (
                <p className="px-5 py-4 text-sm text-muted">Never enrolled in a {words.group.toLowerCase()}.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs text-muted">
                      <th scope="col" className="px-5 py-2.5 font-semibold">
                        Year
                      </th>
                      <th scope="col" className="px-3 py-2.5 font-semibold">
                        {words.group}
                      </th>
                      <th scope="col" className="px-3 py-2.5 font-semibold">
                        From
                      </th>
                      <th scope="col" className="px-3 py-2.5 font-semibold">
                        To
                      </th>
                      <th scope="col" className="px-5 py-2.5 font-semibold">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.enrollments.map((e) => (
                      <tr key={e.id} className="border-b border-line last:border-0">
                        <td className="px-5 py-2.5 font-medium">{e.year.name}</td>
                        <td className="px-3 py-2.5">{e.section.label}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{formatDay(e.enrolledOn)}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{e.leftOn ? formatDay(e.leftOn) : "—"}</td>
                        <td className="px-5 py-2.5">
                          {e.status === "active" ? (
                            <span className="text-ok">Current</span>
                          ) : (
                            <span className="text-muted">
                              {e.status.charAt(0).toUpperCase() + e.status.slice(1)}
                              {e.reason ? `: ${e.reason}` : ""}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
        {s && current === "results" && <StudentResults studentId={s.id} />}
        {s && current === "conduct" && <ConductPanel studentId={s.id} />}
        {s && current === "file" && <StudentFilePanel studentId={s.id} />}
        {s && current === "documents" && <StudentDocumentsPanel studentId={s.id} />}
        {s && current === "accounts" && (
          <GuardianAccounts studentId={s.id} defaults={{ name: s.guardian?.name ?? null, relationship: s.guardian?.relationship ?? null }} />
        )}
      </div>
    </section>
  );
}

/** Absences and late arrivals over every register, when the school uses Attendance. */
function AttendanceLine({ studentId }: { studentId: string }) {
  const canSee = useCan(PERMISSIONS.attendanceView);
  const modules = useActiveModules();
  const on = canSee && modules.codes.has("attendance");
  const data = useGetStudentAttendanceQuery(studentId, { skip: !on }).data;
  if (!on || !data) return null;
  const t = data.totals;
  return (
    <RecordLine
      label="Attendance"
      value={
        t.days === 0 ? (
          <span className="text-muted">No register yet</span>
        ) : (
          <span>
            <strong className={t.absent > 0 ? "text-err" : ""}>{t.absent}</strong> absent · {t.excused} excused · {t.late} late
            <span className="block text-xs text-muted">
              {data.rate}% present over {t.days} registers
            </span>
          </span>
        )
      }
    />
  );
}

/** Lessons missed by subject and lessons skipped while at school (lesson registers, FR-AC-07); hidden without any. */
function LessonsLine({ studentId }: { studentId: string }) {
  const canSee = useCan(PERMISSIONS.attendanceView);
  const modules = useActiveModules();
  const on = canSee && modules.codes.has("attendance");
  const data = useGetStudentLessonsQuery(studentId, { skip: !on }).data;
  if (!on || !data || data.subjects.length === 0) return null;
  const missed = data.subjects.filter((x) => x.absent > 0);
  return (
    <RecordLine
      label="Lessons"
      value={
        <span>
          {missed.length === 0 ? "No lesson missed" : missed.map((x) => `${x.name}: ${x.absent} of ${x.lessons}`).join(" · ")}
          {data.skipped.length > 0 && (
            <span className="block text-xs font-semibold text-err">
              {data.skipped.length} lesson{data.skipped.length === 1 ? "" : "s"} skipped while at school (last: {data.skipped[data.skipped.length - 1].subject}, {data.skipped[data.skipped.length - 1].day})
            </span>
          )}
        </span>
      }
    />
  );
}

/** A link to the student's transcript (published results of every year), when Results is on. */
function TranscriptLine({ studentId }: { studentId: string }) {
  const canSee = useCan(PERMISSIONS.resultsCompute);
  const modules = useActiveModules();
  if (!canSee || !modules.codes.has("results")) return null;
  return (
    <RecordLine
      label="Transcript"
      value={
        <Link href={`/transcripts/${studentId}`} className="text-brand hover:underline">
          Every year&apos;s published results
        </Link>
      }
    />
  );
}

/** Clubs and teams the student belongs to, when the school runs Clubs. */
function ClubsLine({ studentId }: { studentId: string }) {
  const canSee = useCan(PERMISSIONS.clubsView);
  const modules = useActiveModules();
  const on = canSee && modules.codes.has("clubs");
  const data = useGetStudentClubsQuery(studentId, { skip: !on }).data;
  if (!on || !data) return null;
  const current = data.filter((c) => !c.leftOn);
  const former = data.length - current.length;
  return (
    <RecordLine
      label="Clubs & teams"
      value={
        current.length === 0 ? (
          <span className="text-muted">None{former > 0 ? ` (${former} before)` : ""}</span>
        ) : (
          <span>
            {current.map((c, i) => (
              <span key={c.club.id}>
                {i > 0 && ", "}
                <Link href={`/clubs?club=${c.club.id}`} className="text-brand hover:underline">
                  {c.club.name}
                </Link>
                {c.role !== "member" && <span className="text-muted"> ({c.roleLabel})</span>}
              </span>
            ))}
            {former > 0 && <span className="block text-xs text-muted">{former} left before</span>}
          </span>
        )
      }
    />
  );
}

/** The student's school fees for the year, when Finance is on and the user may see it. */
function FeesLine({ studentId }: { studentId: string }) {
  const canSee = useCan(PERMISSIONS.financeView);
  const modules = useActiveModules();
  const on = canSee && modules.codes.has("finance");
  const data = useGetStatementQuery(studentId, { skip: !on }).data;
  if (!on || !data) return null;
  return (
    <RecordLine
      label="School fees"
      value={
        data.due === 0 ? (
          <span className="text-muted">Nothing due this year</span>
        ) : (
          <span>
            <strong className={data.overdue > 0 ? "text-err" : data.balance === 0 ? "text-ok" : ""}>
              {data.balance === 0 ? "Paid up" : `${francs(data.balance)} owed`}
            </strong>
            <span className="block text-xs text-muted">
              {francs(data.paid)} paid of {francs(data.due)}
              {data.overdue > 0 && ` · ${francs(data.overdue)} overdue`} ·{" "}
              <Link href="/finance" className="text-brand hover:underline">
                Fees &amp; payments
              </Link>
            </span>
          </span>
        )
      }
    />
  );
}

function RecordLine({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="mt-0.5">{value}</dd>
    </div>
  );
}

const avg = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toFixed(2));

/**
 * The student's results this year, for those who may see results (results.compute,
 * module "results"): each term's average, rank and subject averages, then the year.
 */
function StudentResults({ studentId }: { studentId: string }) {
  const canSee = useCan(PERMISSIONS.resultsCompute);
  const modules = useActiveModules();
  const on = canSee && modules.codes.has("results");
  const results = useGetStudentResultsQuery(studentId, { skip: !on });
  const grading = useGetGradingQuery(undefined, { skip: !on });
  const { tier, words } = useTier();
  if (!on) return null;
  const g = grading.data ?? SECONDARY_GRADING;
  const r = results.data;
  const decision = r?.annual?.decision;
  const promoted = tier === "university" ? "Progresses" : "Promoted";
  const repeat = tier === "university" ? "Repeats the level" : "Repeats the class";
  return (
    <div className="rounded-xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">
          Results{r ? ` ${r.year.name}${r.section ? ` · ${r.section.label}` : ""}` : ""}
        </h3>
        {decision && (
          <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${decision === "promoted" ? "bg-ok-bg text-ok" : "bg-err-bg text-err"}`}>
            {decision === "promoted" ? promoted : repeat}
          </span>
        )}
      </div>
      {results.isLoading && <p className="mt-1 text-sm text-muted">Loading…</p>}
      {results.error && (
        <p role="alert" className="mt-1 text-sm text-err">
          {apiErrorMessage(results.error)}
        </p>
      )}
      {r && !r.section && (
        <p className="mt-1 text-sm text-muted">Not in a {words.group.toLowerCase()} this year.</p>
      )}
      {r && r.section && r.terms.length === 0 && (
        <p className="mt-1 text-sm text-muted">No {words.period.toLowerCase()} with final marks yet.</p>
      )}
      {r && r.terms.length > 0 && (
        <>
          <div className="mt-2 overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-ground text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 font-semibold">{words.period}</th>
                  <th className="px-3 py-2 text-right font-semibold">Average /{g.scale}</th>
                  {g.gpa && <th className="px-3 py-2 text-right font-semibold">GPA</th>}
                  {g.gpa && <th className="px-3 py-2 text-right font-semibold">Credits</th>}
                  {g.ranking && <th className="px-3 py-2 text-right font-semibold">Rank</th>}
                  <th className="px-3 py-2 text-right font-semibold">{g.tier === "university" ? "Group average" : "Class average"}</th>
                  <th className="px-3 py-2 font-semibold">Appreciation</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {r.terms.map((t) => (
                  <tr key={t.termId} className="border-b border-line last:border-0">
                    <td className="px-3 py-1.5 font-medium">{t.name}</td>
                    <td className={`px-3 py-1.5 text-right font-mono ${t.result && !t.result.passed && t.result.average !== null ? "text-err" : ""}`}>
                      {avg(t.result?.average)}
                    </td>
                    {g.gpa && <td className="px-3 py-1.5 text-right font-mono font-semibold">{formatGpa(t.result?.gpa)}</td>}
                    {g.gpa && (
                      <td className="px-3 py-1.5 text-right font-mono text-xs">
                        {t.result?.credits ? `${t.result.credits.earned}/${t.result.credits.attempted}` : "—"}
                      </td>
                    )}
                    {g.ranking && (
                      <td className="px-3 py-1.5 text-right font-mono">{t.result?.rank ? `${t.result.rank} / ${t.classified}` : "—"}</td>
                    )}
                    <td className="px-3 py-1.5 text-right font-mono">{avg(t.classAverage)}</td>
                    <td className="px-3 py-1.5 text-xs">{t.result?.appreciation ?? "Not classified"}</td>
                    <td className="px-3 py-1.5 text-xs text-muted">{t.published ? "Published" : "Not published yet"}</td>
                  </tr>
                ))}
              </tbody>
              {r.annual && (
                <tfoot className="border-t border-line bg-ground text-sm">
                  <tr>
                    <td className="px-3 py-2 font-semibold">Year</td>
                    <td className={`px-3 py-2 text-right font-mono font-semibold ${r.annual.decision === "repeat" ? "text-err" : ""}`}>
                      {avg(r.annual.average)}
                    </td>
                    {g.gpa && <td className="px-3 py-2 text-right font-mono font-semibold">{formatGpa(r.annual.gpa)}</td>}
                    {g.gpa && <td className="px-3 py-2 text-right font-mono text-xs">{r.annual.creditsEarned ?? "—"}</td>}
                    {g.ranking && (
                      <td className="px-3 py-2 text-right font-mono">{r.annual.rank ? `${r.annual.rank} / ${r.classified}` : "—"}</td>
                    )}
                    <td />
                    <td className="px-3 py-2 text-xs">{r.annual.appreciation ?? "Not classified"}</td>
                    <td className="px-3 py-2 text-xs font-semibold">
                      {r.annual.decision === "promoted" ? promoted : r.annual.decision === "repeat" ? repeat : ""}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          {r.terms.map((t) =>
            t.result ? (
              <details key={t.termId} className="mt-2 text-sm">
                <summary className="cursor-pointer text-muted">
                  {words.subjects}, {t.name}
                </summary>
                <ul className="mt-1 grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
                  {t.result.subjects.map((l) => (
                    <li key={l.subjectId} className="flex justify-between gap-3">
                      <span>
                        {l.name}{" "}
                        {g.weighting !== "equal" && (
                          <span className="text-xs text-muted">
                            {g.weighting === "credits" ? `${l.coefficient} cr` : `×${l.coefficient}`}
                          </span>
                        )}
                      </span>
                      <span className={`font-mono ${l.average !== null && l.average < g.passMark ? "text-err" : ""}`}>
                        {avg(l.average)}
                        {g.gpa && l.letter ? <span className="ml-2 text-xs font-semibold">{l.letter}</span> : null}
                        {l.rank ? <span className="ml-2 text-xs text-muted">rank {l.rank}</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null,
          )}
          <p className="mt-2 text-xs text-muted">
            Published {words.periods.toLowerCase()} show the published results; the others count only locked marks. The year
            average is the mean of the {words.period.toLowerCase()} averages; {promoted.toLowerCase()} at {g.passMark}/{g.scale}.
            {g.gpa ? " GPA on 4.00, weighted by credits; a course earns its credits at the pass mark." : ""}
          </p>
        </>
      )}
    </div>
  );
}

/** Create a student record, or edit one. */
function StudentForm(props: { student: Student | null; onDone: () => void }) {
  const s = props.student;
  const [matricule, setMatricule] = useState(s?.matricule ?? "");
  const [firstName, setFirstName] = useState(s?.firstName ?? "");
  const [lastName, setLastName] = useState(s?.lastName ?? "");
  const [gender, setGender] = useState<Gender | "">(s?.gender ?? "");
  const [dateOfBirth, setDateOfBirth] = useState(s?.dateOfBirth ?? "");
  const [placeOfBirth, setPlaceOfBirth] = useState(s?.placeOfBirth ?? "");
  const [guardianName, setGuardianName] = useState(s?.guardian?.name ?? "");
  const [guardianPhone, setGuardianPhone] = useState(s?.guardian?.phone ?? "");
  const [guardianRelationship, setGuardianRelationship] = useState(s?.guardian?.relationship ?? "");
  const [admittedOn, setAdmittedOn] = useState(s?.admittedOn ?? "");
  const [error, setError] = useState<string | null>(null);
  const [createStudent, create] = useCreateStudentMutation();
  const [updateStudent, update] = useUpdateStudentMutation();
  const saving = create.isLoading || update.isLoading;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!gender) return;
    setError(null);
    const fields = {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      gender,
      dateOfBirth: dateOfBirth || null,
      placeOfBirth: placeOfBirth.trim() || null,
      guardianName: guardianName.trim() || null,
      guardianPhone: guardianPhone.trim() || null,
      guardianRelationship: guardianRelationship.trim() || null,
      admittedOn: admittedOn || null,
    };
    try {
      if (!s) await createStudent({ ...fields, matricule: matricule.trim() || undefined }).unwrap();
      else await updateStudent({ id: s.id, body: { ...fields, matricule: matricule.trim() } }).unwrap();
      props.onDone();
    } catch (err) {
      setError(apiErrorMessage(err, "Could not save the student."));
    }
  }

  const ready = firstName.trim() && lastName.trim() && gender && (!s || matricule.trim());
  const field = (id: string, label: string, value: string, set: (v: string) => void, extra: { type?: string; placeholder?: string; optional?: boolean } = {}) => (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label} {extra.optional && <span className="font-normal text-muted">(optional)</span>}
      </label>
      <input
        id={id}
        type={extra.type ?? "text"}
        value={value}
        placeholder={extra.placeholder}
        onChange={(e) => set(e.target.value)}
        className={fieldClass}
      />
    </div>
  );

  return (
    <form onSubmit={onSubmit} className="mt-6 rounded-xl border border-line bg-white p-5" noValidate>
      <h2 className="font-semibold">{s ? `Edit ${s.fullName}` : "Add a student"}</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        {field("studentFirstName", "First name", firstName, setFirstName)}
        {field("studentLastName", "Last name", lastName, setLastName)}
        <div>
          <label htmlFor="studentMatricule" className={labelClass}>
            Matricule
          </label>
          <input
            id="studentMatricule"
            value={matricule}
            onChange={(e) => setMatricule(e.target.value)}
            placeholder={s ? undefined : "Generated if left empty"}
            className={`${fieldClass} font-mono`}
          />
        </div>
        <div>
          <label htmlFor="studentGender" className={labelClass}>
            Gender
          </label>
          <select id="studentGender" value={gender} onChange={(e) => setGender(e.target.value as Gender | "")} className={fieldClass}>
            <option value="">Choose…</option>
            <option value="female">Girl</option>
            <option value="male">Boy</option>
          </select>
        </div>
        {field("studentBorn", "Date of birth", dateOfBirth, setDateOfBirth, { type: "date", optional: true })}
        {field("studentPlace", "Place of birth", placeOfBirth, setPlaceOfBirth, { optional: true })}
        {field("guardianName", "Parent or guardian", guardianName, setGuardianName, { optional: true })}
        {field("guardianPhone", "Guardian's phone", guardianPhone, setGuardianPhone, { type: "tel", placeholder: "+237 6XX XX XX XX", optional: true })}
        {field("guardianRelationship", "Relationship", guardianRelationship, setGuardianRelationship, { placeholder: "Mother, Father, Uncle…", optional: true })}
        {field("studentAdmitted", "Admitted on", admittedOn, setAdmittedOn, { type: "date", optional: true })}
      </div>
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-err-bg p-3 text-sm text-err">
          {error}
        </p>
      )}
      <div className="mt-5 flex gap-3">
        <button
          type="submit"
          disabled={!ready || saving}
          className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
        >
          {saving ? "Saving…" : s ? "Save" : "Add student"}
        </button>
        <button type="button" onClick={props.onDone} className={secondaryButtonClass}>
          Cancel
        </button>
      </div>
    </form>
  );
}

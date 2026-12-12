"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { francs } from "@/lib/api/financeApi";
import {
  useCreatePayrollRunMutation,
  useDiscardPayrollRunMutation,
  useDownloadPayrollRegisterMutation,
  useGetMyPayslipsQuery,
  useGetPayrollRunQuery,
  useGetPayrollRunsQuery,
  useGetPayrollSetupQuery,
  usePayrollRunActionMutation,
  useRemoveScaleMutation,
  useSavePayrollSettingsMutation,
  useSaveScaleMutation,
  useSaveStaffPayMutation,
  type Allowance,
  type DeductionKind,
  type DeductionRule,
  type PayrollRun,
  type PayrollSetup,
  type Payslip,
  type RunStatus,
  type StaffPay,
} from "@/lib/api/payrollApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { Badge, Field, Notice, dangerButton, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const selectClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";
const inputClass = "h-9 w-full rounded-lg border border-line bg-white px-2 text-sm text-ink";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const thisMonth = () => new Date().toISOString().slice(0, 7);

const STATUS: Record<RunStatus, { label: string; tone: "brand" | "ok" | "muted" }> = {
  draft: { label: "Draft", tone: "brand" },
  approved: { label: "Approved", tone: "ok" },
  cancelled: { label: "Cancelled", tone: "muted" },
};

type Tab = "mine" | "runs" | "setup";

/**
 * /payroll — payroll and deductions (module "payroll", SRS FR-HR-03).
 * My payslips: every staff member's own payslips, printable. Payrolls: the
 * monthly payroll, computed as a draft, approved then locked, with its
 * register as CSV. Setup: salary scales, each staff member's pay, and the
 * school's deductions.
 */
export default function PayrollBoard() {
  const modules = useActiveModules();
  const active = modules.codes.has("payroll");
  const canView = useCan(PERMISSIONS.payrollView);
  const canSetup = useCan(PERMISSIONS.payrollSetup);
  const tabs: { id: Tab; label: string }[] = [
    { id: "mine", label: "My payslips" },
    ...(canView ? [{ id: "runs" as const, label: "Payrolls" }] : []),
    ...(canSetup ? [{ id: "setup" as const, label: "Setup" }] : []),
  ];
  const [tab, setTab] = useState<Tab>(canView ? "runs" : "mine");
  const current = tabs.some((t) => t.id === tab) ? tab : "mine";

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8 print:p-0">
        <p className="text-sm text-muted print:hidden">People</p>
        <h1 className="mt-1 text-[28px] leading-tight font-semibold print:hidden">Payroll</h1>
        {!modules.isLoading && !active ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            The Payroll module is not active for your school.
          </p>
        ) : (
          <>
            {tabs.length > 1 && (
              <div role="tablist" aria-label="Payroll" className="mt-5 flex gap-1 border-b border-line print:hidden">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={current === t.id}
                    onClick={() => setTab(t.id)}
                    className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
                      current === t.id ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}
            <div role="tabpanel" className="mt-5">
              {current === "mine" && <MineTab />}
              {current === "runs" && <RunsTab />}
              {current === "setup" && <SetupTab />}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function Problem({ error }: { error: unknown }) {
  return (
    <p role="alert" className="rounded-lg bg-warn-bg p-4 text-sm text-warn">
      {apiErrorMessage(error)}
    </p>
  );
}

// ------------------------------------------------------------ payslips

function MineTab() {
  const mine = useGetMyPayslipsQuery();
  const [open, setOpen] = useState<string | null>(null);
  if (mine.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (mine.error || !mine.data) return <Problem error={mine.error} />;
  if (!mine.data.staffMember) return <p className="text-sm text-muted">Your account is not linked to a staff record, so you have no payslip.</p>;
  const shown = mine.data.payslips.find((p) => p.id === open) ?? mine.data.payslips[0];
  if (!shown) return <p className="text-sm text-muted">No payslip yet. Payslips appear here once a payroll is approved.</p>;
  return (
    <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
      <ul className="space-y-1 print:hidden">
        {mine.data.payslips.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => setOpen(p.id)}
              className={`w-full rounded-lg px-3 py-2 text-left text-sm ${p.id === shown.id ? "bg-brand-tint font-semibold text-brand" : "hover:bg-ground"}`}
            >
              {monthName(p.month)}
              <span className="block text-xs text-muted">{francs(p.net)}</span>
            </button>
          </li>
        ))}
      </ul>
      <PayslipCard slip={shown} />
    </div>
  );
}

function PayslipCard({ slip, onClose }: { slip: Payslip; onClose?: () => void }) {
  const row = (label: string, amount: number, strong = false) => (
    <tr className={strong ? "border-t-2 border-ink font-semibold" : "border-t border-line"}>
      <td className="py-1.5">{label}</td>
      <td className="py-1.5 text-right">{francs(amount)}</td>
    </tr>
  );
  return (
    <div className="max-w-xl">
      <div className="rounded-xl border border-line bg-white p-6 print:border-0">
        <p className="text-center text-sm text-muted">{slip.school}</p>
        <p className="text-center text-lg font-semibold">Payslip · {monthName(slip.month)}</p>
        <p className="text-center text-xs text-muted">
          {slip.number}
          {slip.runStatus !== "approved" && ` · ${slip.runStatus.toUpperCase()}`}
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted">Name</dt>
          <dd>{slip.staffMember.name}</dd>
          <dt className="text-muted">Staff number</dt>
          <dd>{slip.staffMember.staffNumber}</dd>
          <dt className="text-muted">Position</dt>
          <dd>{slip.staffMember.position}</dd>
          <dt className="text-muted">Scale</dt>
          <dd>
            {slip.scale.code} · {slip.scale.name}
          </dd>
          <dt className="text-muted">Days worked</dt>
          <dd>
            {slip.workingDays - slip.unpaidDays} of {slip.workingDays}
          </dd>
        </dl>
        <p className="mt-5 text-xs font-semibold tracking-wide text-muted uppercase">Earnings</p>
        <table className="w-full text-sm">
          <tbody>
            {row("Basic salary", slip.basic)}
            {slip.allowances.map((a) => (
              <tr key={a.name} className="border-t border-line">
                <td className="py-1.5">{a.name} allowance</td>
                <td className="py-1.5 text-right">{francs(a.amount)}</td>
              </tr>
            ))}
            {slip.absenceDeduction > 0 && (
              <tr className="border-t border-line">
                <td className="py-1.5">Unpaid days ({slip.unpaidDays})</td>
                <td className="py-1.5 text-right">− {francs(slip.absenceDeduction)}</td>
              </tr>
            )}
            {row("Gross pay", slip.gross, true)}
          </tbody>
        </table>
        <p className="mt-5 text-xs font-semibold tracking-wide text-muted uppercase">Deductions</p>
        <table className="w-full text-sm">
          <tbody>
            {slip.deductions.map((d) => (
              <tr key={d.code} className="border-t border-line">
                <td className="py-1.5">{d.name}</td>
                <td className="py-1.5 text-right">{francs(d.amount)}</td>
              </tr>
            ))}
            {row("Total deductions", slip.totalDeductions, true)}
          </tbody>
        </table>
        <div className="mt-5 flex items-center justify-between rounded-lg bg-ground px-4 py-3">
          <span className="font-semibold">Net pay</span>
          <span className="text-xl font-semibold">{francs(slip.net)}</span>
        </div>
      </div>
      <div className="mt-3 flex gap-2 print:hidden">
        <button type="button" onClick={() => window.print()} className={smallPrimaryButton}>
          Print or save as PDF
        </button>
        {onClose && (
          <button type="button" onClick={onClose} className={smallButton}>
            Back to the payroll
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- runs

function RunsTab() {
  const runs = useGetPayrollRunsQuery();
  const canRun = useCan(PERMISSIONS.payrollRun);
  const [create, creating] = useCreatePayrollRunMutation();
  const [month, setMonth] = useState(thisMonth());
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);

  async function compute(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const made = await create(month).unwrap();
      setOpen(made.run.id);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  if (open) return <RunDetail id={open} onBack={() => setOpen(null)} />;
  if (runs.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (runs.error || !runs.data) return <Problem error={runs.error} />;
  return (
    <div className="space-y-5">
      {canRun && (
        <form onSubmit={compute} className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-white p-4">
          <label className="block text-xs font-medium text-muted">
            Month
            <input type="month" value={month} required onChange={(e) => setMonth(e.target.value)} className={`${selectClass} w-44`} />
          </label>
          <button type="submit" disabled={creating.isLoading} className={smallPrimaryButton}>
            {creating.isLoading ? "Computing…" : "Compute the payroll"}
          </button>
          <p className="text-xs text-muted">A draft is computed from today&apos;s scales, allowances, deductions and unpaid days.</p>
        </form>
      )}
      <Notice message={message} />
      {runs.data.length === 0 ? (
        <p className="text-sm text-muted">No payroll yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full text-sm">
            <thead className="bg-ground text-left text-xs text-muted">
              <tr>
                <th className="px-4 py-2">Month</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Staff</th>
                <th className="px-4 py-2 text-right">Gross</th>
                <th className="px-4 py-2 text-right">Deductions</th>
                <th className="px-4 py-2 text-right">Net pay</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {runs.data.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="px-4 py-2 font-medium">{monthName(r.month)}</td>
                  <td className="px-4 py-2">
                    <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                  </td>
                  <td className="px-4 py-2 text-right">{r.staff}</td>
                  <td className="px-4 py-2 text-right">{francs(r.gross)}</td>
                  <td className="px-4 py-2 text-right">{francs(r.totalDeductions)}</td>
                  <td className="px-4 py-2 text-right font-semibold">{francs(r.net)}</td>
                  <td className="px-4 py-2 text-right">
                    <button type="button" onClick={() => setOpen(r.id)} className={smallButton}>
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RunDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const detail = useGetPayrollRunQuery(id);
  const canRun = useCan(PERMISSIONS.payrollRun);
  const canApprove = useCan(PERMISSIONS.payrollApprove);
  const [act, acting] = usePayrollRunActionMutation();
  const [discard] = useDiscardPayrollRunMutation();
  const [download] = useDownloadPayrollRegisterMutation();
  const [slip, setSlip] = useState<Payslip | null>(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<Message>(null);

  if (detail.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (detail.error || !detail.data) return <Problem error={detail.error} />;
  const { run, payslips, missing } = detail.data;
  if (slip) return <PayslipCard slip={slip} onClose={() => setSlip(null)} />;

  async function go(action: "recompute" | "approve" | "cancel") {
    setMessage(null);
    try {
      await act({ id, action, reason: action === "cancel" ? reason : undefined }).unwrap();
      setMessage({ kind: "ok", text: action === "approve" ? "Approved. Staff can now see their payslips." : action === "cancel" ? "The payroll is cancelled." : "Computed again." });
      setReason("");
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function drop() {
    setMessage(null);
    try {
      await discard(id).unwrap();
      onBack();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function csv(r: PayrollRun) {
    setMessage(null);
    try {
      const text = await download(r.id).unwrap();
      const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `payroll-${r.month}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onBack} className={smallButton}>
          ← All payrolls
        </button>
        <h2 className="text-xl font-semibold">{monthName(run.month)}</h2>
        <Badge tone={STATUS[run.status].tone}>{STATUS[run.status].label}</Badge>
        <span className="text-xs text-muted">
          {run.workingDays} working days · computed by {run.computedBy}
          {run.approved && ` · approved by ${run.approved.by ?? "—"}`}
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ["Staff paid", String(run.staff)],
          ["Gross pay", francs(run.gross)],
          ["Deductions", francs(run.totalDeductions)],
          ["Net pay", francs(run.net)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-line bg-white p-4">
            <p className="text-xs text-muted">{label}</p>
            <p className="mt-1 text-xl font-semibold">{value}</p>
          </div>
        ))}
      </div>
      {run.cancelled && (
        <p className="rounded-lg bg-err-bg px-3 py-2 text-sm text-err">
          Cancelled by {run.cancelled.by ?? "—"}: {run.cancelled.reason}
        </p>
      )}
      {missing.length > 0 && (
        <p className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
          Not in this payroll (no pay set up): {missing.map((m) => m.name).join(", ")}.
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <button type="button" onClick={() => csv(run)} className={smallButton}>
          Download the register (CSV)
        </button>
        {run.status === "draft" && canRun && (
          <>
            <button type="button" disabled={acting.isLoading} onClick={() => go("recompute")} className={smallButton}>
              Compute again
            </button>
            <button type="button" onClick={drop} className={dangerButton}>
              Discard the draft
            </button>
          </>
        )}
        {run.status === "draft" && canApprove && (
          <button type="button" disabled={acting.isLoading} onClick={() => go("approve")} className={smallPrimaryButton}>
            Approve and lock
          </button>
        )}
        {run.status === "approved" && canApprove && (
          <>
            <Field label="Reason to cancel" value={reason} onChange={setReason} width="w-72" required={false} />
            <button type="button" disabled={acting.isLoading} onClick={() => go("cancel")} className={dangerButton}>
              Cancel the payroll
            </button>
          </>
        )}
      </div>
      <Notice message={message} />
      <div className="overflow-x-auto rounded-xl border border-line bg-white">
        <table className="w-full text-sm">
          <thead className="bg-ground text-left text-xs text-muted">
            <tr>
              <th className="px-4 py-2">Staff</th>
              <th className="px-4 py-2">Scale</th>
              <th className="px-4 py-2 text-right">Basic</th>
              <th className="px-4 py-2 text-right">Allowances</th>
              <th className="px-4 py-2 text-right">Unpaid days</th>
              <th className="px-4 py-2 text-right">Gross</th>
              <th className="px-4 py-2 text-right">Deductions</th>
              <th className="px-4 py-2 text-right">Net</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {payslips.map((p) => (
              <tr key={p.id} className="border-t border-line">
                <td className="px-4 py-2">
                  <span className="font-medium">{p.staffMember.name}</span>
                  <span className="block text-xs text-muted">
                    {p.staffMember.staffNumber} · {p.staffMember.position}
                  </span>
                </td>
                <td className="px-4 py-2">{p.scale.code}</td>
                <td className="px-4 py-2 text-right">{francs(p.basic)}</td>
                <td className="px-4 py-2 text-right">{francs(p.allowancesTotal)}</td>
                <td className="px-4 py-2 text-right">{p.unpaidDays || "—"}</td>
                <td className="px-4 py-2 text-right">{francs(p.gross)}</td>
                <td className="px-4 py-2 text-right">{francs(p.totalDeductions)}</td>
                <td className="px-4 py-2 text-right font-semibold">{francs(p.net)}</td>
                <td className="px-4 py-2 text-right">
                  <button type="button" onClick={() => setSlip(p)} className={smallButton}>
                    Payslip
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// --------------------------------------------------------------- setup

function SetupTab() {
  const setup = useGetPayrollSetupQuery();
  if (setup.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (setup.error || !setup.data) return <Problem error={setup.error} />;
  return (
    <div className="space-y-8">
      <ScalesSection data={setup.data} />
      <StaffSection data={setup.data} />
      <DeductionsSection key={JSON.stringify(setup.data.deductions)} data={setup.data} />
    </div>
  );
}

function ScalesSection({ data }: { data: PayrollSetup }) {
  const [save, saving] = useSaveScaleMutation();
  const [remove] = useRemoveScaleMutation();
  const [form, setForm] = useState({ code: "", name: "", basicSalary: "" });
  const [message, setMessage] = useState<Message>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const row = await save({ code: form.code, name: form.name, basicSalary: Number(form.basicSalary) }).unwrap();
      setForm({ code: "", name: "", basicSalary: "" });
      setMessage({ kind: "ok", text: `Scale ${row.code} saved.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function drop(id: string) {
    setMessage(null);
    try {
      await remove(id).unwrap();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <section>
      <h2 className="text-lg font-semibold">Salary scales</h2>
      <p className="text-sm text-muted">The basic monthly salary of each grade. Saving an existing code changes it.</p>
      <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-white">
        <table className="w-full text-sm">
          <tbody>
            {data.scales.map((s) => (
              <tr key={s.id} className="border-t border-line first:border-t-0">
                <td className="px-4 py-2 font-medium">{s.code}</td>
                <td className="px-4 py-2">{s.name}</td>
                <td className="px-4 py-2 text-right">{francs(s.basicSalary)}</td>
                <td className="px-4 py-2 text-right text-xs text-muted">{s.staff} staff</td>
                <td className="px-4 py-2 text-right">
                  <button type="button" onClick={() => setForm({ code: s.code, name: s.name, basicSalary: String(s.basicSalary) })} className={smallButton}>
                    Edit
                  </button>{" "}
                  <button type="button" onClick={() => drop(s.id)} disabled={s.staff > 0} className={dangerButton}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
            {data.scales.length === 0 && (
              <tr>
                <td className="px-4 py-3 text-muted">No scale yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-3">
        <Field label="Code" value={form.code} onChange={(code) => setForm({ ...form, code })} width="w-24" placeholder="T2" />
        <Field label="Name" value={form.name} onChange={(name) => setForm({ ...form, name })} width="w-64" placeholder="Teacher, grade 2" />
        <Field label="Basic salary (FCFA)" type="number" value={form.basicSalary} onChange={(basicSalary) => setForm({ ...form, basicSalary })} width="w-44" />
        <button type="submit" disabled={saving.isLoading} className={smallPrimaryButton}>
          Save scale
        </button>
      </form>
      <Notice message={message} />
    </section>
  );
}

function StaffSection({ data }: { data: PayrollSetup }) {
  const [editing, setEditing] = useState<StaffPay | null>(null);
  const withPay = data.staff.filter((s) => s.pay).length;
  return (
    <section>
      <h2 className="text-lg font-semibold">Staff pay</h2>
      <p className="text-sm text-muted">
        {withPay} of {data.staff.length} active staff have their pay set up. Staff without pay are left out of the payroll.
      </p>
      <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-white">
        <table className="w-full text-sm">
          <tbody>
            {data.staff.map((s) => (
              <tr key={s.staffMember.id} className="border-t border-line first:border-t-0 align-top">
                <td className="px-4 py-2">
                  <span className="font-medium">{s.staffMember.name}</span>
                  <span className="block text-xs text-muted">
                    {s.staffMember.staffNumber} · {s.staffMember.position}
                  </span>
                </td>
                <td className="px-4 py-2">{s.pay ? s.pay.scaleCode : <span className="text-warn">Not set</span>}</td>
                <td className="px-4 py-2 text-right">{s.pay ? francs(s.pay.basicSalary) : "—"}</td>
                <td className="px-4 py-2 text-xs text-muted">{s.pay?.allowances.map((a) => `${a.name} ${francs(a.amount)}`).join(" · ")}</td>
                <td className="px-4 py-2 text-right">
                  <button type="button" onClick={() => setEditing(s)} disabled={data.scales.length === 0} className={smallButton}>
                    {s.pay ? "Change" : "Set pay"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <StaffPayForm key={editing.staffMember.id} line={editing} data={data} onDone={() => setEditing(null)} />}
    </section>
  );
}

function StaffPayForm({ line, data, onDone }: { line: StaffPay; data: PayrollSetup; onDone: () => void }) {
  const [save, saving] = useSaveStaffPayMutation();
  const [scaleId, setScaleId] = useState(line.pay?.salaryScaleId ?? data.scales[0]?.id ?? "");
  const [rows, setRows] = useState<{ name: string; amount: string }[]>(
    (line.pay?.allowances ?? []).map((a) => ({ name: a.name, amount: String(a.amount) })),
  );
  const [message, setMessage] = useState<Message>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const allowances: Allowance[] = rows.filter((r) => r.name.trim()).map((r) => ({ name: r.name, amount: Number(r.amount) }));
    try {
      await save({ staffMemberId: line.staffMember.id, salaryScaleId: scaleId, allowances }).unwrap();
      onDone();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 max-w-xl space-y-3 rounded-xl border border-brand/40 bg-white p-4">
      <p className="font-semibold">{line.staffMember.name}</p>
      <label className="block text-xs font-medium text-muted">
        Scale
        <select value={scaleId} onChange={(e) => setScaleId(e.target.value)} className={selectClass}>
          {data.scales.map((s) => (
            <option key={s.id} value={s.id}>
              {s.code} · {s.name} · {francs(s.basicSalary)}
            </option>
          ))}
        </select>
      </label>
      <div>
        <p className="text-xs font-medium text-muted">Monthly allowances</p>
        {rows.map((r, i) => (
          <div key={i} className="mt-1 flex gap-2">
            <input aria-label="Allowance" value={r.name} placeholder="Housing" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={inputClass} />
            <input
              aria-label="Amount"
              type="number"
              min={1}
              value={r.amount}
              onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))}
              className={`${inputClass} w-36`}
            />
            <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))} className={dangerButton}>
              ✕
            </button>
          </div>
        ))}
        <button type="button" onClick={() => setRows([...rows, { name: "", amount: "" }])} className={`${smallButton} mt-2`}>
          Add an allowance
        </button>
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={saving.isLoading} className={smallPrimaryButton}>
          Save
        </button>
        <button type="button" onClick={onDone} className={smallButton}>
          Close
        </button>
      </div>
      <Notice message={message} />
    </form>
  );
}

const KINDS: { value: DeductionKind; label: string }[] = [
  { value: "percent", label: "Percentage" },
  { value: "fixed", label: "Fixed amount" },
  { value: "brackets", label: "Progressive bands" },
];

function DeductionsSection({ data }: { data: PayrollSetup }) {
  const [save, saving] = useSavePayrollSettingsMutation();
  const [rules, setRules] = useState<DeductionRule[]>(data.deductions);
  const [absencesUnpaid, setAbsencesUnpaid] = useState(data.absencesUnpaid);
  const [fourEyes, setFourEyes] = useState(data.fourEyes ?? false);
  const [message, setMessage] = useState<Message>(null);
  const change = (i: number, patch: Partial<DeductionRule>) => setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const num = (v: string) => (v.trim() === "" ? null : Number(v));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await save({ deductions: rules, absencesUnpaid, fourEyes }).unwrap();
      setMessage({ kind: "ok", text: "Deductions saved. They apply to the next payroll computed." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <section>
      <h2 className="text-lg font-semibold">Deductions</h2>
      <p className="text-sm text-muted">
        Computed in this order. A base is the gross pay, the basic salary, or a deduction listed before it. Confirm each rate and band with your accountant.
      </p>
      {!data.configured && rules.length === 0 && (
        <button type="button" onClick={() => setRules(data.example)} className={`${smallButton} mt-3`}>
          Start from the example deductions
        </button>
      )}
      <form onSubmit={submit} className="mt-3 space-y-3">
        {rules.map((r, i) => (
          <div key={i} className="rounded-xl border border-line bg-white p-4">
            <div className="flex flex-wrap items-end gap-3">
              <label className="block w-28 text-xs font-medium text-muted">
                Code
                <input value={r.code} onChange={(e) => change(i, { code: e.target.value.toUpperCase() })} className={`${inputClass} mt-1`} />
              </label>
              <label className="block w-64 text-xs font-medium text-muted">
                Name
                <input value={r.name} onChange={(e) => change(i, { name: e.target.value })} className={`${inputClass} mt-1`} />
              </label>
              <label className="block w-44 text-xs font-medium text-muted">
                Kind
                <select
                  value={r.kind}
                  onChange={(e) => {
                    const kind = e.target.value as DeductionKind;
                    change(i, { kind, brackets: kind === "brackets" ? (r.brackets ?? [{ upTo: null, rate: 0 }]) : null });
                  }}
                  className={selectClass}
                >
                  {KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block w-40 text-xs font-medium text-muted">
                Base
                <select value={r.base} onChange={(e) => change(i, { base: e.target.value })} className={selectClass}>
                  <option value="gross">Gross pay</option>
                  <option value="basic">Basic salary</option>
                  {rules.slice(0, i).map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.code}
                    </option>
                  ))}
                </select>
              </label>
              {r.kind === "percent" && (
                <label className="block w-24 text-xs font-medium text-muted">
                  Rate %
                  <input type="number" step="0.01" value={r.rate ?? ""} onChange={(e) => change(i, { rate: num(e.target.value) })} className={`${inputClass} mt-1`} />
                </label>
              )}
              {r.kind === "fixed" && (
                <label className="block w-32 text-xs font-medium text-muted">
                  Amount (FCFA)
                  <input type="number" value={r.amount ?? ""} onChange={(e) => change(i, { amount: num(e.target.value) })} className={`${inputClass} mt-1`} />
                </label>
              )}
              {r.kind !== "fixed" && (
                <label className="block w-36 text-xs font-medium text-muted">
                  Ceiling of the base
                  <input type="number" value={r.cap ?? ""} placeholder="none" onChange={(e) => change(i, { cap: num(e.target.value) })} className={`${inputClass} mt-1`} />
                </label>
              )}
              <button type="button" onClick={() => setRules(rules.filter((_, j) => j !== i))} className={dangerButton}>
                Remove
              </button>
            </div>
            {r.kind === "brackets" && (
              <div className="mt-3 space-y-1">
                <p className="text-xs text-muted">Each rate applies to the part of the base inside its band.</p>
                {(r.brackets ?? []).map((b, j, all) => (
                  <div key={j} className="flex items-center gap-2 text-sm">
                    <span className="w-40 text-xs text-muted">{j === 0 ? "From 0" : `Above ${francs(all[j - 1].upTo ?? 0)}`}</span>
                    {j < all.length - 1 ? (
                      <input
                        aria-label="Up to"
                        type="number"
                        value={b.upTo ?? ""}
                        onChange={(e) => change(i, { brackets: all.map((x, k) => (k === j ? { ...x, upTo: num(e.target.value) } : x)) })}
                        className={`${inputClass} w-36`}
                      />
                    ) : (
                      <span className="w-36 text-xs text-muted">and above</span>
                    )}
                    <input
                      aria-label="Rate %"
                      type="number"
                      step="0.01"
                      value={b.rate}
                      onChange={(e) => change(i, { brackets: all.map((x, k) => (k === j ? { ...x, rate: Number(e.target.value) } : x)) })}
                      className={`${inputClass} w-24`}
                    />
                    <span className="text-xs text-muted">%</span>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const all = r.brackets ?? [];
                    const before = all.slice(0, -1);
                    const top = before.length > 0 ? (before[before.length - 1].upTo ?? 0) : 0;
                    change(i, { brackets: [...before, { upTo: top + 100_000, rate: all[all.length - 1]?.rate ?? 0 }, { upTo: null, rate: all[all.length - 1]?.rate ?? 0 }] });
                  }}
                  className={smallButton}
                >
                  Add a band
                </button>
              </div>
            )}
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={() => setRules([...rules, { code: "", name: "", kind: "percent", base: "gross", rate: null, amount: null, cap: null, brackets: null }])}
            className={smallButton}
          >
            Add a deduction
          </button>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={absencesUnpaid} onChange={(e) => setAbsencesUnpaid(e.target.checked)} />
            Days marked absent in staff attendance are not paid
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={fourEyes} onChange={(e) => setFourEyes(e.target.checked)} />
            Four-eyes rule: the person who computed a payroll cannot approve it
          </label>
        </div>
        <p className="text-xs text-muted">Approved unpaid leave is always deducted.</p>
        <button type="submit" disabled={saving.isLoading} className={smallPrimaryButton}>
          Save the deductions
        </button>
        <Notice message={message} />
      </form>
    </section>
  );
}

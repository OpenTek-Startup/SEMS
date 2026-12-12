"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { francs } from "@/lib/api/financeApi";
import { useGetReductionsQuery, useGetSiblingsQuery, useSetSiblingsMutation, type Siblings } from "@/lib/api/reductionsApi";
import { Notice, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass =
  "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

/**
 * "Scholarships & siblings": the school's sibling discount for the year, the
 * families it applies to, and every award in force. Awards are granted from a
 * student's statement (Balances & payments).
 */
export function AwardsTab({ canManage }: { canManage: boolean }) {
  const siblings = useGetSiblingsQuery();
  const awards = useGetReductionsQuery();

  if (siblings.isLoading) return <p className="mt-4 text-sm text-muted">Loading…</p>;
  if (siblings.error || !siblings.data) {
    return (
      <p role="alert" className="mt-4 text-sm text-err">
        {apiErrorMessage(siblings.error)}
      </p>
    );
  }
  const d = siblings.data;
  const list = awards.data?.reductions ?? [];
  const totalAwards = list.reduce((t, r) => t + r.amount, 0);

  return (
    <div className="mt-4 grid gap-5 xl:grid-cols-2">
      <section aria-label="Sibling discount" className="rounded-xl border border-line bg-white p-5">
        <h2 className="text-lg font-semibold">Sibling discount · {d.year.name}</h2>
        <p className="mt-1 text-sm text-muted">
          Children enrolled this year who share a parent account or a guardian phone number are one family. The child with the highest fees pays in full; the others get the rate below on
          what is left after their own awards.
        </p>
        {canManage ? <PolicyForm d={d} /> : <PolicySummary d={d} />}
        <h3 className="mt-5 text-xs font-semibold uppercase tracking-wider text-muted">Families ({d.families.length})</h3>
        {d.families.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No two enrolled students share a parent account or a guardian phone.</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {d.families.map((f) => (
              <li key={f.family} className="rounded-lg border border-line p-3 text-sm">
                <p className="text-xs text-muted">Family {f.family}{f.guardian ? ` · ${f.guardian}` : ""}</p>
                <ul className="mt-1 space-y-0.5">
                  {f.members.map((m) => (
                    <li key={m.student.id} className="flex justify-between gap-3">
                      <span>
                        {m.rank}. {m.student.fullName} <span className="text-xs text-muted">{m.section}</span>
                      </span>
                      <span className="font-mono text-xs">{m.percent > 0 ? `${m.percent}% · − ${francs(m.discount)}` : m.rank === 1 ? "pays in full" : "—"}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Awards" className="rounded-xl border border-line bg-white p-5">
        <h2 className="text-lg font-semibold">Scholarships &amp; bursaries in force</h2>
        <p className="mt-1 text-sm text-muted">
          {list.length} award{list.length === 1 ? "" : "s"}, {francs(totalAwards)} off this year. Grant or revoke one from the student&apos;s statement in Balances &amp; payments.
        </p>
        {list.length > 0 && (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="py-1 pr-2 font-medium">Student</th>
                  <th className="py-1 pr-2 font-medium">Award</th>
                  <th className="py-1 pr-2 font-medium">Rate</th>
                  <th className="py-1 text-right font-medium">This year</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.map((r) => (
                  <tr key={r.id}>
                    <td className="py-1.5 pr-2">
                      {r.student.fullName} <span className="block font-mono text-xs text-muted">{r.student.matricule}</span>
                    </td>
                    <td className="py-1.5 pr-2">
                      {r.label} <span className="block text-xs text-muted">{r.kindLabel}</span>
                    </td>
                    <td className="py-1.5 pr-2 text-xs">
                      {r.mode === "percent" ? `${r.value}%` : francs(r.value)} on {r.feeItem ? r.feeItem.name : "all fees"}
                    </td>
                    <td className="py-1.5 text-right font-mono">{francs(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function PolicySummary({ d }: { d: Siblings }) {
  if (!d.policy) return <p className="mt-3 text-sm">No sibling discount this year.</p>;
  return (
    <p className="mt-3 text-sm">
      Second child {d.policy.secondPercent}% · third child and after {d.policy.thirdPercent}% · on{" "}
      {d.policy.feeItemIds.length === 0 ? "every fee" : d.fees.filter((f) => d.policy!.feeItemIds.includes(f.id)).map((f) => f.name).join(", ")}
    </p>
  );
}

function PolicyForm({ d }: { d: Siblings }) {
  const [second, setSecond] = useState(String(d.policy?.secondPercent ?? 0));
  const [third, setThird] = useState(String(d.policy?.thirdPercent ?? 0));
  const [picked, setPicked] = useState<string[]>(d.policy?.feeItemIds ?? []);
  const [message, setMessage] = useState<Message>(null);
  const [save, { isLoading }] = useSetSiblingsMutation();
  const names = [...new Set(d.fees.map((f) => f.name))];

  /** Fee items share names across classes ("Tuition, 1st instalment"): one box per name. */
  const idsOf = (name: string) => d.fees.filter((f) => f.name === name).map((f) => f.id);
  const toggle = (name: string, on: boolean) => {
    const ids = idsOf(name);
    setPicked((p) => (on ? [...new Set([...p, ...ids])] : p.filter((id) => !ids.includes(id))));
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await save({ secondPercent: Number(second), thirdPercent: Number(third), feeItemIds: picked }).unwrap();
      setMessage({ kind: "ok", text: "Sibling discount saved. Every balance now uses it." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-3">
      <div className="flex flex-wrap gap-3">
        <label className="block w-40 text-xs font-medium text-muted">
          Second child (%)
          <input type="number" min={0} max={100} value={second} onChange={(e) => setSecond(e.target.value)} required className={inputClass} />
        </label>
        <label className="block w-48 text-xs font-medium text-muted">
          Third child and after (%)
          <input type="number" min={0} max={100} value={third} onChange={(e) => setThird(e.target.value)} required className={inputClass} />
        </label>
      </div>
      <fieldset>
        <legend className="text-xs font-medium text-muted">On these fees (none ticked: every fee)</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {names.map((n) => (
            <label key={n} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={idsOf(n).every((id) => picked.includes(id))} onChange={(e) => toggle(n, e.target.checked)} /> {n}
            </label>
          ))}
        </div>
      </fieldset>
      <button type="submit" className={smallPrimaryButton} disabled={isLoading}>
        Save the sibling discount
      </button>
      {d.policy && <p className="text-xs text-muted">Last changed by {d.policy.updatedByName} on {new Date(d.policy.updatedAt).toLocaleDateString()}.</p>}
      <Notice message={message} />
    </form>
  );
}

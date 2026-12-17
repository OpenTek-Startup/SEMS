"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useGetGradingQuery, useSaveGradingMutation, type GradingProfile } from "@/lib/api/resultsApi";
import { Notice, smallButton, smallPrimaryButton, type Message } from "./academicUi";

const TIER_LABEL: Record<GradingProfile["tier"], string> = {
  primary: "Primary school",
  secondary: "Secondary school",
  university: "University",
};

type Grid = { label: string; scale: number; passMark: number; bands: { min: number; letter: string; points: number; remark: string }[] };

/** The two ready-made university grids (the same as the server's UNIVERSITY_GRIDS). */
const UNIVERSITY_GRIDS: Grid[] = [
  {
    label: "Anglophone universities (Buea, Bamenda): out of 100",
    scale: 100,
    passMark: 50,
    bands: [
      { min: 80, letter: "A", points: 4, remark: "Excellent" },
      { min: 70, letter: "B+", points: 3.5, remark: "Very good" },
      { min: 60, letter: "B", points: 3, remark: "Good" },
      { min: 55, letter: "C+", points: 2.5, remark: "Fair" },
      { min: 50, letter: "C", points: 2, remark: "Average" },
      { min: 45, letter: "D+", points: 1.5, remark: "Below average" },
      { min: 40, letter: "D", points: 1, remark: "Poor" },
      { min: 0, letter: "F", points: 0, remark: "Fail" },
    ],
  },
  {
    label: "Francophone LMD: out of 20",
    scale: 20,
    passMark: 10,
    bands: [
      { min: 16, letter: "A", points: 4, remark: "Excellent" },
      { min: 15, letter: "A-", points: 3.7, remark: "Very good" },
      { min: 14, letter: "B+", points: 3.3, remark: "Good" },
      { min: 13, letter: "B", points: 3, remark: "Fairly good" },
      { min: 12, letter: "B-", points: 2.7, remark: "Fairly good" },
      { min: 11, letter: "C+", points: 2.3, remark: "Pass" },
      { min: 10, letter: "C", points: 2, remark: "Pass" },
      { min: 9, letter: "C-", points: 1.7, remark: "Fail" },
      { min: 8, letter: "D", points: 1.3, remark: "Fail" },
      { min: 6, letter: "E", points: 1, remark: "Fail" },
      { min: 0, letter: "F", points: 0, remark: "Fail" },
    ],
  },
];

/** Which ready-made grid a university profile is on, if any. */
function gridOf(g: GradingProfile): string | null {
  const grid = UNIVERSITY_GRIDS.find((x) => x.scale === g.scale && x.bands.length === g.bands.length && x.bands.every((b, i) => b.min === g.bands[i].min && b.letter === g.bands[i].letter && b.points === g.bands[i].points));
  return grid ? grid.label : null;
}

const WEIGHTING_LABEL: Record<GradingProfile["weighting"], string> = {
  coefficient: "Subject coefficients",
  equal: "Every subject the same",
  credits: "Course credits",
};

const inputClass = "h-9 w-full rounded border border-line bg-white px-2 text-sm text-ink outline-none focus:border-brand";

/** "16 – 20", "15 – 15.99", "below 6". */
function rangeOf(bands: GradingProfile["bands"], i: number, scale: number): string {
  const min = bands[i].min;
  const upper = i === 0 ? scale : Math.round((bands[i - 1].min - 0.01) * 100) / 100;
  return min === 0 && i > 0 ? `below ${bands[i - 1].min}` : `${min} – ${upper}`;
}

/**
 * The school's grading (Academic structure → Grading): how marks become
 * averages, remarks and, for a university, letter grades and the GPA. Every
 * school starts with its tier's default; holders of academic.structure.manage
 * can change the pass mark, ranks and grade bands, or go back to the default.
 * Published results keep the grading they were computed with until republished.
 */
export default function GradingPanel({ canManage, resultsActive }: { canManage: boolean; resultsActive: boolean }) {
  const grading = useGetGradingQuery(undefined, { skip: !resultsActive });
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  if (!resultsActive) {
    return <p className="rounded-lg bg-ground p-4 text-sm text-muted">Grading applies to results. The Results module is not active for your school.</p>;
  }
  if (grading.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (grading.error || !grading.data) {
    return (
      <p role="alert" className="text-sm text-err">
        {grading.error ? apiErrorMessage(grading.error) : "The grading could not be loaded."}
      </p>
    );
  }
  const g = grading.data;

  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted">
          {g.tier === "university"
            ? "How marks become results in your university: each course mark (continuous assessment and exam together) gets a letter grade and grade points, and the GPA is weighted by credits. It starts from the grid of the anglophone universities, out of 100; you can choose the francophone LMD grid (out of 20) or change the pass mark and the bands."
            : `How marks become results in your school. It starts from the default of a ${TIER_LABEL[g.tier].toLowerCase()}; you can change the pass mark, ranks and grade bands.`}{" "}
          Results already published keep their grading until you republish them.
        </p>
        {canManage && !editing && (
          <button type="button" className={smallButton} onClick={() => setEditing(true)}>
            Change the grading
          </button>
        )}
      </div>
      <Notice message={message} />

      {editing ? (
        <GradingForm
          profile={g}
          onDone={(m) => {
            setEditing(false);
            setMessage(m);
          }}
        />
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <div className="rounded-xl border border-line bg-white p-5 text-sm">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Rules</h3>
            <dl className="mt-2 space-y-2">
              <Rule label="Kind of school" value={TIER_LABEL[g.tier]} />
              {g.tier === "university" && <Rule label="Grid" value={gridOf(g) ?? "Your own bands"} />}
              <Rule label="Marks out of" value={String(g.scale)} />
              <Rule label="Pass mark" value={`${g.passMark} / ${g.scale}`} />
              <Rule label={g.tier === "university" ? "Weight of a course" : "Weight of a subject"} value={WEIGHTING_LABEL[g.weighting]} />
              <Rule label={g.tier === "university" ? "Ranks" : "Class ranks"} value={g.ranking ? "Shown" : "Not shown"} />
              <Rule label="Letter grades and GPA" value={g.gpa ? "Yes, GPA on 4.00 weighted by credits" : "No"} />
            </dl>
          </div>
          <BandsTable profile={g} />
        </div>
      )}
    </section>
  );
}

function Rule({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 border-t border-line pt-2 first:border-t-0 first:pt-0">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}

/** The grade bands, highest first. */
export function BandsTable({ profile: g }: { profile: GradingProfile }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-white">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-line bg-ground text-xs uppercase tracking-wider text-muted">
          <tr>
            <th className="px-4 py-2 font-semibold">Average</th>
            {g.gpa && <th className="px-4 py-2 font-semibold">Grade</th>}
            {g.gpa && <th className="px-4 py-2 text-right font-semibold">Grade points</th>}
            <th className="px-4 py-2 font-semibold">Remark</th>
            <th className="px-4 py-2 font-semibold">Result</th>
          </tr>
        </thead>
        <tbody>
          {g.bands.map((b, i) => (
            <tr key={`${b.min}-${i}`} className="border-b border-line last:border-0">
              <td className="px-4 py-1.5 font-mono text-xs">{rangeOf(g.bands, i, g.scale)}</td>
              {g.gpa && <td className="px-4 py-1.5 font-semibold">{b.letter}</td>}
              {g.gpa && <td className="px-4 py-1.5 text-right font-mono">{b.points?.toFixed(2)}</td>}
              <td className="px-4 py-1.5">{b.remark}</td>
              <td className="px-4 py-1.5 text-xs">
                {b.min >= g.passMark ? <span className="text-ok">Pass</span> : <span className="text-err">Below the pass mark</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type BandRow = { min: string; remark: string; letter: string; points: string };

/** Edit the pass mark, ranks, scale and bands; or go back to the tier's default. */
function GradingForm({ profile: g, onDone }: { profile: GradingProfile; onDone: (m: Message) => void }) {
  const [save, saving] = useSaveGradingMutation();
  const [scale, setScale] = useState(String(g.scale));
  const [passMark, setPassMark] = useState(String(g.passMark));
  const [ranking, setRanking] = useState(g.ranking);
  const [bands, setBands] = useState<BandRow[]>(
    g.bands.map((b) => ({ min: String(b.min), remark: b.remark, letter: b.letter ?? "", points: b.points === undefined ? "" : String(b.points) })),
  );
  const [error, setError] = useState<string | null>(null);

  const change = (i: number, field: keyof BandRow, value: string) =>
    setBands((rows) => rows.map((r, k) => (k === i ? { ...r, [field]: value } : r)));

  /** Fills the form with a ready-made grid (saved only with "Save the grading"). */
  const applyGrid = (grid: Grid) => {
    setScale(String(grid.scale));
    setPassMark(String(grid.passMark));
    setBands(grid.bands.map((b) => ({ min: String(b.min), remark: b.remark, letter: b.letter, points: String(b.points) })));
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    try {
      await save({
        scale: Number(scale),
        passMark: Number(passMark.replace(",", ".")),
        ranking,
        bands: bands.map((b) => ({
          min: Number(b.min.replace(",", ".")),
          remark: b.remark,
          ...(g.gpa ? { letter: b.letter, points: Number(b.points.replace(",", ".")) } : {}),
        })),
      }).unwrap();
      onDone({ kind: "ok", text: "Grading saved. Results not yet published use it now." });
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  async function reset() {
    if (!window.confirm("Go back to the default grading of your kind of school? Your bands and pass mark are replaced.")) return;
    setError(null);
    try {
      await save({}).unwrap();
      onDone({ kind: "ok", text: "Back to the default grading." });
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 rounded-xl border border-line bg-white p-5">
      {g.tier === "university" && (
        <div className="mb-4 rounded-lg bg-ground p-3">
          <p className="text-xs font-medium text-muted">Start from a ready-made grid, then save:</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {UNIVERSITY_GRIDS.map((grid) => (
              <button key={grid.label} type="button" className={smallButton} onClick={() => applyGrid(grid)}>
                {grid.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-4">
        <label className="block w-40 text-xs font-medium text-muted">
          Marks out of
          <select value={scale} onChange={(e) => setScale(e.target.value)} className={`mt-1 ${inputClass} h-10`}>
            {["10", "20", "100"].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="block w-40 text-xs font-medium text-muted">
          Pass mark
          <input value={passMark} onChange={(e) => setPassMark(e.target.value)} inputMode="decimal" className={`mt-1 ${inputClass} h-10`} />
        </label>
        <label className="flex h-10 items-center gap-2 text-sm">
          <input type="checkbox" checked={ranking} onChange={(e) => setRanking(e.target.checked)} />
          {g.tier === "university" ? "Show ranks" : "Show class ranks"}
        </label>
      </div>

      <h3 className="mt-5 text-xs font-semibold uppercase tracking-wider text-muted">Grade bands, highest first</h3>
      <p className="mt-1 text-xs text-muted">
        Each band starts at its average and runs up to the band above. The last band must start at 0.
        {g.gpa && " Each band needs a letter grade and its grade points (0 to 5)."}
      </p>
      <table className="mt-2 w-full text-sm">
        <thead className="text-xs text-muted">
          <tr>
            <th className="w-28 py-1 text-left font-medium">From</th>
            {g.gpa && <th className="w-20 py-1 text-left font-medium">Grade</th>}
            {g.gpa && <th className="w-24 py-1 text-left font-medium">Points</th>}
            <th className="py-1 text-left font-medium">Remark</th>
            <th className="w-10" />
          </tr>
        </thead>
        <tbody>
          {bands.map((b, i) => (
            <tr key={i}>
              <td className="py-1 pr-2">
                <input aria-label={`Band ${i + 1} from`} value={b.min} onChange={(e) => change(i, "min", e.target.value)} inputMode="decimal" className={inputClass} />
              </td>
              {g.gpa && (
                <td className="py-1 pr-2">
                  <input aria-label={`Band ${i + 1} grade`} value={b.letter} onChange={(e) => change(i, "letter", e.target.value)} maxLength={3} className={inputClass} />
                </td>
              )}
              {g.gpa && (
                <td className="py-1 pr-2">
                  <input aria-label={`Band ${i + 1} points`} value={b.points} onChange={(e) => change(i, "points", e.target.value)} inputMode="decimal" className={inputClass} />
                </td>
              )}
              <td className="py-1 pr-2">
                <input aria-label={`Band ${i + 1} remark`} value={b.remark} onChange={(e) => change(i, "remark", e.target.value)} maxLength={40} className={inputClass} />
              </td>
              <td className="py-1 text-right">
                <button
                  type="button"
                  aria-label={`Remove band ${i + 1}`}
                  disabled={bands.length <= 2}
                  onClick={() => setBands((rows) => rows.filter((_, k) => k !== i))}
                  className="h-9 w-9 rounded text-muted hover:bg-err-bg hover:text-err disabled:opacity-40"
                >
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {bands.length < 15 && (
        <button
          type="button"
          className={`${smallButton} mt-2`}
          onClick={() => setBands((rows) => [...rows, { min: "0", remark: "", letter: "", points: "0" }])}
        >
          Add a band
        </button>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-err-bg p-3 text-sm text-err">
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-between gap-2">
        <div className="flex gap-2">
          <button type="submit" disabled={saving.isLoading} className={smallPrimaryButton}>
            {saving.isLoading ? "Saving…" : "Save the grading"}
          </button>
          <button type="button" className={smallButton} onClick={() => onDone(null)}>
            Cancel
          </button>
        </div>
        <button type="button" className={smallButton} disabled={saving.isLoading} onClick={() => void reset()}>
          Back to the default
        </button>
      </div>
    </form>
  );
}

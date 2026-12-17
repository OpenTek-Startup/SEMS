/**
 * Grading profiles: how a school turns marks into results (SRS FR-AC-05).
 * Pure rules, no Nest or Prisma, so every rule is unit-tested.
 *
 * Every school gets the default profile of its tier, and may override parts
 * of it (stored as JSON on the school, checked by checkGradingOverride):
 *
 *  - primary:    marks /20, every subject weighs the same, ranks, remarks.
 *  - secondary:  marks /20, subject coefficients, ranks, remarks (Cameroon GCE / BEPC style).
 *  - university: marks /100 (the grid of the anglophone universities, Buea
 *                and Bamenda: A from 80, B+ 70, B 60, C+ 55, C 50, D+ 45,
 *                D 40, F below), courses weighted by their credits, a letter
 *                grade and grade points (GPA on 4.00) for each course,
 *                credits earned for each course at the pass mark (50, C) or
 *                more, no ranks. The francophone LMD grid on /20 is the other
 *                ready-made choice (UNIVERSITY_GRIDS). A university that saved
 *                changes before /100 became the default keeps /20.
 *
 * The subject's coefficient field holds the coefficient (secondary) or the
 * credit value (university); primary ignores it.
 */

export type Tier = 'primary' | 'secondary' | 'university';
export type Weighting = 'coefficient' | 'equal' | 'credits';

/** A band of averages, from `min` (inclusive) up to the next band. */
export interface GradeBand {
  min: number;
  remark: string;
  /** letter grade (university), e.g. "B+" */
  letter?: string;
  /** grade points for the GPA (university), e.g. 3.3 */
  points?: number;
}

export interface GradingProfile {
  tier: Tier;
  /** averages are given out of this */
  scale: number;
  passMark: number;
  weighting: Weighting;
  /** false: no class ranks (university transcripts) */
  ranking: boolean;
  /** true: letter grades, grade points, GPA and credits */
  gpa: boolean;
  /** highest first; the last band starts at 0 */
  bands: GradeBand[];
}

/** Remarks for /20 averages (secondary). */
const SECONDARY_BANDS: GradeBand[] = [
  { min: 18, remark: 'Excellent' },
  { min: 16, remark: 'Very good' },
  { min: 14, remark: 'Good' },
  { min: 12, remark: 'Fairly good' },
  { min: 10, remark: 'Average' },
  { min: 8, remark: 'Weak' },
  { min: 0, remark: 'Poor' },
];

/** The same bands, in words suited to young pupils. */
const PRIMARY_BANDS: GradeBand[] = [
  { min: 18, remark: 'Excellent' },
  { min: 16, remark: 'Very good' },
  { min: 14, remark: 'Good' },
  { min: 12, remark: 'Fairly good' },
  { min: 10, remark: 'Average' },
  { min: 8, remark: 'Needs improvement' },
  { min: 0, remark: 'Needs a lot of support' },
];

/** Anglophone Cameroon universities (Buea, Bamenda): marks /100, grade points on 4.00. */
const ANGLOPHONE_BANDS: GradeBand[] = [
  { min: 80, letter: 'A', points: 4, remark: 'Excellent' },
  { min: 70, letter: 'B+', points: 3.5, remark: 'Very good' },
  { min: 60, letter: 'B', points: 3, remark: 'Good' },
  { min: 55, letter: 'C+', points: 2.5, remark: 'Fair' },
  { min: 50, letter: 'C', points: 2, remark: 'Average' },
  { min: 45, letter: 'D+', points: 1.5, remark: 'Below average' },
  { min: 40, letter: 'D', points: 1, remark: 'Poor' },
  { min: 0, letter: 'F', points: 0, remark: 'Fail' },
];

/** Francophone Cameroon LMD grid on /20 with grade points on 4.00 (schools can adjust it). */
const LMD_BANDS: GradeBand[] = [
  { min: 16, letter: 'A', points: 4, remark: 'Excellent' },
  { min: 15, letter: 'A-', points: 3.7, remark: 'Very good' },
  { min: 14, letter: 'B+', points: 3.3, remark: 'Good' },
  { min: 13, letter: 'B', points: 3, remark: 'Fairly good' },
  { min: 12, letter: 'B-', points: 2.7, remark: 'Fairly good' },
  { min: 11, letter: 'C+', points: 2.3, remark: 'Pass' },
  { min: 10, letter: 'C', points: 2, remark: 'Pass' },
  { min: 9, letter: 'C-', points: 1.7, remark: 'Fail' },
  { min: 8, letter: 'D', points: 1.3, remark: 'Fail' },
  { min: 6, letter: 'E', points: 1, remark: 'Fail' },
  { min: 0, letter: 'F', points: 0, remark: 'Fail' },
];

const DEFAULTS: Record<Tier, GradingProfile> = {
  primary: { tier: 'primary', scale: 20, passMark: 10, weighting: 'equal', ranking: true, gpa: false, bands: PRIMARY_BANDS },
  secondary: { tier: 'secondary', scale: 20, passMark: 10, weighting: 'coefficient', ranking: true, gpa: false, bands: SECONDARY_BANDS },
  university: { tier: 'university', scale: 100, passMark: 50, weighting: 'credits', ranking: false, gpa: true, bands: ANGLOPHONE_BANDS },
};

/** The two ready-made university grids a school can start from. */
export const UNIVERSITY_GRIDS = {
  anglophone: { label: 'Anglophone universities (Buea, Bamenda): marks out of 100', scale: 100, passMark: 50, bands: ANGLOPHONE_BANDS },
  lmd: { label: 'Francophone LMD: marks out of 20', scale: 20, passMark: 10, bands: LMD_BANDS },
} as const;

/**
 * The profile a school's saved changes apply to. Universities saved changes
 * on /20 before /100 became their default, without saying the scale: those
 * stay on the LMD grid.
 */
function baseFor(tier: Tier, stored: unknown): GradingProfile {
  const base = defaultProfile(tier);
  const legacy =
    tier === 'university' && stored !== null && typeof stored === 'object' && !Array.isArray(stored) && Object.keys(stored).length > 0 && !('scale' in stored);
  return legacy ? { ...base, scale: 20, passMark: 10, bands: LMD_BANDS.map((b) => ({ ...b })) } : base;
}

/** The default profile of a tier (a copy, safe to change). */
export function defaultProfile(tier: Tier): GradingProfile {
  const d = DEFAULTS[tier] ?? DEFAULTS.secondary;
  return { ...d, bands: d.bands.map((b) => ({ ...b })) };
}

/** What a school may change; anything left out keeps the tier's default. */
export interface GradingOverride {
  scale?: number;
  passMark?: number;
  weighting?: Weighting;
  ranking?: boolean;
  bands?: GradeBand[];
}

export interface GradingProblem {
  code: 'GRADING_INVALID';
  message: string;
}

const SCALES = [10, 20, 100];
const WEIGHTINGS: Weighting[] = ['coefficient', 'equal', 'credits'];
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Checks a school's override against its tier. Returns the clean override,
 * or the first problem in plain words.
 */
export function checkGradingOverride(
  tier: Tier,
  raw: unknown,
  base: GradingProfile = defaultProfile(tier),
): { ok: true; value: GradingOverride } | { ok: false; problem: GradingProblem } {
  const bad = (message: string) => ({ ok: false as const, problem: { code: 'GRADING_INVALID' as const, message } });
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return bad('Send the grading settings as an object.');
  const input = raw as Record<string, unknown>;
  const out: GradingOverride = {};

  if (input.scale !== undefined) {
    if (!isNumber(input.scale) || !SCALES.includes(input.scale)) return bad('Marks can be out of 10, 20 or 100.');
    out.scale = input.scale;
  }
  const scale = out.scale ?? base.scale;

  if (input.passMark !== undefined) {
    if (!isNumber(input.passMark) || input.passMark <= 0 || input.passMark > scale) {
      return bad(`The pass mark must be above 0 and at most ${scale}.`);
    }
    out.passMark = Math.round(input.passMark * 100) / 100;
  } else if (out.scale !== undefined) {
    // A new scale without a pass mark: keep the same proportion (10/20 -> 50/100).
    out.passMark = Math.round((base.passMark / base.scale) * scale * 100) / 100;
  }

  if (input.weighting !== undefined) {
    if (!WEIGHTINGS.includes(input.weighting as Weighting)) return bad('Weighting must be coefficient, equal or credits.');
    out.weighting = input.weighting as Weighting;
  }
  if (input.ranking !== undefined) {
    if (typeof input.ranking !== 'boolean') return bad('Ranking must be true or false.');
    out.ranking = input.ranking;
  }

  if (input.bands !== undefined) {
    if (!Array.isArray(input.bands) || input.bands.length < 2 || input.bands.length > 15) {
      return bad('Give between 2 and 15 grade bands.');
    }
    const bands: GradeBand[] = [];
    for (const [i, b] of (input.bands as unknown[]).entries()) {
      const n = i + 1;
      if (b === null || typeof b !== 'object') return bad(`Band ${n} is not valid.`);
      const band = b as Record<string, unknown>;
      if (!isNumber(band.min) || band.min < 0 || band.min > scale) return bad(`Band ${n}: the lowest average must be between 0 and ${scale}.`);
      const remark = typeof band.remark === 'string' ? band.remark.trim() : '';
      if (!remark || remark.length > 40) return bad(`Band ${n}: give a remark of at most 40 characters.`);
      const clean: GradeBand = { min: Math.round(band.min * 100) / 100, remark };
      if (base.gpa) {
        const letter = typeof band.letter === 'string' ? band.letter.trim() : '';
        if (!letter || letter.length > 3) return bad(`Band ${n}: give a letter grade of at most 3 characters.`);
        if (!isNumber(band.points) || band.points < 0 || band.points > 5) return bad(`Band ${n}: grade points must be between 0 and 5.`);
        clean.letter = letter;
        clean.points = Math.round(band.points * 100) / 100;
      }
      if (bands.length && clean.min >= bands[bands.length - 1].min) {
        return bad('List the bands from the highest average to the lowest, each starting lower than the one before.');
      }
      bands.push(clean);
    }
    if (bands[bands.length - 1].min !== 0) return bad('The last band must start at 0.');
    out.bands = bands;
  } else if (out.scale !== undefined && out.scale !== base.scale) {
    return bad('When you change the scale, give the grade bands for the new scale too.');
  }

  return { ok: true, value: out };
}

/**
 * The profile a school uses: its tier's default with its saved override.
 * A stored override that no longer passes the checks is ignored (defaults).
 */
export function resolveProfile(tier: Tier, stored?: unknown): GradingProfile {
  if (stored === null || stored === undefined) return defaultProfile(tier);
  const base = baseFor(tier, stored);
  const checked = checkGradingOverride(tier, stored, base);
  if (!checked.ok) return defaultProfile(tier);
  return { ...base, ...checked.value, bands: checked.value.bands ?? base.bands };
}

/** What is stored: the override with its scale written out, so a later change of the default cannot move it. */
export function storedOverride(tier: Tier, value: GradingOverride): GradingOverride {
  return { scale: value.scale ?? defaultProfile(tier).scale, ...value };
}

/** The band an average falls in (null average: null). */
export function bandFor(profile: GradingProfile, average: number | null): GradeBand | null {
  if (average === null) return null;
  return profile.bands.find((b) => average >= b.min) ?? profile.bands[profile.bands.length - 1] ?? null;
}

/** The weight a subject counts with in the general average. */
export function weightOf(profile: GradingProfile, coefficient: number): number {
  return profile.weighting === 'equal' ? 1 : coefficient;
}

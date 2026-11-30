import { useGetCurrentTenantQuery } from "@/lib/api/healthApi";
import type { GradingSummary } from "@/lib/api/resultsApi";

export type Tier = "primary" | "secondary" | "university";

/**
 * The words each kind of school uses. The data is the same everywhere
 * (classes, subjects, terms, assessments); only the labels change.
 */
export interface Vocabulary {
  /** Term / Semester */
  period: string;
  periods: string;
  /** Class / Programme */
  group: string;
  groups: string;
  /** Subject / Course */
  subject: string;
  subjects: string;
  /** what a subject's weight is called: Coef. / Credits (null: not shown, primary) */
  weight: string | null;
  /** Student / Pupil */
  learner: string;
  learners: string;
  /** Teacher / Lecturer */
  teacher: string;
  /** Report card / Transcript */
  card: string;
  cards: string;
  /** what one assessment is usually called, as a hint for new ones */
  assessmentExample: string;
}

const WORDS: Record<Tier, Vocabulary> = {
  primary: {
    period: "Term",
    periods: "Terms",
    group: "Class",
    groups: "Classes",
    subject: "Subject",
    subjects: "Subjects",
    weight: null,
    learner: "Pupil",
    learners: "Pupils",
    teacher: "Class teacher",
    card: "Report card",
    cards: "Report cards",
    assessmentExample: "Test 1",
  },
  secondary: {
    period: "Term",
    periods: "Terms",
    group: "Class",
    groups: "Classes",
    subject: "Subject",
    subjects: "Subjects",
    weight: "Coef.",
    learner: "Student",
    learners: "Students",
    teacher: "Teacher",
    card: "Report card",
    cards: "Report cards",
    assessmentExample: "Sequence 1",
  },
  university: {
    period: "Semester",
    periods: "Semesters",
    group: "Programme",
    groups: "Programmes",
    subject: "Course",
    subjects: "Courses",
    weight: "Credits",
    learner: "Student",
    learners: "Students",
    teacher: "Lecturer",
    card: "Transcript",
    cards: "Transcripts",
    assessmentExample: "Continuous Assessment",
  },
};

export function vocabulary(tier: Tier | undefined | null): Vocabulary {
  return WORDS[tier ?? "secondary"] ?? WORDS.secondary;
}

/** The current school's tier and words (secondary until the school is known). */
export function useTier(): { tier: Tier; words: Vocabulary } {
  const { data } = useGetCurrentTenantQuery();
  const tier: Tier = data?.type ?? "secondary";
  return { tier, words: vocabulary(tier) };
}

/** Results computed before grading profiles existed were secondary, out of 20. */
export const SECONDARY_GRADING: GradingSummary = {
  tier: "secondary",
  scale: 20,
  passMark: 10,
  weighting: "coefficient",
  ranking: true,
  gpa: false,
};

/** "4.00" style GPA, or a dash. */
export function formatGpa(value: number | null | undefined): string {
  return value === null || value === undefined ? "–" : value.toFixed(2);
}

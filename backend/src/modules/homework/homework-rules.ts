import type { Problem } from '../academic/academic-rules';

/**
 * Pure rules of homework and assignments (SRS FR-AC-04).
 * A teacher writes the work for one subject in one section: instructions,
 * an optional textbook reference ("New Maths Form 1, p. 42, ex. 1-6") and
 * optional links to files (a shared drive). It is a draft until published;
 * published, the students and their parents see it. Students with a login
 * hand in an answer (text and/or a link) until the deadline, or after it
 * when the teacher allows late work (marked late). The teacher grades out
 * of the maximum score, or only comments when the work is not scored.
 * Work done on paper (primary pupils have no login) is graded the same way.
 */

export const ASSIGNMENT_STATUSES = ['draft', 'published', 'closed'] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export const MAX_LINKS = 5;
export const MAX_TEXT = 5000;

export interface AssignmentInput {
  title: string;
  instructions: string;
  bookReference?: string | null;
  links?: string[] | null;
  dueAt: string;
  maxScore?: number | null;
  allowLate?: boolean;
}

export interface CleanAssignment {
  title: string;
  instructions: string;
  bookReference: string | null;
  links: string[];
  dueAt: Date;
  maxScore: number | null;
  allowLate: boolean;
}

const tidy = (s: string | null | undefined) => (s ?? '').trim().replace(/[ \t]+/g, ' ');

/** A link people can open: http(s) only (no javascript:, data:, file:). */
export function safeLink(raw: string): string | null {
  const s = raw.trim();
  try {
    const url = new URL(s);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function checkAssignment(input: AssignmentInput): { ok: true; value: CleanAssignment } | { ok: false; problem: Problem } {
  const title = tidy(input.title);
  if (title.length < 3 || title.length > 150) return { ok: false, problem: { code: 'TITLE_INVALID', message: 'Give the work a title (3 to 150 characters).' } };
  const instructions = (input.instructions ?? '').replace(/\r\n/g, '\n').trim();
  if (instructions.length < 3 || instructions.length > MAX_TEXT) {
    return { ok: false, problem: { code: 'INSTRUCTIONS_INVALID', message: `Write the instructions (3 to ${MAX_TEXT} characters).` } };
  }
  const bookReference = tidy(input.bookReference) || null;
  if (bookReference && bookReference.length > 200) return { ok: false, problem: { code: 'BOOK_REFERENCE_INVALID', message: 'The textbook reference is at most 200 characters.' } };
  const raw = (input.links ?? []).map((l) => l.trim()).filter(Boolean);
  if (raw.length > MAX_LINKS) return { ok: false, problem: { code: 'LINKS_INVALID', message: `At most ${MAX_LINKS} links.` } };
  const links: string[] = [];
  for (const l of raw) {
    const ok = safeLink(l);
    if (!ok) return { ok: false, problem: { code: 'LINKS_INVALID', message: `"${l.slice(0, 60)}" is not a web link (it must start with https://).` } };
    links.push(ok);
  }
  const dueAt = new Date(input.dueAt);
  if (Number.isNaN(dueAt.getTime())) return { ok: false, problem: { code: 'DUE_INVALID', message: 'Give the deadline as a date and time.' } };
  const maxScore = input.maxScore ?? null;
  if (maxScore !== null && (!Number.isInteger(maxScore) || maxScore < 1 || maxScore > 1000)) {
    return { ok: false, problem: { code: 'MAX_SCORE_INVALID', message: 'The maximum score is a whole number from 1 to 1000, or none for work that is not scored.' } };
  }
  return { ok: true, value: { title, instructions, bookReference, links, dueAt, maxScore, allowLate: input.allowLate ?? false } };
}

/** Publishing: the deadline must still be ahead. */
export function checkPublish(dueAt: Date, now: Date): Problem | null {
  if (dueAt.getTime() <= now.getTime()) return { code: 'DUE_PASSED', message: 'The deadline has passed: move it later before publishing.' };
  return null;
}

/** Whether a student may hand in (or replace) an answer now. */
export function canSubmit(a: { status: string; dueAt: Date; allowLate: boolean }, graded: boolean, now: Date): Problem | null {
  if (a.status === 'draft') return { code: 'NOT_PUBLISHED', message: 'This work is not published.' };
  if (a.status === 'closed') return { code: 'CLOSED', message: 'The teacher has closed this work.' };
  if (graded) return { code: 'ALREADY_GRADED', message: 'Your work has been graded; it can no longer change.' };
  if (now.getTime() > a.dueAt.getTime() && !a.allowLate) return { code: 'DEADLINE_PASSED', message: 'The deadline has passed.' };
  return null;
}

export const isLate = (dueAt: Date, at: Date) => at.getTime() > dueAt.getTime();

export function checkAnswer(input: { text?: string | null; link?: string | null }): { ok: true; text: string | null; link: string | null } | { ok: false; problem: Problem } {
  const text = (input.text ?? '').replace(/\r\n/g, '\n').trim() || null;
  if (text && text.length > MAX_TEXT) return { ok: false, problem: { code: 'ANSWER_TOO_LONG', message: `The answer is at most ${MAX_TEXT} characters; put longer work in a linked file.` } };
  let link: string | null = null;
  if (input.link && input.link.trim()) {
    link = safeLink(input.link);
    if (!link) return { ok: false, problem: { code: 'LINKS_INVALID', message: 'The link must be a web address starting with https://.' } };
  }
  if (!text && !link) return { ok: false, problem: { code: 'ANSWER_EMPTY', message: 'Write your answer or give a link to your file.' } };
  return { ok: true, text, link };
}

export function checkGrade(input: { score?: number | null; feedback?: string | null }, maxScore: number | null): { ok: true; score: number | null; feedback: string | null } | { ok: false; problem: Problem } {
  const feedback = (input.feedback ?? '').trim() || null;
  if (feedback && feedback.length > 2000) return { ok: false, problem: { code: 'FEEDBACK_TOO_LONG', message: 'Feedback is at most 2000 characters.' } };
  const score = input.score ?? null;
  if (maxScore === null) {
    if (score !== null) return { ok: false, problem: { code: 'NOT_SCORED', message: 'This work is not scored: leave a comment only.' } };
    if (!feedback) return { ok: false, problem: { code: 'FEEDBACK_REQUIRED', message: 'Write a comment.' } };
    return { ok: true, score: null, feedback };
  }
  if (score === null || !(score >= 0 && score <= maxScore) || Math.round(score * 4) !== score * 4) {
    return { ok: false, problem: { code: 'SCORE_INVALID', message: `The score is between 0 and ${maxScore} (quarters allowed).` } };
  }
  return { ok: true, score, feedback };
}

export interface RosterLine {
  submittedAt: Date | null;
  late: boolean;
  score: number | null;
  gradedAt: Date | null;
}

/** Counts for the teacher's list and the class view. */
export function summarise(lines: readonly RosterLine[], maxScore: number | null) {
  const submitted = lines.filter((l) => l.submittedAt).length;
  const late = lines.filter((l) => l.late).length;
  const graded = lines.filter((l) => l.gradedAt).length;
  const scores = lines.map((l) => l.score).filter((s): s is number => s !== null);
  const average = maxScore !== null && scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100 : null;
  return { students: lines.length, submitted, late, graded, missing: lines.length - submitted, average };
}

export type WorkState = 'todo' | 'submitted' | 'late' | 'graded' | 'missed';

/** Where a student stands on one piece of work. */
export function stateOf(a: { status: string; dueAt: Date; allowLate: boolean }, s: { submittedAt: Date | null; late: boolean; gradedAt: Date | null } | null, now: Date): WorkState {
  if (s?.gradedAt) return 'graded';
  if (s?.submittedAt) return s.late ? 'late' : 'submitted';
  if (a.status === 'closed' || (now.getTime() > a.dueAt.getTime() && !a.allowLate)) return 'missed';
  return 'todo';
}

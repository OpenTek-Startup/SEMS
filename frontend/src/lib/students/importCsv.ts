import type { StudentInput } from "@/lib/api/studentsApi";

/**
 * Reading a student list saved from Excel or Google Sheets as CSV.
 * Pure functions: no network, no React. The import screen sends the
 * rows that pass these checks one by one to POST /students, which checks
 * them again.
 */

export type StudentField = keyof StudentInput;

/** Column titles we recognise (lower case, without accents or punctuation), in English and French. */
const HEADERS: Record<StudentField, string[]> = {
  lastName: ["last name", "lastname", "surname", "family name", "nom", "nom de famille"],
  firstName: ["first name", "firstname", "first names", "given name", "given names", "other names", "prenom", "prenoms"],
  gender: ["gender", "sex", "sexe", "genre"],
  dateOfBirth: ["date of birth", "dob", "birth date", "birthdate", "born", "date de naissance", "ne le"],
  placeOfBirth: ["place of birth", "birthplace", "born in", "lieu de naissance", "ne a"],
  guardianName: ["guardian", "guardian name", "parent", "parent name", "tuteur", "nom du parent"],
  guardianPhone: ["guardian phone", "phone", "telephone", "parent phone", "tel", "contact"],
  guardianRelationship: ["relationship", "relation", "lien", "lien de parente"],
  matricule: ["matricule", "student number", "student id", "registration number"],
  admittedOn: ["admitted on", "admission date", "date of admission", "date d admission"],
};

export const TEMPLATE_HEADER = [
  "Last name",
  "First name",
  "Gender",
  "Date of birth",
  "Place of birth",
  "Guardian",
  "Guardian phone",
  "Relationship",
];
export const TEMPLATE_EXAMPLE = ["Ateba", "Joëlle", "F", "14/03/2013", "Douala", "Ateba Paul", "677 41 20 85", "Father"];

function simplify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Splits CSV text into rows of cells. Handles quotes, "" inside quotes, CRLF, and ; or , as separator. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

/** "F", "female", "girl", "féminin" -> "female"; null when not recognised. */
export function readGender(value: string): "male" | "female" | null {
  const v = simplify(value);
  if (["f", "female", "girl", "feminin", "fille", "w", "woman"].includes(v)) return "female";
  if (["m", "male", "boy", "masculin", "garcon", "man"].includes(v)) return "male";
  return null;
}

/** "2013-03-14", "14/03/2013", "14-3-2013" or "14.03.2013" -> "2013-03-14"; null when not a real date. */
export function readDay(value: string): string | null {
  const v = value.trim();
  let y: number, m: number, d: number;
  let match = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else {
    match = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (!match) return null;
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export interface ImportRow {
  /** line in the file (the header is line 1) */
  line: number;
  input: StudentInput | null;
  errors: string[];
  /** for the preview */
  name: string;
}

export interface ImportPlan {
  rows: ImportRow[];
  /** columns found, by field */
  columns: Partial<Record<StudentField, string>>;
  /** column titles we did not recognise (ignored) */
  ignored: string[];
  /** a problem with the whole file, such as no name column */
  fatal: string | null;
}

/** Reads the file and checks each row as POST /students would. */
export function planImport(text: string): ImportPlan {
  const table = parseCsv(text);
  if (table.length === 0) return { rows: [], columns: {}, ignored: [], fatal: "The file is empty." };
  const header = table[0];
  const index: Partial<Record<StudentField, number>> = {};
  const columns: Partial<Record<StudentField, string>> = {};
  const ignored: string[] = [];
  header.forEach((title, i) => {
    const key = simplify(title);
    const field = (Object.keys(HEADERS) as StudentField[]).find((f) => HEADERS[f].includes(key));
    if (field && index[field] === undefined) {
      index[field] = i;
      columns[field] = title.trim();
    } else if (title.trim() !== "") ignored.push(title.trim());
  });

  const missing = (["lastName", "firstName", "gender"] as StudentField[]).filter((f) => index[f] === undefined);
  if (missing.length > 0) {
    const names = { lastName: "Last name", firstName: "First name", gender: "Gender" } as Record<string, string>;
    return {
      rows: [],
      columns,
      ignored,
      fatal: `The first line must name the columns. Missing: ${missing.map((f) => names[f]).join(", ")}.`,
    };
  }

  const cell = (row: string[], f: StudentField) => (index[f] === undefined ? "" : (row[index[f]!] ?? "").trim());
  const optional = (row: string[], f: StudentField, max: number, errors: string[], label: string) => {
    const v = cell(row, f);
    if (v.length > max) errors.push(`${label} is longer than ${max} characters.`);
    return v === "" ? null : v;
  };

  const rows = table.slice(1).map((row, k): ImportRow => {
    const errors: string[] = [];
    const lastName = cell(row, "lastName");
    const firstName = cell(row, "firstName");
    if (!lastName) errors.push("No last name.");
    if (!firstName) errors.push("No first name.");
    if (lastName.length > 100 || firstName.length > 100) errors.push("A name is longer than 100 characters.");
    const gender = readGender(cell(row, "gender"));
    if (!gender) errors.push(`Gender "${cell(row, "gender")}" is not M or F.`);

    const dayOf = (f: StudentField, label: string) => {
      const v = cell(row, f);
      if (v === "") return null;
      const day = readDay(v);
      if (!day) errors.push(`${label} "${v}" is not a date (use 14/03/2013).`);
      return day;
    };
    const dateOfBirth = dayOf("dateOfBirth", "Date of birth");
    const admittedOn = dayOf("admittedOn", "Admission date");
    const matricule = cell(row, "matricule");
    if (matricule.length > 20) errors.push("Matricule is longer than 20 characters.");

    const input: StudentInput = {
      ...(matricule ? { matricule } : {}),
      lastName,
      firstName,
      gender: gender ?? "male",
      dateOfBirth,
      placeOfBirth: optional(row, "placeOfBirth", 100, errors, "Place of birth"),
      guardianName: optional(row, "guardianName", 150, errors, "Guardian"),
      guardianPhone: optional(row, "guardianPhone", 30, errors, "Guardian phone"),
      guardianRelationship: optional(row, "guardianRelationship", 50, errors, "Relationship"),
      admittedOn,
    };
    return {
      line: k + 2,
      input: errors.length === 0 ? input : null,
      errors,
      name: `${lastName} ${firstName}`.trim() || "(no name)",
    };
  });
  return { rows, columns, ignored, fatal: rows.length === 0 ? "The file has a header line but no student." : null };
}

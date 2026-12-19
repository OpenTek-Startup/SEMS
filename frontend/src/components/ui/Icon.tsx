/**
 * The menu icons: plain outline drawings on a 24-unit grid, 1.75 stroke,
 * coloured by the text around them. Drawn for YESE, no icon package needed.
 */

const PATHS: Record<string, string> = {
  dashboard: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  messages: "M4 5h16v11H9l-5 4z",
  security: "M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6zM9 12l2 2 4-4",
  family: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2.5 20c0-3 2.5-5.5 5.5-5.5s5.5 2.5 5.5 5.5M17 11a2.5 2.5 0 1 0 0-5M16 14.5c3 0 5.5 2.3 5.5 5.5",
  studies: "M3 8l9-4 9 4-9 4zM7 10v5c0 1.5 2.2 3 5 3s5-1.5 5-3v-5M21 8v6",
  students: "M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4.4 3.6-7 8-7s8 2.6 8 7",
  staff: "M4 8h16v12H4zM9 8V5h6v3M4 13h16",
  leave: "M4 6h16v14H4zM4 10h16M9 15h6",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  payroll: "M3 7h18v10H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 10v4M18 10v4",
  classes: "M4 5h16M4 10h16M4 15h10M4 20h10",
  clubs: "M8 4h8v5a4 4 0 0 1-8 0zM8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M9 20h6",
  discipline: "M5 21V4M5 4h12l-2 4 2 4H5",
  structure: "M5 4h14v4H5zM5 16h6v4H5zM13 16h6v4h-6zM12 8v4M8 12h8M8 12v4M16 12v4",
  timetable: "M4 4h16v16H4zM4 9h16M4 14h16M9 4v16M15 4v16",
  syllabus: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
  homework: "M14 4l6 6-10 10H4v-6zM12 6l6 6",
  attendance: "M8 4h8v3H8zM6 5H5v16h14V5h-1M9 14l2 2 4-4",
  assessment: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5",
  results: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  fees: "M3 6h18v12H3zM3 10h18M7 15h4",
  budget: "M12 3v18M17 7H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6",
  shop: "M4 7h16l-1.5 9h-13zM8 7a4 4 0 0 1 8 0M9 20h.01M16 20h.01",
  reports: "M12 3a9 9 0 1 0 9 9h-9z M14 3.5A7 7 0 0 1 20.5 10H14z",
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6.5 7-6.5s7 2.5 7 6.5M17 4a3.5 3.5 0 0 1 0 7M19 15c2 .8 3 2.6 3 6",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
  audit: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3",
  subscription: "M4 5h16v14H4zM4 9h16M8 14h3",
  schools: "M3 21h18M5 21V9l7-5 7 5v12M9 21v-5h6v5",
  billing: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  signOut: "M14 4h5v16h-5M10 12h10M10 12l3-3M10 12l3 3M4 4h6v16H4",
  key: "M15 9a4 4 0 1 1-3 6.7L5 21H3v-2l6.3-6.3A4 4 0 0 1 15 9zM16 8h.01",
  menu: "M4 6h16M4 12h16M4 18h16",
};

export type IconName = keyof typeof PATHS;

export default function Icon({ name, size = 18, className }: { name: string; size?: number; className?: string }) {
  const d = PATHS[name];
  if (!d) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d={d} />
    </svg>
  );
}

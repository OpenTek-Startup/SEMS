import type { Metadata } from "next";
import TimetableBoard from "@/components/timetable/TimetableBoard";

export const metadata: Metadata = {
  title: "Timetable · YESE",
};

export default function TimetablePage() {
  return <TimetableBoard />;
}

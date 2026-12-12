import type { Metadata } from "next";
import LessonsBoard from "@/components/attendance/LessonsBoard";

export const metadata: Metadata = {
  title: "Lesson registers · YESE",
};

export default function LessonRegistersPage() {
  return <LessonsBoard />;
}

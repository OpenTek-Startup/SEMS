import type { Metadata } from "next";
import SyllabusBoard from "@/components/syllabus/SyllabusBoard";

export const metadata: Metadata = {
  title: "Syllabus progress · YESE",
};

export default function SyllabusPage() {
  return <SyllabusBoard />;
}

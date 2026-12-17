import type { Metadata } from "next";
import DisciplineBoard from "@/components/discipline/DisciplineBoard";

export const metadata: Metadata = {
  title: "Discipline · YESE",
};

export default function DisciplinePage() {
  return <DisciplineBoard />;
}

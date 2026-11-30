import type { Metadata } from "next";
import ChildReportCard from "@/components/portal/ChildReportCard";

export const metadata: Metadata = {
  title: "Report card · YESE",
};

export default function ChildReportCardPage() {
  return <ChildReportCard />;
}

import type { Metadata } from "next";
import ReportsBoard from "@/components/analytics/ReportsBoard";

export const metadata: Metadata = {
  title: "Financial reports · YESE",
};

export default function ReportsPage() {
  return <ReportsBoard />;
}

import type { Metadata } from "next";
import ReportCards from "@/components/reportcards/ReportCards";

export const metadata: Metadata = {
  title: "Report cards · YESE",
};

export default function ReportCardsPage() {
  return <ReportCards />;
}

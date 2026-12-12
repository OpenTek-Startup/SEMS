import type { Metadata } from "next";
import MyReportCard from "@/components/student/MyReportCard";

export const metadata: Metadata = {
  title: "My report card · YESE",
};

export default function MyReportCardPage() {
  return <MyReportCard />;
}

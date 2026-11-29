import type { Metadata } from "next";
import StudentPage from "@/components/students/StudentPage";

export const metadata: Metadata = {
  title: "Student · YESE",
};

export default function StudentRecordPage() {
  return <StudentPage />;
}

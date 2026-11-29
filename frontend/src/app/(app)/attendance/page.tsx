import type { Metadata } from "next";
import AttendanceBoard from "@/components/attendance/AttendanceBoard";

export const metadata: Metadata = {
  title: "Attendance · YESE",
};

export default function AttendancePage() {
  return <AttendanceBoard />;
}

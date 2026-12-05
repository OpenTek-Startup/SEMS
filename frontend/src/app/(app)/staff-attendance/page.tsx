import type { Metadata } from "next";
import StaffAttendanceBoard from "@/components/staffattendance/StaffAttendanceBoard";

export const metadata: Metadata = {
  title: "Staff attendance · YESE",
};

export default function StaffAttendancePage() {
  return <StaffAttendanceBoard />;
}

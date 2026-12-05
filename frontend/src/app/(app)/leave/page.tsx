import type { Metadata } from "next";
import LeaveBoard from "@/components/leave/LeaveBoard";

export const metadata: Metadata = {
  title: "Leave · YESE",
};

export default function LeavePage() {
  return <LeaveBoard />;
}

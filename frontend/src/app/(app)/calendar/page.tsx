import type { Metadata } from "next";
import CalendarBoard from "@/components/calendar/CalendarBoard";

export const metadata: Metadata = {
  title: "Calendar · YESE",
};

export default function CalendarPage() {
  return <CalendarBoard />;
}

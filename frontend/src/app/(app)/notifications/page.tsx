import type { Metadata } from "next";
import NotificationsBoard from "@/components/notifications/NotificationsBoard";

export const metadata: Metadata = {
  title: "Notifications · YESE",
};

export default function NotificationsPage() {
  return <NotificationsBoard />;
}

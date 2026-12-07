import type { Metadata } from "next";
import MessagesBoard from "@/components/messaging/MessagesBoard";

export const metadata: Metadata = {
  title: "Messages · YESE",
};

export default function MessagesPage() {
  return <MessagesBoard />;
}

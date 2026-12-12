import type { Metadata } from "next";
import SupportStart from "@/components/support/SupportStart";

export const metadata: Metadata = {
  title: "Support · YESE",
};

export default function SupportPage() {
  return <SupportStart />;
}

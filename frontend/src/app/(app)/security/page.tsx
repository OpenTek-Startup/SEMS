import type { Metadata } from "next";
import SecurityBoard from "@/components/security/SecurityBoard";

export const metadata: Metadata = {
  title: "Security · YESE",
};

export default function SecurityPage() {
  return <SecurityBoard />;
}

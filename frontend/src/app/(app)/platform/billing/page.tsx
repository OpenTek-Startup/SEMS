import type { Metadata } from "next";
import BillingConsole from "@/components/platform/BillingConsole";

export const metadata: Metadata = {
  title: "Billing · YESE",
};

export default function BillingPage() {
  return <BillingConsole />;
}

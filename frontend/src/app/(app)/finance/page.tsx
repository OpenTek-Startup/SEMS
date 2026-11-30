import type { Metadata } from "next";
import FinanceBoard from "@/components/finance/FinanceBoard";

export const metadata: Metadata = {
  title: "Fees & payments · YESE",
};

export default function FinancePage() {
  return <FinanceBoard />;
}

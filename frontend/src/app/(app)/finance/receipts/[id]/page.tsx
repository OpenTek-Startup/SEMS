import type { Metadata } from "next";
import ReceiptPage from "@/components/finance/ReceiptPage";

export const metadata: Metadata = {
  title: "Receipt · YESE",
};

export default function FinanceReceiptPage() {
  return <ReceiptPage />;
}

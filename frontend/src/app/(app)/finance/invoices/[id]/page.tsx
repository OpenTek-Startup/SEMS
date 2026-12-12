import type { Metadata } from "next";
import InvoicePage from "@/components/finance/InvoicePage";

export const metadata: Metadata = {
  title: "Invoice · YESE",
};

export default function FinanceInvoicePage() {
  return <InvoicePage />;
}

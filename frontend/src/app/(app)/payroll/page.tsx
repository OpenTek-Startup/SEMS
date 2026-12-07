import type { Metadata } from "next";
import PayrollBoard from "@/components/payroll/PayrollBoard";

export const metadata: Metadata = {
  title: "Payroll · YESE",
};

export default function PayrollPage() {
  return <PayrollBoard />;
}

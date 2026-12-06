import type { Metadata } from "next";
import BudgetBoard from "@/components/budget/BudgetBoard";

export const metadata: Metadata = {
  title: "Budget & expenses · YESE",
};

export default function BudgetPage() {
  return <BudgetBoard />;
}

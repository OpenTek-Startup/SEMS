import type { Metadata } from "next";
import { Suspense } from "react";
import VerifyReceipt from "@/components/finance/VerifyReceipt";

export const metadata: Metadata = {
  title: "Check a receipt · YESE",
};

export default function VerifyReceiptPage() {
  return (
    <Suspense>
      <VerifyReceipt />
    </Suspense>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";
import VerifyTranscript from "@/components/transcripts/VerifyTranscript";

export const metadata: Metadata = {
  title: "Check a transcript · YESE",
};

export default function VerifyTranscriptPage() {
  return (
    <Suspense>
      <VerifyTranscript />
    </Suspense>
  );
}

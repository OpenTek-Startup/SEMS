import type { Metadata } from "next";
import TranscriptPage from "@/components/transcripts/TranscriptPage";

export const metadata: Metadata = {
  title: "Transcript · YESE",
};

export default function StudentTranscriptPage() {
  return <TranscriptPage />;
}

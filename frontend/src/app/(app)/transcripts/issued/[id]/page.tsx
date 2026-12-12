import type { Metadata } from "next";
import IssuedTranscriptPage from "@/components/transcripts/IssuedTranscriptPage";

export const metadata: Metadata = {
  title: "Issued transcript · YESE",
};

export default function IssuedPage() {
  return <IssuedTranscriptPage />;
}

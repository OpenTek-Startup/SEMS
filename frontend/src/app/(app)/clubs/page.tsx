import type { Metadata } from "next";
import { Suspense } from "react";
import ClubsBoard from "@/components/clubs/ClubsBoard";

export const metadata: Metadata = {
  title: "Clubs & teams · YESE",
};

export default function ClubsPage() {
  return (
    <Suspense>
      <ClubsBoard />
    </Suspense>
  );
}

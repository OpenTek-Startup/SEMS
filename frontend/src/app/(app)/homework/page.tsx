import type { Metadata } from "next";
import HomeworkBoard from "@/components/homework/HomeworkBoard";

export const metadata: Metadata = {
  title: "Homework · YESE",
};

export default function HomeworkPage() {
  return <HomeworkBoard />;
}

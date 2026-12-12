import type { Metadata } from "next";
import MyStudies from "@/components/student/MyStudies";

export const metadata: Metadata = {
  title: "My studies · YESE",
};

export default function MyStudiesPage() {
  return <MyStudies />;
}

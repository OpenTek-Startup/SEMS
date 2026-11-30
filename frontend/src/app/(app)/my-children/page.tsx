import type { Metadata } from "next";
import MyChildren from "@/components/portal/MyChildren";

export const metadata: Metadata = {
  title: "My children · YESE",
};

export default function MyChildrenPage() {
  return <MyChildren />;
}

import type { Metadata } from "next";
import MySubscription from "@/components/platform/MySubscription";

export const metadata: Metadata = {
  title: "Subscription · YESE",
};

export default function SubscriptionPage() {
  return <MySubscription />;
}

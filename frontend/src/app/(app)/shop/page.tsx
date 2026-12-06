import type { Metadata } from "next";
import InventoryBoard from "@/components/inventory/InventoryBoard";

export const metadata: Metadata = {
  title: "School shop · YESE",
};

export default function ShopPage() {
  return <InventoryBoard />;
}

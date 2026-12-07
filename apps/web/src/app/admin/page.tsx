import type { Metadata } from "next";

import { AdminPanel } from "@/components/admin-panel";

export const metadata: Metadata = {
  title: "flick admin",
  robots: { index: false, follow: false },
};

/** Operator panel: health, perps, prediction markets and keeper actions. Locked by `ADMIN_SECRET`. */
export default function AdminPage() {
  return <AdminPanel />;
}

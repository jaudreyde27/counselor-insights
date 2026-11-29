import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import { requireCounselor } from "@/lib/auth";
import { withCounselor } from "@/lib/db";
import { countPendingReviews } from "@/lib/data/reviews";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const counselor = await requireCounselor();
  const pendingReviews = await withCounselor(counselor.id, (c) => countPendingReviews(c));
  return (
    <AppShell counselor={counselor} pendingReviews={pendingReviews}>
      {children}
    </AppShell>
  );
}

import type { ReactNode } from "react";
import { StudentRail } from "@/components/StudentRail";
import { requireCounselor } from "@/lib/auth";
import { withCounselor } from "@/lib/db";
import { formatDate } from "@/lib/data/format";
import { listStudents } from "@/lib/data/students";

export default async function StudentsLayout({ children }: { children: ReactNode }) {
  const counselor = await requireCounselor();
  const students = await withCounselor(counselor.id, (c) => listStudents(c, { sort: "desc" }));
  const rail = [...students].sort((a, b) => a.full_name.localeCompare(b.full_name)).map((s) => ({
    id: s.id,
    name: s.full_name,
    detail: `${s.school} · ${s.session_count} ${s.session_count === 1 ? "session" : "sessions"}${s.last_session ? ` · ${formatDate(s.last_session)}` : ""}`,
  }));
  return (
    <div className="lg:grid lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start lg:gap-6">
      <StudentRail students={rail} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

import Link from "next/link";
import { EmptyState, primaryButton } from "@/components/ui";
import { requireCounselor } from "@/lib/auth";
import { withCounselor } from "@/lib/db";
import { listStudents } from "@/lib/data/students";

// the list lives in the layout; on wide screens this is the blank panel, and on phones the list itself is the page
export default async function StudentsPage() {
  const counselor = await requireCounselor();
  const students = await withCounselor(counselor.id, (c) => listStudents(c, { sort: "desc" }));
  if (students.length === 0) {
    return (
      <EmptyState
        action={
          <Link href="/students/new" className={primaryButton}>
            New Student
          </Link>
        }
      >
        No students yet. Add your first student to get started.
      </EmptyState>
    );
  }
  return (
    <div className="hidden min-h-[24rem] items-center justify-center rounded-xl border border-dashed border-line text-sm text-muted lg:flex">
      Select a student to view their profile
    </div>
  );
}

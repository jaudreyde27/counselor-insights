"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { primaryButton } from "@/components/ui";

export interface RailStudent {
  id: string;
  name: string;
  detail: string;
}

/** Left-hand student list. On phones it only shows on /students, so the profile gets the full screen. */
export function StudentRail({ students }: { students: RailStudent[] }) {
  const pathname = usePathname();
  const [q, setQ] = useState("");
  const activeId = pathname.match(/^\/students\/([^/]+)/)?.[1] ?? null;
  const shown = students.filter((s) => s.name.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <aside className={`${pathname === "/students" ? "block" : "hidden"} lg:sticky lg:top-4 lg:block lg:self-start`}>
      <div className="rounded-xl border border-line bg-surface">
        <div className="flex items-center justify-between gap-2 border-b border-line p-3">
          <h1 className="text-lg font-semibold">Students</h1>
          <Link href="/students/new" className={`${primaryButton} !px-3 !py-1.5 text-xs`}>
            New
          </Link>
        </div>
        <div className="border-b border-line p-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search students"
            aria-label="Search students"
            className="w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm"
          />
        </div>
        <ul className="max-h-[calc(100vh-14rem)] divide-y divide-line overflow-y-auto">
          {shown.map((s) => (
            <li key={s.id}>
              <Link
                href={`/students/${s.id}`}
                aria-current={s.id === activeId ? "page" : undefined}
                className={`block px-3 py-2.5 text-sm hover:bg-accent-soft ${s.id === activeId ? "bg-accent-soft" : ""}`}
              >
                <span className="block font-medium">{s.name}</span>
                <span className="block text-xs text-muted">{s.detail}</span>
              </Link>
            </li>
          ))}
          {shown.length === 0 && <li className="px-3 py-4 text-sm text-muted">No matches.</li>}
        </ul>
      </div>
    </aside>
  );
}

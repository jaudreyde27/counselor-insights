"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/home", label: "Home", match: ["/home"] },
  { href: "/students", label: "Students", match: ["/students", "/sessions"] },
  { href: "/calendar", label: "Calendar", match: ["/calendar"] },
  { href: "/review", label: "Review", match: ["/review"] },
];

/** The main tabs under the header. Sessions count as part of Students, because they open from a student. */
export function NavTabs({ pendingReviews }: { pendingReviews: number }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="border-b border-line bg-surface">
      <ul className="mx-auto flex max-w-screen-2xl gap-1 overflow-x-auto px-2 sm:px-4">
        {TABS.map((t) => {
          const active = t.match.some((m) => path === m || path.startsWith(m + "/"));
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium ${
                  active ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"
                }`}
              >
                {t.label}
                {t.href === "/review" && pendingReviews > 0 && (
                  <span className="rounded-full bg-accent px-1.5 py-px text-[11px] font-semibold leading-4 text-white" aria-label={`${pendingReviews} themes to review`}>
                    {pendingReviews}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

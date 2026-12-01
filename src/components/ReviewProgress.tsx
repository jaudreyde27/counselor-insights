"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { acceptAllPendingAction } from "@/app/actions";

/**
 * Sits above a session's themes. While some are waiting: how many, and one button to accept them all. Once every
 * theme is reviewed: a clear "all reviewed" message and a link to the next session that needs review (or home).
 */
export function ReviewProgress({
  sessionId,
  pending,
  total,
  next,
}: {
  sessionId: string;
  pending: number;
  total: number;
  /** The next session with themes waiting, or null when nothing else is waiting. */
  next: { sessionId: string; label: string; pending: number } | null;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState("");

  if (total === 0) return null;

  if (pending === 0) {
    return (
      <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm">
        <p className="font-medium text-emerald-800">All {total} {total === 1 ? "theme" : "themes"} reviewed.</p>
        {next ? (
          <Link href={`/sessions/${next.sessionId}`} className="mt-1 inline-block font-medium text-accent-dark hover:underline">
            Next to review: {next.label} ({next.pending} waiting) →
          </Link>
        ) : (
          <p className="mt-1 text-emerald-800">
            Nothing else is waiting.{" "}
            <Link href="/home" className="font-medium text-accent-dark hover:underline">
              Back to home
            </Link>
          </p>
        )}
      </div>
    );
  }

  const acceptAll = () => {
    const fd = new FormData();
    fd.set("session_id", sessionId);
    start(async () => {
      const res = await acceptAllPendingAction(fd);
      if (!res.ok) return setError("That did not save. Please try again.");
      setError("");
      router.refresh();
    });
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-3 text-sm">
      <span className="text-muted">
        {pending} of {total} {total === 1 ? "theme" : "themes"} waiting for review
      </span>
      {pending > 1 && (
        <button
          type="button"
          disabled={busy}
          onClick={acceptAll}
          className="rounded-md border border-line bg-surface px-3 py-1 text-sm font-medium hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-60"
        >
          {busy ? "Saving…" : `Accept all ${pending} remaining`}
        </button>
      )}
      {error && <span role="alert" className="w-full text-red-700">{error}</span>}
    </div>
  );
}

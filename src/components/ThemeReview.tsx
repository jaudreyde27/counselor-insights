"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { reviewThemeAction } from "@/app/actions";
import { REJECT_REASONS } from "@/lib/data/reviews";

export type ReviewState = "accepted" | "rejected" | null;

/** Small status pill for a theme's review state. */
export function ReviewChip({ status, rejectedLabel = "Rejected" }: { status: ReviewState; rejectedLabel?: string }) {
  if (status === "accepted") return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">Accepted</span>;
  if (status === "rejected") return <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600">{rejectedLabel}</span>;
  return <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent-dark">Needs review</span>;
}

/** Accept / reject one theme. A rejection asks for a short reason first. */
export function ThemeReview({ themeId, status, reason, auto = false }: { themeId: string; status: ReviewState; reason: string | null; auto?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rejecting, setRejecting] = useState(false);
  const [choice, setChoice] = useState("");
  const [error, setError] = useState("");

  const send = (s: "accepted" | "rejected" | "clear", why = "") => {
    const fd = new FormData();
    fd.set("theme_id", themeId);
    fd.set("status", s);
    fd.set("reason", why);
    start(async () => {
      const res = await reviewThemeAction(fd);
      if (!res.ok) return setError("That did not save. Please try again.");
      setError("");
      setRejecting(false);
      setChoice("");
      router.refresh();
    });
  };

  const btn = "rounded-md border px-3 py-1 text-sm font-medium disabled:opacity-60";

  if (status) {
    const why = REJECT_REASONS.find((r) => r.value === reason)?.label;
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="text-muted">
          {status === "accepted"
            ? auto
              ? "Accepted automatically when a newer session was added"
              : "You accepted this theme"
            : `You rejected this theme${why ? `: ${why.toLowerCase()}` : ""}`}
        </span>
        <button type="button" disabled={pending} onClick={() => send("clear")} className="text-xs text-muted hover:underline disabled:opacity-60">
          Undo
        </button>
        {error && <span role="alert" className="text-red-700">{error}</span>}
      </div>
    );
  }

  if (rejecting) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select
          aria-label="Why reject this theme?"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
          className="rounded-md border border-line bg-surface px-2 py-1 text-sm"
        >
          <option value="" disabled>
            Why?
          </option>
          {REJECT_REASONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
        <button type="button" disabled={!choice || pending} onClick={() => send("rejected", choice)} className={`${btn} border-accent bg-accent text-white hover:bg-accent-dark`}>
          {pending ? "Saving…" : "Reject"}
        </button>
        <button type="button" disabled={pending} onClick={() => setRejecting(false)} className="text-xs text-muted hover:underline">
          Cancel
        </button>
        {error && <span role="alert" className="text-red-700">{error}</span>}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={pending} onClick={() => send("accepted")} className={`${btn} border-line bg-surface hover:bg-emerald-50 hover:text-emerald-700`}>
        Accept
      </button>
      <button type="button" disabled={pending} onClick={() => setRejecting(true)} className={`${btn} border-line bg-surface hover:bg-canvas`}>
        Reject
      </button>
      {error && <span role="alert" className="text-sm text-red-700">{error}</span>}
    </div>
  );
}

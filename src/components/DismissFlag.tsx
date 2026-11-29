"use client";

import { useState } from "react";

const REPORTING_REASONS: Array<{ value: string; label: string; needs: "date_and_note" | "note" | "none" }> = [
  { value: "escalated", label: "Escalated to the appropriate office", needs: "date_and_note" },
  { value: "assessed_no_escalation", label: "Assessed and judged not to need escalation", needs: "note" },
  { value: "flagged_in_error", label: "Flagged in error because the tool misread the transcript", needs: "none" },
  { value: "other", label: "Other", needs: "note" },
];

/**
 * Dismiss one flag card. A reporting concern (group 1) asks the counselor to pick a reason; there is no way to just
 * hide it. A safety concern (group 2) can be dismissed early with one confirmation. The server saves the counselor's
 * name and the date, and the reason and note go in the request body, never in the web address.
 */
export function DismissFlag({
  studentId,
  flagType,
  group,
  today,
}: {
  studentId: string;
  flagType: string;
  group: 1 | 2;
  /** Today's date (YYYY-MM-DD), the latest allowed escalation date. */
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [state, setState] = useState<"idle" | "working">("idle");
  const [error, setError] = useState("");

  const chosen = REPORTING_REASONS.find((r) => r.value === reason);

  async function submit() {
    setError("");
    const body =
      group === 1
        ? { flag_type: flagType, reason, note, escalation_date: reason === "escalated" ? date : "" }
        : { flag_type: flagType, reason: "dismissed_early", note: "", escalation_date: "" };
    if (group === 1) {
      if (!chosen) return setError("Choose a reason.");
      if (chosen.needs === "date_and_note" && !date) return setError("Enter the escalation date.");
      if (chosen.needs !== "none" && note.trim() === "") return setError("Add a short note.");
    }
    setState("working");
    try {
      const res = await fetch(`/api/students/${studentId}/flags/dismiss`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || String(res.status));
      }
      window.location.assign(window.location.pathname);
    } catch (e) {
      setError(e instanceof Error && e.message && !/^\d+$/.test(e.message) ? e.message : "That did not work. Please try again.");
      setState("idle");
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-medium text-ink underline hover:no-underline">
        Dismiss
      </button>
    );
  }

  return (
    <div role="group" aria-label="Dismiss this flag" className="w-full rounded-md border border-line bg-surface p-3 text-sm">
      {group === 1 ? (
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold uppercase tracking-wide text-muted">Why are you dismissing this flag?</legend>
          {REPORTING_REASONS.map((r) => (
            <label key={r.value} className="flex items-start gap-2">
              <input type="radio" name={`reason-${flagType}`} value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} className="mt-1" />
              <span>{r.label}</span>
            </label>
          ))}
          {chosen?.needs === "date_and_note" && (
            <label className="block">
              <span className="text-xs text-muted">Date escalated (today or earlier)</span>
              <input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} className="mt-1 block rounded-md border border-line px-2 py-1" />
            </label>
          )}
          {chosen && chosen.needs !== "none" && (
            <label className="block">
              <span className="text-xs text-muted">
                {chosen.value === "escalated" ? "Where it went (short note)" : chosen.value === "assessed_no_escalation" ? "Your judgment (short note)" : "Short note"}
              </span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} className="mt-1 block w-full rounded-md border border-line px-2 py-1" />
            </label>
          )}
        </fieldset>
      ) : (
        <p>Dismiss this flag early? It leaves the banner and stays in the student&rsquo;s history.</p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={submit} disabled={state === "working"} className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-dark disabled:opacity-60">
          {state === "working" ? "Saving…" : "Dismiss flag"}
        </button>
        <button type="button" onClick={() => setOpen(false)} disabled={state === "working"} className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-canvas">
          Cancel
        </button>
        <span className="text-xs text-muted">Your name and today&rsquo;s date are saved with this.</span>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { createAppointmentAction, updateAppointmentAction } from "@/app/actions";
import type { CalendarItem } from "@/lib/data/appointments";
import { formatTime } from "@/lib/data/calendar-format";
import { formatDate, SESSION_STATUS_LABEL } from "@/lib/data/format";
import type { FormState } from "@/lib/form-state";
import { ConfirmButton } from "./ConfirmButton";
import { ReviewChip } from "./ThemeReview";
import { Field, inputClass, primaryButton, secondaryButton, StatusChip } from "./ui";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function NewAppointmentForm({
  students,
  defaultStudent,
  defaultDate,
  onCancel,
}: {
  students: Array<{ id: string; name: string }>;
  defaultStudent?: string;
  defaultDate: string;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createAppointmentAction, undefined);
  const v = state?.values ?? {};
  return (
    <form action={action} className="space-y-4 rounded-xl border border-accent/40 bg-accent-soft p-4">
      <h2 className="text-base font-semibold">New appointment</h2>
      <div className="grid gap-4 sm:grid-cols-4">
        <div className="sm:col-span-2">
          <Field label="Student" required>
            <>
              <select name="student_id" required defaultValue={v.student_id ?? defaultStudent ?? ""} className={inputClass}>
              <option value="" disabled>
                Choose a student…
              </option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
              <span className="mt-1 block text-xs italic text-muted">For new students, create a new profile first.</span>
            </>
          </Field>
        </div>
        <Field label="Date" required>
          <input name="date" type="date" required defaultValue={v.date || defaultDate} className={inputClass} />
        </Field>
        <Field label="Time" required>
          <input name="time" type="time" required defaultValue={v.time || "10:00"} className={inputClass} />
        </Field>
        <div className="sm:col-span-4">
          <Field label="Note" help="For you only. Never sent to the analysis.">
            <input name="note" maxLength={500} defaultValue={v.note} placeholder="e.g. follow up on the housing office visit" className={inputClass} />
          </Field>
        </div>
      </div>
      {state?.error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {state.error}
        </p>
      )}
      <div className="flex gap-2">
        <button className={primaryButton} disabled={pending}>
          {pending ? "Saving…" : "Add appointment"}
        </button>
        <button type="button" onClick={onCancel} className={secondaryButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function EditAppointmentForm({ item, onCancel }: { item: CalendarItem; onCancel: () => void }) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateAppointmentAction, undefined);
  const v = state?.values ?? {};
  return (
    <form action={action} className="space-y-3 rounded-lg border border-line bg-canvas p-3">
      <input type="hidden" name="appointment_id" value={item.id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Date" required>
          <input name="date" type="date" required defaultValue={v.date || item.date} className={inputClass} />
        </Field>
        <Field label="Time" required>
          <input name="time" type="time" required defaultValue={v.time || item.time || "10:00"} className={inputClass} />
        </Field>
      </div>
      <Field label="Note">
        <textarea name="note" rows={2} maxLength={500} defaultValue={v.note ?? item.note} className={inputClass} />
      </Field>
      {state?.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onCancel} disabled={pending} className="text-sm text-muted hover:underline disabled:opacity-60">
          Cancel
        </button>
        <button className={primaryButton} disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}

function Detail({ item, today, month }: { item: CalendarItem; today: string; month: string }) {
  const past = item.date < today;
  const [editing, setEditing] = useState(false);
  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{item.kind === "session" ? "Session record" : "Appointment"}</p>
        <h3 className="mt-1 text-lg font-semibold">{item.studentName}</h3>
        <p className="text-sm text-muted">
          {formatDate(item.date)}
          {item.time && ` · ${formatTime(item.time)}`}
        </p>
      </div>

      {item.kind === "session" ? (
        <>
          <div className="flex items-center gap-2 text-sm">
            <StatusChip status={item.status ?? ""} />
            {item.status && !["complete", "failed"].includes(item.status) && <span className="text-muted">{SESSION_STATUS_LABEL[item.status]}</span>}
          </div>
          {item.themes && item.themes.length > 0 ? (
            <ul className="space-y-2 text-sm">
              {item.themes.map((t, i) => (
                <li key={i} className="flex items-start justify-between gap-3">
                  <span className={t.review === "rejected" ? "text-muted line-through" : ""}>{t.label}</span>
                  <span className="shrink-0">
                    <ReviewChip status={t.review} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No themes yet.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Link href={`/sessions/${item.id}`} className={primaryButton}>
              Open session
            </Link>
            <Link href={`/students/${item.studentId}`} className={secondaryButton}>
              Student profile
            </Link>
          </div>
        </>
      ) : (
        <>
          {editing ? (
            <EditAppointmentForm item={item} onCancel={() => setEditing(false)} />
          ) : (
            <>
              {item.note && <p className="whitespace-pre-wrap text-sm">{item.note}</p>}
              <button type="button" onClick={() => setEditing(true)} className="text-sm font-medium text-accent-dark hover:underline">
                Edit date, time or note
              </button>
            </>
          )}
          {past && <p className="text-sm text-muted">No session record yet. Add the recording or transcript to see themes here.</p>}
          <div className="flex flex-wrap gap-2">
            <Link href={`/students/${item.studentId}?date=${item.date}#add-session`} className={past ? primaryButton : secondaryButton}>
              Add session record
            </Link>
            <Link href={`/students/${item.studentId}`} className={secondaryButton}>
              Student profile
            </Link>
          </div>
          <div className="text-sm">
            <ConfirmButton
              message="Cancel this appointment?"
              confirmLabel="Yes, cancel it"
              url={`/api/appointments/${item.id}`}
              method="DELETE"
              then={`/calendar?m=${month}`}
              className="text-xs text-muted hover:underline"
            >
              Cancel appointment
            </ConfirmButton>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Month grid of appointments and session records. Picking one opens its details beside the grid,
 * with links on into the session and the student's profile.
 */
export function CalendarView({
  month,
  monthLabel,
  prevHref,
  nextHref,
  todayHref,
  today,
  items,
  students,
  initialOpen,
  defaultStudent,
  openForm,
}: {
  month: string;
  monthLabel: string;
  prevHref: string;
  nextHref: string;
  todayHref: string;
  today: string;
  items: CalendarItem[];
  students: Array<{ id: string; name: string }>;
  initialOpen?: string;
  defaultStudent?: string;
  openForm: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(initialOpen && items.some((i) => i.id === initialOpen) ? initialOpen : null);
  const [formOpen, setFormOpen] = useState(openForm);
  const [expandedDays, setExpandedDays] = useState<string[]>([]);

  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: Array<string | null> = [
    ...Array.from({ length: first.getUTCDay() }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const byDay = new Map<string, CalendarItem[]>();
  for (const it of items) byDay.set(it.date, [...(byDay.get(it.date) ?? []), it]);
  const current = items.find((i) => i.id === selected) ?? null;

  const chip = (it: CalendarItem) => {
    const isSelected = selected === it.id;
    const base = "block w-full truncate rounded px-1.5 py-0.5 text-left text-xs";
    const style =
      it.kind === "appointment"
        ? `border border-accent/50 ${it.date < today ? "text-muted" : "text-accent-dark"} bg-surface`
        : "bg-accent-soft text-ink";
    return (
      <button
        key={it.id}
        type="button"
        onClick={() => setSelected(isSelected ? null : it.id)}
        aria-pressed={isSelected}
        title={`${it.studentName}${it.time ? " · " + formatTime(it.time) : ""}`}
        className={`${base} ${style} ${isSelected ? "ring-2 ring-accent" : "hover:bg-canvas"}`}
      >
        {it.kind === "appointment" ? <span className="font-medium">{formatTime(it.time).replace(":00", "")} </span> : <span aria-hidden>✓ </span>}
        {it.studentName}
      </button>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="mr-2 text-2xl font-semibold">Calendar</h1>
          <Link href={prevHref} className={secondaryButton} aria-label="Previous month">
            ←
          </Link>
          <span className="min-w-32 text-center font-medium">{monthLabel}</span>
          <Link href={nextHref} className={secondaryButton} aria-label="Next month">
            →
          </Link>
          <Link href={todayHref} className={secondaryButton}>
            Today
          </Link>
        </div>
        {!formOpen && (
          <button type="button" className={primaryButton} onClick={() => setFormOpen(true)}>
            New appointment
          </button>
        )}
      </div>

      {formOpen && (
        <NewAppointmentForm students={students} defaultStudent={defaultStudent} defaultDate={today.startsWith(month) ? today : `${month}-01`} onCancel={() => setFormOpen(false)} />
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="grid grid-cols-7 border-b border-line bg-canvas text-center text-xs font-semibold uppercase tracking-wide text-muted">
            {WEEKDAYS.map((d) => (
              <div key={d} className="py-2">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {cells.map((date, i) => {
              const dayItems = date ? (byDay.get(date) ?? []) : [];
              const expanded = date ? expandedDays.includes(date) : false;
              const shown = expanded || dayItems.length <= 3 ? dayItems : dayItems.slice(0, 2);
              return (
                <div key={i} className={`min-h-24 min-w-0 border-b border-r border-line p-1 [&:nth-child(7n)]:border-r-0 ${date ? "" : "bg-canvas/60"}`}>
                  {date && (
                    <>
                      <div className={`mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs ${date === today ? "bg-accent font-semibold text-white" : "text-muted"}`}>
                        {Number(date.slice(8))}
                      </div>
                      <div className="space-y-1">
                        {shown.map(chip)}
                        {!expanded && dayItems.length > shown.length && (
                          <button type="button" onClick={() => setExpandedDays((d) => [...d, date])} className="px-1 text-xs text-muted hover:underline">
                            +{dayItems.length - shown.length} more
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <aside className="rounded-xl border border-line bg-surface p-5 lg:sticky lg:top-4" aria-live="polite">
          {current ? (
            <Detail item={current} today={today} month={month} />
          ) : (
            <p className="text-sm text-muted">Select an appointment or a session to see its details. Sessions with a ✓ have a record you can open.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** A small gray "i" that opens a speech-bubble note under it on hover, focus or click. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const open = hover || pinned;

  useEffect(() => {
    if (!pinned) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setPinned(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPinned(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [pinned]);

  return (
    <span ref={ref} className="relative inline-flex" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setPinned((p) => !p)}
        className="text-muted hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 rounded-full"
      >
        <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
          <circle cx="8" cy="8" r="6.5" />
          <path d="M8 7.2v3.6" strokeLinecap="round" />
          <circle cx="8" cy="4.9" r="0.5" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <span role="tooltip" className="absolute -right-2 top-full z-20 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-lg border border-line bg-surface p-3 text-sm font-normal text-ink shadow-md">
          <span className="absolute -top-1.5 right-2.5 h-3 w-3 rotate-45 border-l border-t border-line bg-surface" aria-hidden />
          {children}
        </span>
      )}
    </span>
  );
}

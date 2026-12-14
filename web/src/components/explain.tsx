"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";

import { GLOSSARY, type Term } from "@/lib/glossary";

const ExplainOn = createContext(true);

export function ExplainProvider({ on, children }: { on: boolean; children: React.ReactNode }) {
  return <ExplainOn.Provider value={on}>{children}</ExplainOn.Provider>;
}

/**
 * A word with an explanation: hover on a computer, tap on a phone, or focus with the keyboard.
 * The explanation opens above the page (the browser's top layer), so a scrolling table can't clip it.
 * `icon` puts a small "?" after the label instead, for labels that are already links.
 */
export function Explain({
  term,
  children,
  icon = false,
}: {
  term: Term;
  children?: React.ReactNode;
  icon?: boolean;
}) {
  const on = useContext(ExplainOn);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);

  const place = useCallback(() => {
    const t = tip.current;
    const r = trigger.current?.getBoundingClientRect();
    if (!t || !r) return;
    const width = Math.min(300, window.innerWidth - 24);
    t.style.width = `${width}px`;
    t.style.left = `${Math.max(12, Math.min(r.left, window.innerWidth - 12 - width))}px`;
    const below = r.bottom + 8;
    const height = t.offsetHeight;
    t.style.top = `${below + height > window.innerHeight - 8 ? Math.max(8, r.top - 8 - height) : below}px`;
  }, []);

  useEffect(() => {
    const t = tip.current;
    if (!t || !t.showPopover) return;
    if (open) {
      if (!t.matches(":popover-open")) t.showPopover();
      place();
      const close = (e: Event) => {
        if (e.type === "pointerdown" && trigger.current?.contains(e.target as Node)) return;
        setOpen(false);
      };
      window.addEventListener("scroll", close, { passive: true, capture: true });
      window.addEventListener("resize", close);
      document.addEventListener("pointerdown", close);
      return () => {
        window.removeEventListener("scroll", close, { capture: true });
        window.removeEventListener("resize", close);
        document.removeEventListener("pointerdown", close);
      };
    }
    if (t.matches(":popover-open")) t.hidePopover();
  }, [open, place]);

  if (!on) return icon ? null : <>{children}</>;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-describedby={id}
        aria-expanded={open}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        className={
          icon
            ? "ml-1.5 inline-flex h-[15px] w-[15px] translate-y-[-1px] items-center justify-center rounded-full border border-faint align-middle text-[10px] leading-none font-semibold text-slate hover:border-ink hover:text-ink"
            : "cursor-help text-left text-inherit underline decoration-faint decoration-dotted decoration-1 underline-offset-[3px] hover:decoration-ink"
        }
      >
        {icon ? <span aria-label="What this means">?</span> : children}
      </button>
      {/* A span, not a div: these sit inside paragraphs, where a div would break the page's HTML. */}
      <span
        ref={tip}
        id={id}
        role="tooltip"
        popover="manual"
        className="m-0 rounded-md border border-mortar bg-panel px-3.5 py-2.5 text-left text-[13.5px] leading-[1.5] font-normal whitespace-normal text-ink shadow-[0_4px_16px_rgba(30,35,39,0.12)]"
        style={{ position: "fixed", inset: "auto" }}
      >
        {GLOSSARY[term]}
      </span>
    </>
  );
}

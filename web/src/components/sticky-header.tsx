"use client";

import { useEffect, useRef } from "react";

/** The top bar, pinned while the page scrolls. Publishes its height so table headers pin just below it. */
export function StickyHeader({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const publish = () => document.documentElement.style.setProperty("--nav-h", `${el.offsetHeight}px`);
    publish();
    const watch = new ResizeObserver(publish);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <header ref={ref} className="sticky top-0 z-30 border-b border-mortar bg-ground">
      {children}
    </header>
  );
}

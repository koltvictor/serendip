"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A table's frame, with its column headers pinned under the nav bar as the page scrolls.
 *
 * When the table fits the screen, the frame doesn't scroll and the browser pins the real header row
 * (CSS in globals.css). When it's too wide and scrolls sideways (most tables on a phone), a browser
 * can't pin anything inside it, so a copy of the header row is pinned instead: it appears once the
 * real one scrolls out of sight and slides sideways with the table.
 */
export function TableScroll({ className, children }: { className?: string; children: React.ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);
  const bordered = (className ?? "").includes("border");

  useEffect(() => {
    const f = frame.current;
    const i = inner.current;
    if (!f || !i) return;
    const check = () => setFits(i.scrollWidth <= f.clientWidth + 1);
    check();
    const watch = new ResizeObserver(check);
    watch.observe(f);
    watch.observe(i);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    if (fits) return;
    const f = frame.current;
    const g = ghost.current;
    const table = f?.querySelector("table");
    const head = table?.querySelector("thead");
    if (!f || !g || !table || !head) return;

    let built = false;
    let frameId = 0;
    const navHeight = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-h")) || 0;

    const build = () => {
      // A copy of the header row at the real columns' widths. The copy is for reading the column names:
      // sort links still work, the explanations stay on the real header.
      const copy = document.createElement("table");
      copy.className = table.className;
      copy.style.width = `${table.getBoundingClientRect().width}px`;
      copy.style.tableLayout = "fixed";
      const columns = table.querySelector("colgroup");
      if (columns) copy.appendChild(columns.cloneNode(true)); // tables with set column widths lay out the same way
      const clone = head.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("[popover]").forEach((el) => el.remove());
      clone.querySelectorAll("[id], [aria-describedby]").forEach((el) => {
        el.removeAttribute("id");
        el.removeAttribute("aria-describedby");
      });
      const widths = [...head.querySelectorAll("th")].map((th) => th.getBoundingClientRect().width);
      clone.querySelectorAll("th").forEach((th, n) => {
        const cell = th as HTMLElement;
        cell.style.boxSizing = "border-box"; // the width already includes the cell's padding
        cell.style.width = `${widths[n]}px`;
      });
      copy.appendChild(clone);
      g.replaceChildren(copy);
      built = true;
    };

    const place = () => {
      frameId = 0;
      const nav = navHeight();
      const headBox = head.getBoundingClientRect();
      const frameBox = f.getBoundingClientRect();
      const show = headBox.bottom < nav && frameBox.bottom > nav + headBox.height * 2;
      if (show && !built) build();
      g.style.visibility = show ? "visible" : "hidden";
      if (show && g.firstElementChild) {
        (g.firstElementChild as HTMLElement).style.transform = `translateX(${-f.scrollLeft}px)`;
      }
    };
    const schedule = () => {
      if (!frameId) frameId = requestAnimationFrame(place);
    };
    const rebuild = () => {
      built = false;
      schedule();
    };

    window.addEventListener("scroll", schedule, { passive: true });
    f.addEventListener("scroll", schedule, { passive: true });
    const watch = new ResizeObserver(rebuild);
    watch.observe(table);
    place();
    return () => {
      window.removeEventListener("scroll", schedule);
      f.removeEventListener("scroll", schedule);
      watch.disconnect();
      if (frameId) cancelAnimationFrame(frameId);
      g.replaceChildren();
    };
  }, [fits]);

  return (
    <div ref={wrap} className="relative">
      {!fits && (
        <div className="sticky z-20 h-0" style={{ top: "calc(var(--nav-h, 65px) - 1px)" }} aria-hidden>
          <div
            ref={ghost}
            className={`ghost-head absolute inset-x-0 top-0 overflow-hidden bg-panel ${
              bordered ? "rounded-t-md border border-b-0 border-mortar" : ""
            }`}
            style={{ visibility: "hidden" }}
          />
        </div>
      )}
      <div ref={frame} data-fits={fits ? "true" : "false"} className={`table-frame relative ${className ?? ""}`}>
        <div ref={inner}>{children}</div>
      </div>
    </div>
  );
}

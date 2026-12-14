"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Brief" },
  { href: "/buildings", label: "Buildings" },
  { href: "/accuracy", label: "Accuracy" },
  { href: "/inbox", label: "Inbox" },
  { href: "/settings", label: "Settings" },
];

export function Nav() {
  const pathname = usePathname();
  return (
    <nav className="flex gap-5">
      {ITEMS.map((item) => {
        const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={active ? "text-ink" : "text-quiet transition hover:text-ink"}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

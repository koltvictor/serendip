"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Brief" },
  { href: "/listings", label: "Listings" },
  { href: "/buildings", label: "Buildings" },
  { href: "/accuracy", label: "Accuracy" },
  { href: "/inbox", label: "Inbox" },
  { href: "/settings", label: "Settings" },
];

export function Nav() {
  const pathname = usePathname();
  return (
    <nav className="flex gap-6 text-[14.5px] whitespace-nowrap">
      {ITEMS.map((item) => {
        const active =
          item.href === "/"
            ? pathname === "/"
            : pathname.startsWith(item.href) || (item.href === "/buildings" && /^\/(units|sales)\//.test(pathname));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={
              active
                ? "font-medium text-ink underline decoration-patina decoration-2 underline-offset-[9px]"
                : "text-slate hover:text-ink"
            }
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

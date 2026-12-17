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

/** One row on a computer; on a phone, two rows of three, so every page is in sight without scrolling. */
export function Nav({ phone = false }: { phone?: boolean }) {
  const pathname = usePathname();
  return (
    <nav className={phone ? "grid grid-cols-3 gap-x-4 gap-y-1 text-[15px]" : "flex gap-6 text-[14.5px] whitespace-nowrap"}>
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
            className={`${phone ? "py-1.5" : ""} ${
              active
                ? `font-medium text-ink underline decoration-patina decoration-2 ${phone ? "underline-offset-[6px]" : "underline-offset-[9px]"}`
                : "text-slate hover:text-ink"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

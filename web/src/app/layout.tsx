import type { Metadata, Viewport } from "next";
import "@fontsource-variable/public-sans";

import "./globals.css";

export const metadata: Metadata = {
  title: "Serendip",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#f2f3f1" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans text-[15px] leading-[1.55]">{children}</body>
    </html>
  );
}

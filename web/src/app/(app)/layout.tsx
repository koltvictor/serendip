import { requireUser } from "@/lib/auth";

import { signOut } from "./actions";
import { Nav } from "./nav";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return (
    <div className="mx-auto max-w-[1080px] px-6">
      <header className="flex h-16 items-center justify-between border-b border-line">
        <div className="flex items-center gap-10">
          <a href="/" className="text-[16px] font-medium tracking-[-0.02em]">
            Serendip
          </a>
          <Nav />
        </div>
        <form action={signOut} className="flex items-center gap-4 text-quiet">
          <span className="hidden sm:inline">{user.email}</span>
          <button type="submit" className="transition hover:text-ink">
            Sign out
          </button>
        </form>
      </header>
      <main className="py-10">{children}</main>
    </div>
  );
}

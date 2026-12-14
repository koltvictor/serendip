import { cookies } from "next/headers";

import { ExplainProvider } from "@/components/explain";
import { StickyHeader } from "@/components/sticky-header";
import { requireUser } from "@/lib/auth";
import { firstName } from "@/lib/people";

import { signOut } from "./actions";
import { Nav } from "./nav";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const explain = (await cookies()).get("serendip_explain")?.value !== "off";
  return (
    <div className="mx-auto max-w-[1120px] px-5 sm:px-8">
      <StickyHeader>
        <div className="flex h-16 items-center justify-between gap-6">
          <div className="flex min-w-0 items-center gap-10">
            <a href="/" className="text-[17px] font-[650] tracking-[-0.02em]">
              Serendip
            </a>
            <div className="hidden md:block">
              <Nav />
            </div>
          </div>
          <form action={signOut} className="flex shrink-0 items-center gap-4 text-[14px] text-slate">
            <span className="hidden sm:inline">{firstName(user.email)}</span>
            <button type="submit" className="hover:text-ink">
              Sign out
            </button>
          </form>
        </div>
        <div className="-mx-5 overflow-x-auto px-5 pb-3 md:hidden">
          <Nav />
        </div>
      </StickyHeader>
      <main className="pt-9 pb-20">
        <ExplainProvider on={explain}>{children}</ExplainProvider>
      </main>
    </div>
  );
}

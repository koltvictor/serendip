import { peekLoginToken } from "@/lib/auth";

import { completeSignIn } from "./actions";

// The link only shows a button; signing in takes a click (a POST). Email security
// scanners that open links in advance therefore can't use up the token.
export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; expired?: string }>;
}) {
  const { token } = await searchParams;
  const email = token ? await peekLoginToken(token) : null;

  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-[340px]">
        <p className="mb-10 text-[24px] font-[650] tracking-[-0.02em]">Serendip</p>
        {email ? (
          <form action={completeSignIn}>
            <input type="hidden" name="token" value={token} />
            <p className="mb-4 text-slate">
              Signing in as <span className="text-ink">{email}</span>
            </p>
            <button
              type="submit"
              className="h-10 w-full rounded-md bg-ink text-ground transition hover:bg-patina active:scale-[0.99]"
            >
              Continue
            </button>
          </form>
        ) : (
          <div>
            <p className="text-[15px]">This link has expired or was already used.</p>
            <a href="/login" className="mt-6 inline-block text-slate underline underline-offset-4 hover:text-ink">
              Get a new link
            </a>
          </div>
        )}
      </div>
    </main>
  );
}

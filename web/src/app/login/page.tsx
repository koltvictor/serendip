import { redirect } from "next/navigation";

import { currentUser } from "@/lib/auth";

import { requestLink } from "./actions";

const ERRORS: Record<string, string> = {
  email: "Enter your email address.",
  send: "Couldn't send the email. Try again in a minute.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  if (await currentUser()) redirect("/");
  const params = await searchParams;
  const error = params.error ? ERRORS[params.error] : null;

  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-[340px]">
        <p className="mb-10 text-[24px] font-[650] tracking-[-0.02em]">Serendip</p>
        {params.sent ? (
          <div>
            <p className="text-[15px]">Check your email.</p>
            <p className="mt-2 text-slate">
              If that address has access, a sign-in link is on its way. It works once and expires in 15 minutes.
            </p>
            <a href="/login" className="mt-8 inline-block text-slate underline underline-offset-4 hover:text-ink">
              Use a different address
            </a>
          </div>
        ) : (
          <form action={requestLink}>
            <label htmlFor="email" className="mb-2 block text-slate">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              autoFocus
              placeholder="you@example.com"
              className="h-10 w-full rounded-md border border-mortar bg-panel px-3 outline-none transition focus:border-ink"
            />
            {error && <p className="mt-2 text-[13px] text-oxide">{error}</p>}
            <button
              type="submit"
              className="mt-4 h-10 w-full rounded-md bg-ink text-ground transition hover:bg-patina active:scale-[0.99]"
            >
              Send sign-in link
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

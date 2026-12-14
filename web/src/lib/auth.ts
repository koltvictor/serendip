import "server-only";

import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { one, query } from "./db";

const COOKIE = "serendip_session";
const SESSION_DAYS = 30;

export type User = { email: string };

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
const randomToken = () => crypto.randomBytes(32).toString("base64url");

export function ownerEmails(): string[] {
  return (process.env.OWNER_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isOwner(email: string): boolean {
  return ownerEmails().includes(email.trim().toLowerCase());
}

/** Returns a fresh token, or null if one was sent to this address in the last minute. */
export async function issueLoginToken(email: string): Promise<string | null> {
  const recent = await one(
    "select 1 from login_tokens where email = $1 and created_at > now() - interval '60 seconds'",
    [email],
  );
  if (recent) return null;
  const token = randomToken();
  await query(
    "insert into login_tokens (token_hash, email, expires_at) values ($1, $2, now() + interval '15 minutes')",
    [sha256(token), email],
  );
  return token;
}

/** Checks a link without using it up, so email scanners that open links can't sign anyone in. */
export async function peekLoginToken(token: string): Promise<string | null> {
  const row = await one<{ email: string }>(
    "select email from login_tokens where token_hash = $1 and used_at is null and expires_at > now()",
    [sha256(token)],
  );
  return row?.email ?? null;
}

export async function consumeLoginToken(token: string): Promise<string | null> {
  const row = await one<{ email: string }>(
    `update login_tokens set used_at = now()
     where token_hash = $1 and used_at is null and expires_at > now()
     returning email`,
    [sha256(token)],
  );
  return row?.email ?? null;
}

function secureCookies(): boolean {
  return (process.env.APP_URL ?? "").startsWith("https://");
}

/** Call only from a Server Action or Route Handler (it sets a cookie). */
export async function startSession(email: string): Promise<void> {
  if (!isOwner(email)) throw new Error("Not an owner");
  const id = randomToken();
  const userAgent = (await headers()).get("user-agent")?.slice(0, 300) ?? null;
  await query(
    `insert into users (email, last_login_at) values ($1, now())
     on conflict (email) do update set last_login_at = now()`,
    [email],
  );
  await query(
    `insert into sessions (id_hash, email, expires_at, user_agent)
     values ($1, $2, now() + make_interval(days => $3), $4)`,
    [sha256(id), email, SESSION_DAYS, userAgent],
  );
  (await cookies()).set(COOKIE, id, {
    httpOnly: true,
    secure: secureCookies(),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function currentUser(): Promise<User | null> {
  const id = (await cookies()).get(COOKIE)?.value;
  if (!id) return null;
  const row = await one<{ email: string; stale: boolean }>(
    `select s.email, s.last_seen_at < now() - interval '1 hour' as stale
     from sessions s
     where s.id_hash = $1 and s.expires_at > now()`,
    [sha256(id)],
  );
  if (!row || !isOwner(row.email)) return null;
  if (row.stale) {
    await query("update sessions set last_seen_at = now() where id_hash = $1", [sha256(id)]);
  }
  return { email: row.email };
}

export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}

/** Call only from a Server Action or Route Handler. */
export async function endSession(): Promise<void> {
  const store = await cookies();
  const id = store.get(COOKIE)?.value;
  if (id) await query("delete from sessions where id_hash = $1", [sha256(id)]);
  store.delete(COOKIE);
}

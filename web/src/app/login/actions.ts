"use server";

import { redirect } from "next/navigation";

import { isOwner, issueLoginToken } from "@/lib/auth";
import { sendLoginEmail } from "@/lib/mail";

export async function requestLink(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!email.includes("@")) redirect("/login?error=email");

  // Same response for everyone, so the page never reveals who has access.
  if (isOwner(email)) {
    const token = await issueLoginToken(email);
    if (token) {
      const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
      try {
        await sendLoginEmail(email, `${base}/auth/verify?token=${encodeURIComponent(token)}`);
      } catch (error) {
        console.error("[serendip] sign-in email failed", error);
        redirect("/login?error=send");
      }
    }
  }
  redirect("/login?sent=1");
}

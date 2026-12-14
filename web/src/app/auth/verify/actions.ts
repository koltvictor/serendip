"use server";

import { redirect } from "next/navigation";

import { consumeLoginToken, startSession } from "@/lib/auth";

export async function completeSignIn(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const email = token ? await consumeLoginToken(token) : null;
  if (!email) redirect("/auth/verify?expired=1");
  await startSession(email);
  redirect("/");
}

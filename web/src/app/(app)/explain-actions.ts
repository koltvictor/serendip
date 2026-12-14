"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth";


/** Turn the hover explanations on or off for this browser. They start on. */
export async function setExplanations(form: FormData) {
  await requireUser();
  const on = form.get("on") === "1";
  (await cookies()).set("serendip_explain", on ? "on" : "off", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
  revalidatePath("/", "layout");
}

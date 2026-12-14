import "server-only";

/** Sends the sign-in link. Without RESEND_API_KEY (local development) it prints the link instead. */
export async function sendLoginEmail(to: string, link: string): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log(`\n[serendip] Sign-in link for ${to}:\n${link}\n`);
    return;
  }
  const text = `Sign in to Serendip:\n\n${link}\n\nThe link works once and expires in 15 minutes. If you didn't ask for it, ignore this email.`;
  const html = `<!doctype html><html><body style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:#111;padding:24px">
<p style="font-size:15px;margin:0 0 20px">Sign in to Serendip.</p>
<p style="margin:0 0 24px"><a href="${link}" style="background:#111;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-size:14px">Sign in</a></p>
<p style="font-size:12px;color:#666;margin:0">The link works once and expires in 15 minutes. If you didn't ask for it, ignore this email.</p>
</body></html>`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.MAIL_FROM ?? "Serendip <sign-in@serendip.gallery>",
      to: [to],
      subject: "Your Serendip sign-in link",
      text,
      html,
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

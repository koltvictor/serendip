import { archiveKey, senderAllowed } from "./allow.ts";

interface Env {
  ARCHIVE: R2Bucket;
  ALLOWED_SENDERS: string;
}

export default {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    if (!senderAllowed(message.from, message.headers.get("from"), env.ALLOWED_SENDERS)) {
      message.setReject("This address doesn't accept mail from you.");
      return;
    }
    const raw = await new Response(message.raw).arrayBuffer();
    const now = new Date();
    await env.ARCHIVE.put(archiveKey(now, crypto.randomUUID()), raw, {
      httpMetadata: { contentType: "message/rfc822" },
      customMetadata: { from: message.from, to: message.to, receivedAt: now.toISOString() },
    });
  },
} satisfies ExportedHandler<Env>;

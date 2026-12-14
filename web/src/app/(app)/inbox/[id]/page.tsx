import Link from "next/link";
import { notFound } from "next/navigation";

import { one } from "@/lib/db";
import { formatBytes, formatWhen } from "@/lib/format";

type Doc = {
  id: string;
  sender: string | null;
  subject: string | null;
  received_at: Date;
  size_bytes: number;
  parse_status: string;
  duplicate_of: string | null;
  text_preview: string | null;
  meta: { sender_name?: string; to?: string; attachments?: { filename: string | null; content_type: string }[]; error?: string };
};

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  const doc = await one<Doc>(
    `select id::text, sender, subject, received_at, size_bytes, parse_status,
            duplicate_of::text, text_preview, meta
     from documents where id = $1`,
    [id],
  );
  if (!doc) notFound();
  const attachments = doc.meta.attachments ?? [];

  return (
    <div>
      <Link href="/inbox" className="text-quiet transition hover:text-ink">
        ← Inbox
      </Link>
      <h1 className="mt-4 text-[22px] font-medium tracking-[-0.02em]">{doc.subject ?? "(no subject)"}</h1>

      <dl className="mt-6 grid grid-cols-[120px_1fr] gap-y-2 text-[13px]">
        <dt className="text-quiet">From</dt>
        <dd>{doc.meta.sender_name ? `${doc.meta.sender_name} <${doc.sender}>` : doc.sender ?? "Unknown"}</dd>
        <dt className="text-quiet">Received</dt>
        <dd className="num">{formatWhen(doc.received_at)}</dd>
        <dt className="text-quiet">Size</dt>
        <dd className="num">{formatBytes(doc.size_bytes)}</dd>
        <dt className="text-quiet">Status</dt>
        <dd>
          {doc.parse_status}
          {doc.duplicate_of && (
            <>
              {" "}
              of{" "}
              <Link href={`/inbox/${doc.duplicate_of}`} className="underline underline-offset-4">
                #{doc.duplicate_of}
              </Link>
            </>
          )}
          {doc.meta.error && <span className="text-red-700"> · {doc.meta.error}</span>}
        </dd>
        {attachments.length > 0 && (
          <>
            <dt className="text-quiet">Attachments</dt>
            <dd>{attachments.map((a) => a.filename ?? a.content_type).join(", ")}</dd>
          </>
        )}
      </dl>

      <a
        href={`/inbox/${doc.id}/raw`}
        target="_blank"
        rel="noopener"
        className="mt-6 inline-block rounded-md border border-line bg-panel px-3 py-1.5 transition hover:border-ink"
      >
        Download original (.eml)
      </a>

      <pre className="mt-8 whitespace-pre-wrap rounded-xl border border-line bg-panel px-6 py-5 font-mono text-[12.5px] leading-relaxed text-ink">
        {doc.text_preview ?? "No readable text in this message."}
      </pre>
    </div>
  );
}

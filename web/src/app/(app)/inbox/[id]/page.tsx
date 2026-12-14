import Link from "next/link";
import { notFound } from "next/navigation";

import { one } from "@/lib/db";
import { PageHeader } from "@/components/ui";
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

  const status =
    doc.parse_status === "duplicate" ? "Duplicate of an earlier email" : doc.parse_status === "failed" ? "Couldn't read this email" : "Saved";

  return (
    <div>
      <PageHeader title={doc.subject ?? "(no subject)"} crumbs={[{ href: "/inbox", label: "Inbox" }]} />

      <dl className="mt-6 grid max-w-[720px] grid-cols-[110px_1fr] gap-x-4 gap-y-2 text-[14px]">
        <dt className="text-slate">From</dt>
        <dd className="break-words">{doc.meta.sender_name ? `${doc.meta.sender_name} <${doc.sender}>` : doc.sender ?? "Unknown"}</dd>
        <dt className="text-slate">Received</dt>
        <dd>{formatWhen(doc.received_at)}</dd>
        <dt className="text-slate">Size</dt>
        <dd>{formatBytes(doc.size_bytes)}</dd>
        <dt className="text-slate">Status</dt>
        <dd>
          {status}
          {doc.duplicate_of && (
            <>
              {" "}
              (
              <Link href={`/inbox/${doc.duplicate_of}`} className="underline underline-offset-4">
                open the original
              </Link>
              )
            </>
          )}
          {doc.meta.error && <span className="block text-oxide">{doc.meta.error}</span>}
        </dd>
        {attachments.length > 0 && (
          <>
            <dt className="text-slate">Attachments</dt>
            <dd>{attachments.map((a) => a.filename ?? a.content_type).join(", ")}</dd>
          </>
        )}
      </dl>

      <a
        href={`/inbox/${doc.id}/raw`}
        className="mt-6 inline-block rounded-md border border-mortar bg-panel px-3.5 py-2 text-[14px] font-medium hover:border-ink"
      >
        Download original (.eml)
      </a>
      <p className="mt-2 text-[13px] text-slate">Opens in Apple Mail with working links.</p>

      <pre className="mt-8 max-w-[860px] overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-mortar bg-panel px-5 py-5 font-sans text-[14px] leading-relaxed text-ink">
        {doc.text_preview ?? "No readable text in this message."}
      </pre>
    </div>
  );
}

import Link from "next/link";

import { Explain } from "@/components/explain";
import { TableScroll } from "@/components/table-scroll";
import { Empty, PageHeader, TablePanel } from "@/components/ui";
import { query } from "@/lib/db";
import { int } from "@/lib/flags";
import { formatWhen } from "@/lib/format";

type Row = {
  id: string;
  sender: string | null;
  sender_name: string | null;
  subject: string | null;
  received_at: Date;
  parse_status: string;
  reader: { why?: string; listings?: number; ai?: string } | null;
};

/** Other emails stay on this page this long. The originals stay in the archive regardless: the reader
 * goes back to a site's older mail when it learns that site. */
const OTHER_DAYS = 30;
/** The AI reader reads mail from no listing site once the server has an Anthropic API key (worker: listings/ai_read.py). */
const AI_ON = Boolean(process.env.ANTHROPIC_API_KEY);

/** What the listing reader made of an email, in a few words. */
function readAs(row: Row): { text: string; strong?: boolean; warn?: boolean } {
  if (row.parse_status === "duplicate") return { text: "Duplicate" };
  if (row.parse_status === "archived") return { text: "Not read yet" };
  const why = row.reader?.why;
  const ai = Boolean(row.reader?.ai);
  if (why === "listings") {
    const n = row.reader?.listings ?? 0;
    return { text: `${n} ${n === 1 ? "listing" : "listings"}${ai ? ", read by AI" : ""}`, strong: true };
  }
  if (why === "sender") return { text: AI_ON ? "Waiting for the AI reader" : "Not sent by a listing site" };
  if (why === "not_alert") return { text: ai ? "No sale listings in our neighborhoods (read by AI)" : "Not a listing" };
  return { text: "Couldn't read", warn: true };
}

export default async function InboxPage() {
  const [main, other] = await Promise.all([
    // Listing alerts, plus anything not read yet or that couldn't be read: those need an eye on them.
    query<Row>(
      `select id::text, sender, meta->>'sender_name' as sender_name, subject, received_at, parse_status, meta->'reader' as reader
       from documents where source = 'email' and parse_status in ('parsed', 'failed', 'archived')
       order by received_at desc limit 200`,
    ),
    query<Row>(
      `select id::text, sender, meta->>'sender_name' as sender_name, subject, received_at, parse_status, meta->'reader' as reader
       from documents where source = 'email' and parse_status in ('ignored', 'duplicate')
         and received_at > now() - make_interval(days => $1)
       order by received_at desc limit 200`,
      [OTHER_DAYS],
    ),
  ]);

  return (
    <div>
      <PageHeader
        title="Inbox"
        lead={
          <>
            Every email sent or forwarded to <span className="font-medium text-ink">in@serendip.gallery</span>, kept
            exactly as it arrived. New mail shows up within five minutes.
          </>
        }
      />

      <div className="mt-7">
        {main.rows.length === 0 ? (
          <Empty title="No listing alerts yet">
            Point a saved search at in@serendip.gallery.{" "}
            {AI_ON
              ? "Anything else sent or forwarded to it is read by AI for apartments for sale in our neighborhoods, PDFs included."
              : "Forwarded emails are kept but not read until the AI reader is turned on."}
          </Empty>
        ) : (
          <MailTable rows={main.rows} />
        )}
      </div>

      {other.rows.length > 0 && (
        <details className="group mt-6 rounded-md border border-mortar bg-panel">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-3.5 text-[14.5px] [&::-webkit-details-marker]:hidden">
            <span>
              <span className="font-medium">Other emails</span>{" "}
              <span className="text-slate">
                {int(other.rows.length)}: account emails, forwards, and mail from sites we don&apos;t read yet
              </span>
            </span>
            <span className="shrink-0 text-slate group-open:hidden">Show</span>
            <span className="hidden shrink-0 text-slate group-open:inline">Hide</span>
          </summary>
          <div className="border-t border-mortar px-0 pb-1">
            <MailTable rows={other.rows} bare />
            <p className="px-5 py-3 text-[13px] text-slate">
              These leave this list after {OTHER_DAYS} days. The originals stay in the archive, and when a site&apos;s
              alerts get a reader, its older emails are read too.
            </p>
          </div>
        </details>
      )}
    </div>
  );
}

function MailTable({ rows, bare = false }: { rows: Row[]; bare?: boolean }) {
  const table = (
    <table className="data">
      <thead>
        <tr>
          <th>Subject</th>
          <th>From</th>
          <th className="wide">
            <Explain term="read_as">Read as</Explain>
          </th>
          <th className="r">Received</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const r = readAs(row);
          return (
            <tr key={row.id} className="hover:bg-ground/60">
              <td className="max-w-[460px]">
                <Link href={`/inbox/${row.id}`} className="row-link font-medium">
                  {row.subject ?? "(no subject)"}
                </Link>
              </td>
              <td data-label="From" className="max-w-[260px] truncate text-slate">{row.sender_name ?? row.sender ?? "Unknown sender"}</td>
              <td data-label="Read as" className="wide whitespace-nowrap">
                <span className={r.warn ? "font-medium text-oxide" : r.strong ? "font-medium text-ink" : "text-slate"}>
                  {r.text}
                </span>
              </td>
              <td data-label="Received" className="r whitespace-nowrap text-slate">{formatWhen(row.received_at)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
  // Inside the Other emails card, which already draws the border: just let a narrow screen scroll it.
  if (bare)
    return (
      <TableScroll>
        <div className="min-w-[520px]">{table}</div>
      </TableScroll>
    );
  return <TablePanel minWidth={720} phoneMinWidth={360}>{table}</TablePanel>;
}

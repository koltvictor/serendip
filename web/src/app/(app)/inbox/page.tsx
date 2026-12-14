import Link from "next/link";

import { Explain } from "@/components/explain";
import { Empty, PageHeader, TablePanel } from "@/components/ui";
import { query } from "@/lib/db";
import { formatWhen } from "@/lib/format";

type Row = {
  id: string;
  sender: string | null;
  sender_name: string | null;
  subject: string | null;
  received_at: Date;
  parse_status: string;
  reader: { why?: string; listings?: number } | null;
};

/** What the listing reader made of an email, in a few words. */
function readAs(row: Row): { text: string; strong?: boolean; warn?: boolean } {
  if (row.parse_status === "duplicate") return { text: "Duplicate" };
  if (row.parse_status === "archived") return { text: "Not read yet" };
  const why = row.reader?.why;
  if (why === "listings") {
    const n = row.reader?.listings ?? 0;
    return { text: `${n} ${n === 1 ? "listing" : "listings"}`, strong: true };
  }
  if (why === "sender") return { text: "Not a listing site" };
  if (why === "not_alert") return { text: "Not a listing" };
  return { text: "Couldn't read", warn: true };
}

export default async function InboxPage() {
  const { rows } = await query<Row>(
    `select id::text, sender, meta->>'sender_name' as sender_name, subject, received_at, parse_status, meta->'reader' as reader
     from documents where source = 'email'
     order by received_at desc limit 200`,
  );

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

      {rows.length === 0 ? (
        <div className="mt-7">
          <Empty title="No emails yet">
            Forward a listing alert to in@serendip.gallery, or point a saved search at it.
          </Empty>
        </div>
      ) : (
        <div className="mt-7">
          <TablePanel minWidth={760}>
            <table className="data">
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>From</th>
                  <th className="wide"><Explain term="read_as">Read as</Explain></th>
                  <th className="r">Received</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="hover:bg-ground/60">
                    <td className="max-w-[460px]">
                      <Link href={`/inbox/${row.id}`} className="row-link font-medium">
                        {row.subject ?? "(no subject)"}
                      </Link>
                    </td>
                    <td className="max-w-[260px] truncate text-slate">{row.sender_name ?? row.sender ?? "Unknown sender"}</td>
                    <td className="wide whitespace-nowrap">
                      {(() => {
                        const r = readAs(row);
                        return (
                          <span className={r.warn ? "font-medium text-oxide" : r.strong ? "font-medium text-ink" : "text-slate"}>
                            {r.text}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="r whitespace-nowrap text-slate">{formatWhen(row.received_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TablePanel>
        </div>
      )}
    </div>
  );
}

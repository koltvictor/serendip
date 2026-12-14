import Link from "next/link";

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
};

const STATUS: Record<string, string> = { duplicate: "Duplicate", failed: "Couldn't read" };

export default async function InboxPage() {
  const { rows } = await query<Row>(
    `select id::text, sender, meta->>'sender_name' as sender_name, subject, received_at, parse_status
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
          <TablePanel minWidth={640}>
            <table className="data">
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>From</th>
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
                      {STATUS[row.parse_status] && (
                        <span className="ml-2 text-[12.5px] text-slate">{STATUS[row.parse_status]}</span>
                      )}
                    </td>
                    <td className="max-w-[260px] truncate text-slate">{row.sender_name ?? row.sender ?? "Unknown sender"}</td>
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

import Link from "next/link";

import { query } from "@/lib/db";
import { formatWhen } from "@/lib/format";

type Row = {
  id: string;
  sender: string | null;
  subject: string | null;
  received_at: Date;
  parse_status: string;
};

export default async function InboxPage() {
  const { rows } = await query<Row>(
    `select id::text, sender, subject, received_at, parse_status
     from documents where source = 'email'
     order by received_at desc limit 200`,
  );

  return (
    <div>
      <h1 className="text-[22px] font-medium tracking-[-0.02em]">Inbox</h1>
      <p className="mt-1 text-quiet">
        Every email sent or forwarded to <span className="text-ink">in@serendip.gallery</span>, kept exactly as received.
      </p>

      {rows.length === 0 ? (
        <div className="mt-8 rounded-xl border border-line bg-panel px-6 py-10 text-center">
          <p className="text-[15px]">No emails yet.</p>
          <p className="mt-1 text-quiet">Forward one to in@serendip.gallery. It shows up here within five minutes.</p>
        </div>
      ) : (
        <div className="mt-8 overflow-hidden rounded-xl border border-line bg-panel">
          <table className="w-full table-fixed text-left">
            <thead className="border-b border-line text-[12px] text-quiet">
              <tr>
                <th className="w-[190px] px-5 py-3 font-normal">Received</th>
                <th className="w-[240px] px-5 py-3 font-normal">From</th>
                <th className="px-5 py-3 font-normal">Subject</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-line last:border-0 hover:bg-paper">
                  <td className="num whitespace-nowrap px-5 py-3 text-[13px] text-quiet">{formatWhen(row.received_at)}</td>
                  <td className="truncate px-5 py-3">{row.sender ?? "Unknown sender"}</td>
                  <td className="truncate px-5 py-3">
                    <Link href={`/inbox/${row.id}`} className="hover:underline hover:underline-offset-4">
                      {row.subject ?? "(no subject)"}
                    </Link>
                    {row.parse_status !== "archived" && (
                      <span className="ml-2 rounded border border-line px-1.5 py-0.5 text-[11px] text-quiet">
                        {row.parse_status}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

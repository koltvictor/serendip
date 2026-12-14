import { notFound } from "next/navigation";

import { flagSale } from "@/app/(app)/flags/actions";
import { Facts, Notice, PageHeader } from "@/components/ui";
import { one } from "@/lib/db";
import { FLAG_LABELS, SALE_REASONS, int, titleCase, unitName, usd } from "@/lib/flags";
import { formatDate } from "@/lib/format";

type Sale = {
  id: string;
  bbl: string;
  sale_date: Date;
  price: string;
  flags: string[];
  excluded: boolean;
  unit_label: string | null;
  sqft: number | null;
  building_id: string;
  address: string | null;
};

export default async function FlagSalePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ return?: string; error?: string }>;
}) {
  const { id } = await params;
  const { return: back, error } = await searchParams;
  if (!/^\d+$/.test(id)) notFound();
  const s = await one<Sale>(
    `select s.id::text, s.bbl, s.sale_date, s.price, s.flags, s.excluded, u.unit_label, u.sqft::float as sqft,
            b.id::text as building_id, b.address
     from sales s join units u on u.bbl = s.bbl join buildings b on b.id = u.building_id where s.id = $1`,
    [id],
  );
  if (!s) notFound();
  const building = titleCase(s.address);
  const returnTo = back && /^\/(buildings|units)\/\d+$/.test(back) ? back : `/buildings/${s.building_id}`;

  return (
    <div className="max-w-[760px]">
      <PageHeader
        title="Flag a sale"
        lead="Use this when a recorded sale isn't a fair guide to what units in the building are worth."
        crumbs={[
          { href: "/buildings", label: "Buildings" },
          { href: `/buildings/${s.building_id}`, label: building },
          { href: `/units/${s.bbl}`, label: unitName(s.unit_label) },
        ]}
      />
      <Facts
        className="mt-6"
        items={[
          { label: "Closed", value: formatDate(s.sale_date) },
          { label: "Price", value: usd(s.price) },
          { label: "Size", value: s.sqft ? `${int(s.sqft)} sq ft` : "—" },
          { label: "$/sq ft", value: s.sqft ? usd(Number(s.price) / s.sqft) : "—" },
        ]}
      />
      {(s.excluded || s.flags.length > 0) && (
        <p className="mt-3 text-[14px] text-slate">
          City records already say: {s.excluded ? "not used; " : ""}
          {s.flags.map((f) => FLAG_LABELS[f] ?? f).join("; ") || "nothing unusual"}.
        </p>
      )}
      {error && (
        <div className="mt-4">
          <Notice tone="warn">Pick what&apos;s wrong first.</Notice>
        </div>
      )}

      <form action={flagSale} className="mt-8 rounded-md border border-mortar bg-panel px-5 py-5">
        <input type="hidden" name="sale_id" value={s.id} />
        <input type="hidden" name="return" value={returnTo} />
        <fieldset>
          <legend className="text-[14px] font-medium">What&apos;s wrong with this sale?</legend>
          <div className="mt-3 grid gap-2">
            {Object.entries(SALE_REASONS).map(([key, r]) => (
              <label
                key={key}
                className="flex cursor-pointer items-start gap-3 rounded-md border border-wash px-3.5 py-3 has-[:checked]:border-ink"
              >
                <input type="radio" name="reason" value={key} required className="mt-1 accent-patina" />
                <span>
                  <span className="block font-medium">{r.label}</span>
                  <span className="block text-[13.5px] text-slate">{r.effect}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="mt-4 block">
          <span className="text-[14px] font-medium">Note</span>
          <span className="ml-1 text-[13px] text-slate">(optional)</span>
          <input
            name="note"
            maxLength={1000}
            placeholder="e.g. Sold to the owner's daughter"
            className="mt-1 w-full rounded-md border border-mortar bg-ground/40 px-3 py-2"
          />
        </label>
        <div className="mt-5 flex items-center gap-4">
          <button className="rounded-md bg-ink px-4 py-2 text-[14px] font-medium text-ground hover:bg-patina">
            Flag this sale
          </button>
          <a href={returnTo} className="text-[14px] text-slate hover:text-ink">
            Cancel
          </a>
        </div>
      </form>
    </div>
  );
}

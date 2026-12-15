"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { one, query } from "@/lib/db";
import { CONDITION_NAMES, SCOPE_NAMES } from "@/lib/deals";

const TEXT_MAX = 20_000;

function field(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

/** "$2,150", "2150", "2.1k" -> dollars; empty -> null; unreadable -> NaN so the page can say so. */
function dollars(raw: string): number | null {
  if (!raw) return null;
  const m = raw.toLowerCase().replace(/[$,\s]|\/mo(nth)?/g, "").match(/^(\d+(?:\.\d+)?)([mk])?$/);
  if (!m) return Number.NaN;
  const n = Number(m[1]) * (m[2] === "m" ? 1_000_000 : m[2] === "k" ? 1_000 : 1);
  return n > 0 && n < 100_000_000 ? Math.round(n) : Number.NaN;
}

/**
 * Saves the pasted listing text and our own figures for a unit, each as a new fact: nothing is
 * overwritten, the latest one counts, and the page shows who entered it and when.
 */
export async function saveDealInputs(form: FormData) {
  const user = await requireUser();
  const bbl = field(form, "bbl");
  if (!/^\d{10}$/.test(bbl)) redirect("/listings");
  const unit = await one<{ bbl: string }>("select bbl from units where bbl = $1", [bbl]);
  if (!unit) redirect("/listings");

  const text = field(form, "listing_text").slice(0, TEXT_MAX);
  const scope = field(form, "scope");
  const condition = field(form, "condition");
  const budget = dollars(field(form, "budget"));
  const commonCharges = dollars(field(form, "common_charges"));
  const taxes = dollars(field(form, "taxes"));
  if ([budget, commonCharges, taxes].some((v) => v != null && Number.isNaN(v))) {
    redirect(`/units/${bbl}?error=dollars#details`);
  }
  const ours = {
    scope: scope in SCOPE_NAMES ? scope : null,
    condition: condition in CONDITION_NAMES ? condition : null,
    budget,
    common_charges: commonCharges,
    taxes,
  };

  const latest = await query<{ field: string; value: Record<string, unknown> }>(
    `select distinct on (field) field, value from facts
     where subject_kind = 'unit' and subject_id = $1 and field in ('listing_text', 'deal_inputs')
     order by field, observed_at desc`,
    [bbl],
  );
  const before = (f: string) => latest.rows.find((r) => r.field === f)?.value;
  const writes: [string, unknown][] = [];
  if ((before("listing_text")?.text ?? "") !== text) writes.push(["listing_text", { text }]);
  const was = before("deal_inputs") ?? {};
  const toDb = { scope: ours.scope, condition: ours.condition, budget: ours.budget, commonCharges: ours.common_charges, taxes: ours.taxes };
  if (JSON.stringify(toDb) !== JSON.stringify({ scope: was.scope ?? null, condition: was.condition ?? null, budget: was.budget ?? null, commonCharges: was.commonCharges ?? null, taxes: was.taxes ?? null })) {
    writes.push(["deal_inputs", toDb]);
  }
  for (const [f, value] of writes) {
    await query(
      `insert into facts (subject_kind, subject_id, field, value, recorded_by) values ('unit', $1, $2, $3, $4)`,
      [bbl, f, JSON.stringify(value), user.email],
    );
  }
  revalidatePath(`/units/${bbl}`);
  revalidatePath("/listings");
  revalidatePath("/");
  redirect(`/units/${bbl}?saved=deal#details`);
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { one, query } from "@/lib/db";
import { EXCLUDING_SALE_REASONS, SALE_REASONS, UNIT_REASONS } from "@/lib/flags";

const NOTE_MAX = 1000;

function text(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

/** "$2.4M", "2,400,000", "2.4m", "950k" -> dollars. Empty or unreadable -> null. */
function parseDollars(raw: string): number | null {
  const s = raw.toLowerCase().replace(/[$,\s]/g, "");
  const m = s.match(/^(\d+(?:\.\d+)?)([mk])?$/);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] === "m" ? 1_000_000 : m[2] === "k" ? 1_000 : 1);
  return n > 0 && n < 1_000_000_000 ? Math.round(n) : null;
}

/** Ask the worker to re-run the valuation; it checks every few minutes. */
async function requestValuation() {
  await query(
    `insert into job_state (key, value, updated_at) values ('valuation_requested', to_jsonb(now()::text), now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
  );
}

/** Only redirect back to one of our own pages: a path, optionally with an #anchor. */
function safeReturn(path: string, fallback: string): string {
  return /^\/(buildings|units|accuracy)(\/\d+)?(#[a-z-]+)?$/.test(path) ? path : fallback;
}

export async function flagUnit(form: FormData) {
  const user = await requireUser();
  const bbl = text(form, "bbl");
  const reason = text(form, "reason");
  if (!/^\d{10}$/.test(bbl) || !(reason in UNIT_REASONS)) redirect(`/units/${bbl}?error=reason#flag`);
  const valueRaw = text(form, "value");
  const value = valueRaw ? parseDollars(valueRaw) : null;
  if (valueRaw && value == null) redirect(`/units/${bbl}?error=value#flag`);
  const estimate = await one<{ predicted_price: string }>(
    "select predicted_price from predictions where kind = 'live' and subject_kind = 'unit' and subject_id = $1",
    [bbl],
  );
  await query(
    `insert into flags (subject_kind, subject_id, asset_kind, asset_id, reason, value_usd, note, estimate_usd, created_by)
     values ('unit', $1, 'unit', $1, $2, $3, $4, $5, $6)`,
    [bbl, reason, value, text(form, "note").slice(0, NOTE_MAX) || null, estimate?.predicted_price ?? null, user.email],
  );
  revalidatePath("/accuracy");
  redirect(`/units/${bbl}?flagged=1#flag`);
}

export async function flagSale(form: FormData) {
  const user = await requireUser();
  const saleId = text(form, "sale_id");
  const reason = text(form, "reason");
  if (!/^\d+$/.test(saleId)) redirect("/buildings");
  if (!(reason in SALE_REASONS)) redirect(`/sales/${saleId}/flag?error=reason`);
  const sale = await one<{ bbl: string; building_id: string }>(
    "select s.bbl, u.building_id::text from sales s join units u on u.bbl = s.bbl where s.id = $1",
    [saleId],
  );
  if (!sale) redirect("/buildings");
  await query(
    `insert into flags (subject_kind, subject_id, asset_kind, asset_id, reason, note, created_by)
     values ('sale', $2, 'unit', $1, $3, $4, $5)`,
    [sale.bbl, saleId, reason, text(form, "note").slice(0, NOTE_MAX) || null, user.email],
  );
  if (EXCLUDING_SALE_REASONS.includes(reason)) await requestValuation();
  revalidatePath(`/buildings/${sale.building_id}`);
  const back = safeReturn(text(form, "return"), `/buildings/${sale.building_id}`).split("#")[0];
  redirect(`${back}?flagged=sale#sales`);
}

/** Unit flag: mark done. Sale flag: remove it, and the sale counts again. */
export async function closeFlag(form: FormData) {
  const user = await requireUser();
  const id = text(form, "id");
  if (!/^\d+$/.test(id)) redirect("/accuracy#flags");
  const flag = await one<{ kind: string; reason: string; bbl: string }>(
    `update flags set closed_at = now(), closed_by = $2 where id = $1 and closed_at is null
     returning subject_kind as kind, reason, asset_id as bbl`,
    [id, user.email],
  );
  if (flag?.kind === "sale" && EXCLUDING_SALE_REASONS.includes(flag.reason)) await requestValuation();
  revalidatePath("/accuracy");
  redirect(safeReturn(text(form, "return"), "/accuracy#flags"));
}

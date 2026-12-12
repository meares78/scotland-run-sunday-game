import { createClient } from "@/lib/supabase/server";
import { periodFrom, type Period } from "./period";

export type Search = Promise<Record<string, string | string[] | undefined>>;
export interface Ctx { period: Period; club: string | null; q: string }

/** Filters from the address: period, comparison and club. Kept in the address so they follow you between pages. */
export async function ctxFrom(searchParams: Search): Promise<Ctx> {
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined));
  const club = one("club");
  const period = periodFrom({ range: one("range"), from: one("from"), to: one("to") });
  const q = new URLSearchParams();
  for (const k of ["range", "from", "to", "club"]) { const v = one(k); if (v) q.set(k, v); }
  return { period, club: club && /^[0-9a-f-]{36}$/.test(club) ? club : null, q: q.toString() };
}

/** Call an owner-only analytics function. The database refuses anyone else. */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

import { createClient } from "@/lib/supabase/server";

/**
 * Machine interface for scheduled reports and a future AI product agent.
 * GET  /api/analytics/v1/{definitions|weekly_report|snapshots|features|releases|recommendations}?from=YYYY-MM-DD&to=YYYY-MM-DD&metric=key
 * POST /api/analytics/v1/propose_recommendation  (JSON body; key needs recommendations:propose)
 * Header: Authorization: Bearer mga_...   Aggregates and definitions only; never raw events or personal details.
 */
const READ = new Set(["definitions", "weekly_report", "snapshots", "features", "releases", "recommendations"]);

async function handle(req: Request, resource: string, params: Record<string, unknown>) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!token.startsWith("mga_")) return Response.json({ error: "missing or malformed key" }, { status: 401 });
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("analytics_api", { p_token: token, p_resource: resource, p_params: params });
  if (error) {
    const status = error.code === "28000" ? 401 : error.code === "42501" ? 403 : 500;
    return Response.json({ error: status === 500 ? "server error" : error.message }, { status });
  }
  return Response.json({ resource, generated_at: new Date().toISOString(), data }, { headers: { "cache-control": "no-store" } });
}

export async function GET(req: Request, { params }: { params: Promise<{ resource: string }> }) {
  const { resource } = await params;
  if (!READ.has(resource)) return Response.json({ error: "unknown resource" }, { status: 404 });
  const u = new URL(req.url);
  return handle(req, resource, Object.fromEntries([...u.searchParams.entries()].filter(([k]) => ["from", "to", "metric"].includes(k))));
}

export async function POST(req: Request, { params }: { params: Promise<{ resource: string }> }) {
  const { resource } = await params;
  if (resource !== "propose_recommendation") return Response.json({ error: "unknown resource" }, { status: 404 });
  let body: Record<string, unknown>;
  try { body = (await req.json()) as Record<string, unknown>; } catch { return Response.json({ error: "JSON body required" }, { status: 400 }); }
  if (typeof body.title !== "string" || !body.title.trim()) return Response.json({ error: "title required" }, { status: 400 });
  return handle(req, resource, body);
}

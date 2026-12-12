import { createClient } from "@/lib/supabase/server";
import { notifyIfDue } from "@/lib/pi/notify";

/**
 * The agents' interface. Analysis key (reports:write): pi_pending, pi_report, pi_annotate, pi_propose, pi_questions,
 * pi_answer, pi_revise. Development key (dev:tasks): dev_tasks, dev_claim, dev_update, dev_release_check, dev_released.
 * POST JSON params with "Authorization: Bearer mga_...". No key can approve, and nothing here deploys.
 */
const RESOURCES = new Set(["pi_pending", "pi_report", "pi_annotate", "pi_propose", "pi_questions", "pi_answer", "pi_revise",
  "dev_tasks", "dev_claim", "dev_update", "dev_release_check", "dev_released"]);

export async function POST(req: Request, { params }: { params: Promise<{ resource: string }> }) {
  const { resource } = await params;
  if (!RESOURCES.has(resource)) return Response.json({ error: "unknown resource" }, { status: 404 });
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!token.startsWith("mga_")) return Response.json({ error: "missing key" }, { status: 401 });
  let body: Record<string, unknown> = {};
  try { const t = await req.text(); body = t ? JSON.parse(t) : {}; } catch { return Response.json({ error: "JSON body required" }, { status: 400 }); }
  if (JSON.stringify(body).length > 200_000) return Response.json({ error: "too large" }, { status: 413 });
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pi_agent", { p_token: token, p_resource: resource, p_params: body });
  if (error) {
    const status = error.code === "28000" ? 401 : error.code === "42501" ? 403 : 400;
    return Response.json({ error: error.message }, { status });
  }
  if (resource === "pi_annotate") await notifyIfDue().catch(() => null);
  return Response.json({ resource, data }, { headers: { "cache-control": "no-store" } });
}

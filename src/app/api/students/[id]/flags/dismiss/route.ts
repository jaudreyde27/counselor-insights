import { getCurrentCounselor } from "@/lib/auth";
import { withCounselor } from "@/lib/db";
import { dismissFlag } from "@/lib/data/flags-db";
import { isSameSiteRequest } from "@/lib/remove-student";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/students/{id}/flags/dismiss with a JSON body { flag_type, reason, note?, escalation_date? }.
 * Closes the active card for that flag type and saves the signed-in counselor's name, the date, the reason and the
 * note. (A plain request, like the other buttons; the note travels in the body, never in the web address.)
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isSameSiteRequest(request)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await ctx.params;
  const counselor = await getCurrentCounselor();
  if (!counselor) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!UUID.test(id)) return Response.json({ error: "Not found" }, { status: 404 });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const flagType = str(body.flag_type);
  const escalation = str(body.escalation_date).trim();

  const result = await withCounselor(counselor.id, (c) =>
    dismissFlag(c, { id: counselor.id, displayName: counselor.displayName }, id, flagType, {
      reason: str(body.reason),
      note: str(body.note),
      escalation_date: escalation === "" ? null : escalation,
    }),
  );
  if (result.ok) return Response.json({ ok: true });
  return Response.json({ error: result.message }, { status: result.code === "not_found" ? 404 : 400 });
}

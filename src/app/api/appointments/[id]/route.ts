import { getCurrentCounselor } from "@/lib/auth";
import { withCounselor } from "@/lib/db";
import { deleteAppointment } from "@/lib/data/appointments";
import { isSameSiteRequest } from "@/lib/remove-student";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** DELETE /api/appointments/{id}: cancels an appointment. Only the signed-in counselor who owns it can. */
export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isSameSiteRequest(request)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await ctx.params;
  const counselor = await getCurrentCounselor();
  if (!counselor) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!UUID.test(id)) return Response.json({ error: "Not found" }, { status: 404 });
  const deleted = await withCounselor(counselor.id, (c) => deleteAppointment(c, counselor.id, id));
  return deleted ? Response.json({ ok: true }) : Response.json({ error: "Not found" }, { status: 404 });
}

import { beforeEach, describe, expect, it, vi } from "vitest";

// The cancel-appointment endpoint: who may call it, and what it answers. The data layer is mocked here (it is tested
// against the real database in review-calendar-flows.test.ts), so this file needs no database.
const getCurrentCounselor = vi.fn();
const withCounselor = vi.fn();
const deleteAppointment = vi.fn();

vi.mock("@/lib/auth", () => ({ getCurrentCounselor: () => getCurrentCounselor() }));
vi.mock("@/lib/db", () => ({ withCounselor: (id: string, fn: (c: unknown) => unknown) => withCounselor(id, fn) }));
vi.mock("@/lib/data/appointments", () => ({ deleteAppointment: (...a: unknown[]) => deleteAppointment(...a) }));

const { DELETE } = await import("@/app/api/appointments/[id]/route");

const ID = "712e0b20-7bf9-4167-af73-169af14de753";
const call = (id: string, site?: string) =>
  DELETE(new Request(`https://studentcounseling.persimmon-care.com/api/appointments/${id}`, { method: "DELETE", headers: site ? { "sec-fetch-site": site } : {} }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  withCounselor.mockImplementation(async (_id: string, fn: (c: unknown) => unknown) => fn({}));
});

describe("DELETE /api/appointments/{id}", () => {
  it("refuses a request from another site, before checking anything else", async () => {
    const res = await call(ID, "cross-site");
    expect(res.status).toBe(403);
    expect(getCurrentCounselor).not.toHaveBeenCalled();
    expect(deleteAppointment).not.toHaveBeenCalled();
  });

  it("refuses a same-site request from a signed-out visitor", async () => {
    getCurrentCounselor.mockResolvedValue(null);
    const res = await call(ID, "same-origin");
    expect(res.status).toBe(401);
    expect(deleteAppointment).not.toHaveBeenCalled();
  });

  it("answers 404 for an id that is not a UUID, without touching the database", async () => {
    getCurrentCounselor.mockResolvedValue({ id: "c1" });
    const res = await call("not-a-uuid", "same-origin");
    expect(res.status).toBe(404);
    expect(withCounselor).not.toHaveBeenCalled();
  });

  it("answers 404 when the appointment is not this counselor's (or is already gone)", async () => {
    getCurrentCounselor.mockResolvedValue({ id: "c1" });
    deleteAppointment.mockResolvedValue(false);
    const res = await call(ID, "same-origin");
    expect(res.status).toBe(404);
  });

  it("deletes the counselor's own appointment and says so", async () => {
    getCurrentCounselor.mockResolvedValue({ id: "c1" });
    deleteAppointment.mockResolvedValue(true);
    const res = await call(ID, "same-origin");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(withCounselor).toHaveBeenCalledWith("c1", expect.any(Function));
    expect(deleteAppointment).toHaveBeenCalledWith(expect.anything(), "c1", ID);
  });

  it("accepts a request with no site header (a plain same-site fetch)", async () => {
    getCurrentCounselor.mockResolvedValue({ id: "c1" });
    deleteAppointment.mockResolvedValue(true);
    expect((await call(ID)).status).toBe(200);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ from: vi.fn(), reconcile: vi.fn(), update: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.from } }));
vi.mock("@/lib/shared-light.server", () => ({ reconcileSharedLight: mocks.reconcile }));
import { attendExactCall } from "@/lib/attend-call.server";
let pending = true;
let race = false;
let rule = "after_10s";
let writeError = false;
const filters: unknown[][] = [];
beforeEach(() => {
  vi.clearAllMocks(); filters.length = 0; pending = true; race = false; rule = "after_10s"; writeError = false;
  mocks.reconcile.mockResolvedValue({ status: "applied", state: "white" });
  mocks.from.mockImplementation((table: string) => {
    let writing = false;
    const chain = {
      select: () => chain,
      eq: (...args: unknown[]) => { filters.push(args); return chain; },
      maybeSingle: async () => ({ data: { id: "call-500", status: pending ? "pending" : "attended", called_at: new Date(Date.now() - 20000).toISOString() }, error: null }),
      single: async () => ({ data: { new_call_rule: rule }, error: null }),
      update: (patch: unknown) => { writing = true; mocks.update(patch); return chain; },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: writing && !race ? [{ id: "call-500" }] : [], error: writeError ? new Error("failed") : null }).then(resolve),
    };
    expect(["calls", "app_settings"]).toContain(table);
    return chain;
  });
});
describe("direct call attendance", () => {
  it("attends the exact call, preserves final time and cooldown, then reconciles SERVER", async () => {
    const result = await attendExactCall("call-500", "production", null);
    expect(result).toEqual({ ok: true, changed: true, lightWarning: false });
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: "attended", duration_seconds: 20, attended_by: null }));
    const patch = mocks.update.mock.calls[0]?.[0] as { attended_at: string; cooldown_until: string };
    expect(Date.parse(patch.cooldown_until) - Date.parse(patch.attended_at)).toBe(10000);
    expect(filters).toContainEqual(["id", "call-500"]);
    expect(filters).toContainEqual(["status", "pending"]);
    expect(filters).toContainEqual(["environment", "production"]);
    expect(mocks.reconcile).toHaveBeenCalledWith("screen_attended");
    expect(mocks.update.mock.invocationCallOrder[0]).toBeLessThan(mocks.reconcile.mock.invocationCallOrder[0]!);
  });
  it("never dispatches physical lights for demo attendance", async () => {
    await attendExactCall("call-500", "demo", "user");
    expect(mocks.reconcile).not.toHaveBeenCalled();
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ attended_by: "user" }));
  });
  it("does nothing when already attended", async () => {
    pending = false;
    expect((await attendExactCall("call-500", "production", null)).changed).toBe(false);
    expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.reconcile).not.toHaveBeenCalled();
  });
  it("a physical attend winning the race cannot finish a newer call or resend lights", async () => {
    race = true;
    expect((await attendExactCall("call-500", "production", null)).changed).toBe(false);
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });
  it("lighting failure does not undo attendance", async () => {
    mocks.reconcile.mockRejectedValue(new Error("offline"));
    expect(await attendExactCall("call-500", "production", null)).toEqual({ ok: true, changed: true, lightWarning: true });
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });
  it("does not dispatch lights when the attendance write fails", async () => {
    writeError = true;
    await expect(attendExactCall("call-500", "production", null)).rejects.toThrow();
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });
  it.each([["after_30s", 30], ["immediate", 0]])("preserves %s cooldown", async (value, seconds) => {
    rule = value;
    await attendExactCall("call-500", "production", null);
    const patch = mocks.update.mock.calls[0]?.[0] as { attended_at: string; cooldown_until: string };
    expect(Date.parse(patch.cooldown_until) - Date.parse(patch.attended_at)).toBe(seconds * 1000);
  });
});

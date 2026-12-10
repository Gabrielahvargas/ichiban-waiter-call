import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: mocks }));
import { attendPairedCall } from "@/lib/attend-call.server";
const input = { screenId: "screen", token: "test", callId: "500-call" };
beforeEach(() => { vi.clearAllMocks(); });
describe("paired attendance access boundary", () => {
  it("rejects invalid or unpaired screen tokens before any update", async () => {
    mocks.rpc.mockResolvedValue({ data: { ok: false }, error: null });
    await expect(attendPairedCall(input)).rejects.toThrow("Unauthorized");
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("rejects calls outside the screen's table/environment scope", async () => {
    mocks.rpc.mockResolvedValue({ data: { ok: true, calls: [{ id: "other" }], screen: { environment: "production" } }, error: null });
    await expect(attendPairedCall(input)).rejects.toThrow("Unauthorized");
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("uses the environment from the verified screen", async () => {
    mocks.rpc.mockResolvedValue({ data: { ok: true, calls: [{ id: "500-call" }], screen: { environment: "demo" } }, error: null });
    const filters: unknown[][] = [];
    const chain = { select: () => chain, eq: (...args: unknown[]) => { filters.push(args); return chain; }, maybeSingle: async () => ({ data: { status: "attended" }, error: null }) };
    mocks.from.mockReturnValue(chain);
    await expect(attendPairedCall(input)).resolves.toEqual({ ok: true, changed: false, lightWarning: false });
    expect(filters).toContainEqual(["environment", "demo"]);
    expect(mocks.rpc).toHaveBeenCalledWith("screen_state", { p_screen_id: "screen", p_device_token: "test" });
  });
});

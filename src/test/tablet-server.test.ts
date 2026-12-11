import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  insert: vi.fn(),
  scene: vi.fn(),
  colour: vi.fn(),
  sync: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: m.rpc, from: m.from },
}));
vi.mock("@/lib/tuya.server", () => ({ setGroupScene: m.scene, setGroupColour: m.colour }));
vi.mock("@/lib/shared-light.server", () => ({ syncSharedLight: m.sync }));
import { tabletLights, tabletPress } from "@/lib/tablet.server";

let screen: { ok: boolean; screen?: { tables: number[] | null; environment: string } };
let row: Record<string, unknown> | null;
let ingest: { result: string; duplicate: boolean };
const auth = { screenId: "s", token: "t".repeat(20), table: 500 };

beforeEach(() => {
  vi.clearAllMocks();
  screen = { ok: true, screen: { tables: null, environment: "production" } };
  row = {
    light_group_id: "group-500",
    call_button: 1,
    attend_button: 2,
    call_click_type: "single_click",
    attend_click_type: "single_click",
  };
  ingest = { result: "call_created", duplicate: false };
  m.rpc.mockImplementation(async (fn: string) =>
    fn === "screen_state" ? { data: screen, error: null } : { data: ingest, error: null },
  );
  m.from.mockImplementation(() => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: row, error: null }),
      insert: async (v: unknown) => {
        m.insert(v);
        return { error: null };
      },
    };
    return chain;
  });
  m.scene.mockResolvedValue(undefined);
  m.colour.mockResolvedValue(undefined);
  m.sync.mockResolvedValue({ status: "applied" });
});

describe("tablet lights", () => {
  it("SHOW puts the table's light group in scene mode and logs it", async () => {
    expect(await tabletLights({ ...auth, effect: "scene" })).toEqual({
      status: "sent",
      quota: false,
    });
    expect(m.scene).toHaveBeenCalledWith("group-500");
    expect(m.insert).toHaveBeenCalledWith(
      expect.objectContaining({ source: "tablet", table_number: 500, result: "tablet_scene_sent" }),
    );
  });
  it("FUEGO and RESET send a solid colour; reset is red", async () => {
    await tabletLights({ ...auth, effect: "fire" });
    await tabletLights({ ...auth, effect: "red" });
    expect(m.colour.mock.calls).toEqual([
      ["group-500", 20],
      ["group-500", 0],
    ]);
  });
  it("reports the fallback when the table has no direct light control", async () => {
    row = { light_group_id: null };
    expect((await tabletLights({ ...auth, effect: "scene" })).status).toBe("not_configured");
    expect(m.scene).not.toHaveBeenCalled();
  });
  it("reports a failed command instead of pretending it worked", async () => {
    m.scene.mockRejectedValue(new Error("tuya_group_command_failed: 1/2 bulbs [x=quota]"));
    expect(await tabletLights({ ...auth, effect: "scene" })).toEqual({
      status: "failed",
      quota: true,
    });
  });
  it("demo screens never dispatch real lights", async () => {
    screen.screen!.environment = "demo";
    expect((await tabletLights({ ...auth, effect: "red" })).status).toBe("demo");
    expect(m.colour).not.toHaveBeenCalled();
  });
  it("rejects an unpaired token, a table outside the screen's scope and a table outside 100-900", async () => {
    screen = { ok: false };
    await expect(tabletLights({ ...auth, effect: "scene" })).rejects.toThrow("Unauthorized");
    screen = { ok: true, screen: { tables: [100], environment: "production" } };
    await expect(tabletLights({ ...auth, effect: "scene" })).rejects.toThrow("Unauthorized");
    await expect(tabletLights({ ...auth, table: 1000, effect: "scene" })).rejects.toThrow(
      "Unauthorized",
    );
    expect(m.scene).not.toHaveBeenCalled();
  });
});

describe("tablet waiter call", () => {
  it("creates the call with the table's own mapping, syncs SERVER and creates no music order", async () => {
    const key = "11111111-1111-4111-8111-111111111111";
    expect(await tabletPress({ ...auth, kind: "call", key })).toEqual({
      result: "call_created",
      lightWarning: false,
    });
    expect(m.rpc).toHaveBeenCalledWith(
      "ingest_button_event",
      expect.objectContaining({
        p_table_number: 500,
        p_button: 1,
        p_environment: "production",
        p_source: "tablet",
        p_idempotency_key: key,
      }),
    );
    expect(m.rpc.mock.calls.map((c) => c[0])).not.toContain("music_enqueue_from_event");
    expect(m.sync).toHaveBeenCalledWith("call_created");
    expect(m.scene).not.toHaveBeenCalled();
    expect(m.colour).not.toHaveBeenCalled();
  });
  it("confirms attention with the attend button and reconciles SERVER", async () => {
    ingest = { result: "call_attended", duplicate: false };
    await tabletPress({ ...auth, kind: "attend", key: "k" });
    expect(m.rpc).toHaveBeenCalledWith(
      "ingest_button_event",
      expect.objectContaining({ p_button: 2 }),
    );
    expect(m.sync).toHaveBeenCalledWith("call_attended");
  });
  it("falls back to buttons 3/4 and skips SERVER when nothing changed or in demo", async () => {
    row = null;
    ingest = { result: "ignored_no_pending", duplicate: false };
    await tabletPress({ ...auth, kind: "attend", key: "k" });
    expect(m.rpc).toHaveBeenCalledWith(
      "ingest_button_event",
      expect.objectContaining({ p_button: 4 }),
    );
    screen.screen!.environment = "demo";
    ingest = { result: "call_created", duplicate: false };
    await tabletPress({ ...auth, kind: "call", key: "k" });
    expect(m.sync).not.toHaveBeenCalled();
  });
  it("a SERVER light failure is a warning, not a lost call", async () => {
    m.sync.mockRejectedValue(new Error("offline"));
    expect(await tabletPress({ ...auth, kind: "call", key: "k" })).toEqual({
      result: "call_created",
      lightWarning: true,
    });
  });
});

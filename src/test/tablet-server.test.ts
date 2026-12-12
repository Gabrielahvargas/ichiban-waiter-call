import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  scene: vi.fn(),
  colour: vi.fn(),
  hsv: vi.fn(),
  white: vi.fn(),
  read: vi.fn(),
  restore: vi.fn(),
  sync: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: m.rpc, from: m.from },
}));
vi.mock("@/lib/tuya.server", () => ({
  setGroupScene: m.scene,
  setGroupColour: m.colour,
  setGroupHsv: m.hsv,
  setGroupWhite: m.white,
  getGroupState: m.read,
  restoreGroupState: m.restore,
}));
vi.mock("@/lib/shared-light.server", () => ({ syncSharedLight: m.sync }));
import {
  CLAIM_STALE_MS,
  tabletClaim,
  tabletLights,
  tabletPress,
  tabletRelease,
  tabletSafetyColor,
  tabletSetup,
} from "@/lib/tablet.server";

type Row = Record<string, unknown>;
let db: Record<string, Row[]>;
let screen: { ok: boolean; screen?: { tables: number[] | null; environment: string } };
let ingest: { result: string; duplicate: boolean };
/** Order of light work, to prove "save state, then send, then confirm". */
let steps: string[];
/** Runs just before the next write, to play another tablet arriving in between. */
let beforeWrite: (() => void) | null;

const A = "tablet-a";
const B = "tablet-b";
const auth = { screenId: A, token: "t".repeat(20), table: 500 };
const ORIGINAL = {
  devices: [
    {
      id: "bulb-1",
      status: [
        { code: "switch_led", value: true },
        { code: "work_mode", value: "white" },
        { code: "bright_value_v2", value: 600 },
        { code: "temp_value_v2", value: 300 },
      ],
    },
  ],
};

/** Small in-memory stand-in for the database client. */
function table(name: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let op: "select" | "insert" | "update" | "delete" = "select";
  let payload: Row = {};
  const run = async () => {
    if (op !== "select" && name === "tablet_table_claims" && beforeWrite) {
      const hook = beforeWrite;
      beforeWrite = null;
      hook();
    }
    const rows = (db[name] ??= []);
    if (op === "insert") {
      if (
        name === "tablet_table_claims" &&
        rows.some(
          (r) =>
            r["environment"] === payload["environment"] &&
            r["table_number"] === payload["table_number"],
        )
      )
        return { data: null, error: { code: "23505" } };
      rows.push({ last_seen_at: new Date().toISOString(), original_state: null, ...payload });
      return { data: [payload], error: null };
    }
    const hit = rows.filter((r) => filters.every((f) => f(r)));
    if (op === "update") hit.forEach((r) => Object.assign(r, payload));
    if (op === "delete") db[name] = rows.filter((r) => !hit.includes(r));
    return { data: hit.map((r) => ({ ...r })), error: null };
  };
  const q = {
    select: () => q,
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
    neq: (k: string, v: unknown) => (filters.push((r) => r[k] !== v), q),
    insert: (v: Row) => ((op = "insert"), (payload = v), q),
    update: (v: Row) => ((op = "update"), (payload = v), q),
    delete: () => ((op = "delete"), q),
    maybeSingle: async () => {
      const r = await run();
      return { data: r.data?.[0] ?? null, error: r.error };
    },
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => run().then(ok, bad),
  };
  return q;
}

const claims = () => db["tablet_table_claims"] ?? [];
const claimOf = (n = 500) => claims().find((r) => r["table_number"] === n);
const hold = (screenId = A, extra: Row = {}) =>
  (db["tablet_table_claims"] = [
    {
      environment: "production",
      table_number: 500,
      screen_id: screenId,
      active: true,
      original_state: ORIGINAL,
      last_seen_at: new Date().toISOString(),
      ...extra,
    },
  ]);
const logged = () => (db["tuya_event_log"] ?? []).map((r) => r["result"]);

beforeEach(() => {
  vi.clearAllMocks();
  steps = [];
  beforeWrite = null;
  screen = { ok: true, screen: { tables: null, environment: "production" } };
  db = {
    dining_tables: [
      {
        table_number: 500,
        light_group_id: "group-500",
        safety_color: "#ff0000",
        call_button: 1,
        attend_button: 2,
        call_click_type: "single_click",
        attend_click_type: "single_click",
      },
      { table_number: 100, light_group_id: null, safety_color: "#ff0000" },
    ],
    tablet_table_claims: [],
    tuya_event_log: [],
  };
  ingest = { result: "call_created", duplicate: false };
  m.rpc.mockImplementation(async (fn: string) =>
    fn === "screen_state" ? { data: screen, error: null } : { data: ingest, error: null },
  );
  m.from.mockImplementation(table);
  m.scene.mockResolvedValue(undefined);
  m.colour.mockResolvedValue(undefined);
  m.white.mockResolvedValue(undefined);
  m.read.mockImplementation(async () => (steps.push("read"), ORIGINAL));
  m.hsv.mockImplementation(async () => {
    // What is in the database at the moment the safety colour goes out.
    steps.push(
      `send:saved=${Boolean(claimOf()?.["original_state"])},active=${claimOf()?.["active"]}`,
    );
  });
  m.restore.mockResolvedValue(undefined);
  m.sync.mockResolvedValue({ status: "applied" });
});

describe("selecting a table", () => {
  it("saves the real light state, sends the safety colour and holds the table only after the lights answer", async () => {
    expect(await tabletClaim(auth)).toEqual({
      status: "connected",
      lights: "sent",
      originalSaved: true,
      safetyColor: "#ff0000",
    });
    expect(steps).toEqual(["read", "send:saved=true,active=false"]);
    expect(m.hsv).toHaveBeenCalledWith("group-500", { h: 0, s: 1000, v: 1000 });
    expect(claimOf()).toMatchObject({ screen_id: A, active: true, original_state: ORIGINAL });
    expect(logged()).toContain("tablet_safety_sent");
  });
  it("uses the safety colour configured for that table", async () => {
    db["dining_tables"]![0]!["safety_color"] = "#0000ff";
    await tabletClaim(auth);
    expect(m.hsv).toHaveBeenCalledWith("group-500", { h: 240, s: 1000, v: 1000 });
  });
  it("does not take the table when the lights do not answer", async () => {
    m.hsv.mockRejectedValue(new Error("tuya_group_command_failed: 1/1 bulbs [x=quota]"));
    expect(await tabletClaim(auth)).toEqual({ status: "failed", quota: true });
    expect(claims()).toEqual([]);
  });
  it("connects and saves the original state when one of two bulbs confirms the safety colour", async () => {
    m.hsv.mockRejectedValue(Object.assign(new Error("tuya_group_command_failed: 1/2 bulbs [x=quota]"), { accepted: 1, total: 2 }));
    expect(await tabletClaim(auth)).toMatchObject({ status: "connected", lights: "partial", originalSaved: true });
    expect(claimOf()).toMatchObject({ screen_id: A, active: true, original_state: ORIGINAL });
    expect(logged()).toContain("tablet_safety_partial");
  });
  it("does not connect if zero bulbs confirm, or if the acceptance count is invalid", async () => {
    for (const accepted of [0, -1, 0.5, 3]) {
      m.hsv.mockRejectedValue(Object.assign(new Error("tuya_group_command_failed: 2/2 bulbs [x=quota]"), { accepted, total: 2 }));
      expect(await tabletClaim(auth)).toEqual({ status: "failed", quota: true });
      expect(claims()).toEqual([]);
    }
  });
  it("still connects when the real state cannot be read, and says it was not saved", async () => {
    m.read.mockRejectedValue(new Error("tuya_status_failed"));
    const r = await tabletClaim(auth);
    expect(r).toMatchObject({ status: "connected", originalSaved: false });
    expect(claimOf()?.["original_state"]).toBeNull();
  });
  it("a table without direct light control is taken with the limitation reported", async () => {
    const r = await tabletClaim({ ...auth, table: 100 });
    expect(r).toMatchObject({
      status: "connected",
      lights: "not_configured",
      originalSaved: false,
    });
    expect(m.read).not.toHaveBeenCalled();
    expect(m.hsv).not.toHaveBeenCalled();
  });
  it("demo never reads or sends real lights", async () => {
    screen.screen!.environment = "demo";
    expect(await tabletClaim(auth)).toMatchObject({ status: "connected", lights: "demo" });
    expect(m.read).not.toHaveBeenCalled();
    expect(m.hsv).not.toHaveBeenCalled();
  });
  it("selecting the same table again keeps the first saved state", async () => {
    await tabletClaim(auth);
    await tabletClaim(auth);
    expect(m.read).toHaveBeenCalledTimes(1);
    expect(claims()).toHaveLength(1);
  });
});

describe("table conflicts between tablets", () => {
  it("warns and takes no control when another tablet holds the table", async () => {
    hold(B);
    expect(await tabletClaim(auth)).toEqual({ status: "conflict" });
    expect(m.read).not.toHaveBeenCalled();
    expect(m.hsv).not.toHaveBeenCalled();
    expect(claimOf()?.["screen_id"]).toBe(B);
  });
  it("two tablets selecting at once: only one wins", async () => {
    // Tablet B reserves the table after A saw it free and before A writes.
    beforeWrite = () => void hold(B, { active: false, original_state: null });
    expect(await tabletClaim(auth)).toEqual({ status: "conflict" });
    expect(m.hsv).not.toHaveBeenCalled();
    expect(claims()).toHaveLength(1);
    expect(claimOf()?.["screen_id"]).toBe(B);
  });
  it("an abandoned table that comes back to life in between is not taken", async () => {
    hold(B, { last_seen_at: new Date(Date.now() - CLAIM_STALE_MS - 1000).toISOString() });
    beforeWrite = () => void (claimOf()!["last_seen_at"] = new Date().toISOString());
    expect(await tabletClaim(auth)).toEqual({ status: "conflict" });
    expect(m.hsv).not.toHaveBeenCalled();
    expect(claimOf()?.["screen_id"]).toBe(B);
  });
  it("a tablet must deselect its table before taking another", async () => {
    hold(A);
    db["dining_tables"]!.push({ table_number: 600, light_group_id: "group-600" });
    expect(await tabletClaim({ ...auth, table: 600 })).toEqual({ status: "has_other", table: 500 });
  });
  it("an abandoned table can be taken and keeps the state saved by the first tablet", async () => {
    hold(B, { last_seen_at: new Date(Date.now() - CLAIM_STALE_MS - 1000).toISOString() });
    expect(await tabletClaim(auth)).toMatchObject({ status: "connected", originalSaved: true });
    expect(m.read).not.toHaveBeenCalled();
    expect(claimOf()).toMatchObject({ screen_id: A, active: true, original_state: ORIGINAL });
  });
  it("lights, calls and safety colour are refused to a tablet that does not hold the table", async () => {
    hold(B);
    expect((await tabletLights({ ...auth, effect: "scene" })).status).toBe("not_owner");
    expect((await tabletPress({ ...auth, kind: "call", key: "k" })).result).toBe("not_owner");
    expect(await tabletSafetyColor({ ...auth, color: "#00ff00" })).toEqual({ status: "not_owner" });
    expect((await tabletSetup(auth)).held).toBe(false);
    expect(m.scene).not.toHaveBeenCalled();
    expect(m.rpc.mock.calls.map((c) => c[0])).not.toContain("ingest_button_event");
    expect(db["dining_tables"]![0]!["safety_color"]).toBe("#ff0000");
  });
});

describe("deselecting a table", () => {
  it("restores the saved original state and only then frees the table", async () => {
    hold(A);
    m.restore.mockImplementation(async () => {
      expect(claims()).toHaveLength(1);
    });
    expect(await tabletRelease(auth)).toEqual({ status: "released", restored: "original" });
    expect(m.restore).toHaveBeenCalledWith(ORIGINAL);
    expect(claims()).toEqual([]);
  });
  it("RESTORE puts the original state back and keeps the table and its saved state", async () => {
    hold(A);
    expect(await tabletRelease(auth, true)).toEqual({ status: "restored", restored: "original" });
    expect(m.restore).toHaveBeenCalledWith(ORIGINAL);
    expect(claimOf()).toMatchObject({ screen_id: A, active: true, original_state: ORIGINAL });
  });
  it("RESTORE is refused to a tablet that does not hold the table", async () => {
    hold(B);
    expect(await tabletRelease(auth, true)).toEqual({ status: "not_owner" });
    db["tablet_table_claims"] = [];
    expect(await tabletRelease(auth, true)).toEqual({ status: "not_owner" });
    expect(m.restore).not.toHaveBeenCalled();
  });
  it("frees the table even when no bulb answers, and says the lights were not restored", async () => {
    hold(A);
    m.restore.mockRejectedValue(new Error("2001 device is offline"));
    expect(await tabletRelease(auth)).toEqual({ status: "released", restored: "failed" });
    expect(claims()).toEqual([]);
  });
  it("RESTORE keeps the table and reports the failure when no bulb answers", async () => {
    hold(A);
    m.restore.mockRejectedValue(new Error("2001 device is offline"));
    expect(await tabletRelease(auth, true)).toEqual({ status: "restore_failed", quota: false });
    expect(claimOf()).toMatchObject({ screen_id: A, active: true, original_state: ORIGINAL });
  });
  it("a bulb Tuya refuses never traps the tablet: partial restore is reported, never as original", async () => {
    hold(A);
    m.restore.mockRejectedValue(Object.assign(new Error("tuya_group_command_failed: 1/2 bulbs [x=quota]"), { accepted: 1, total: 2 }));
    expect(await tabletRelease(auth, true)).toEqual({ status: "restored", restored: "partial" });
    expect(claimOf()).toMatchObject({ screen_id: A, active: true, original_state: ORIGINAL });
    expect(await tabletRelease(auth)).toEqual({ status: "released", restored: "partial" });
    expect(claims()).toEqual([]);
  });
  it("another tablet can neither restore nor free the table", async () => {
    hold(B);
    expect(await tabletRelease(auth)).toEqual({ status: "not_owner" });
    expect(m.restore).not.toHaveBeenCalled();
    expect(m.white).not.toHaveBeenCalled();
    expect(claimOf()?.["screen_id"]).toBe(B);
  });
  it("falls back to normal white when no real state was saved", async () => {
    hold(A, { original_state: null });
    expect(await tabletRelease(auth)).toEqual({ status: "released", restored: "white" });
    expect(m.white).toHaveBeenCalledWith("group-500");
  });
});

describe("safety colour and RESET", () => {
  it("saves the colour per table and RESET sends that colour", async () => {
    hold(A);
    expect(await tabletSafetyColor({ ...auth, color: "#00ff00" })).toEqual({ status: "saved" });
    expect(db["dining_tables"]![0]!["safety_color"]).toBe("#00ff00");
    expect(db["dining_tables"]![1]!["safety_color"]).toBe("#ff0000");
    expect((await tabletSetup(auth)).safetyColor).toBe("#00ff00");
    expect(await tabletLights({ ...auth, effect: "safety" })).toEqual({
      status: "sent",
      quota: false,
    });
    expect(m.hsv).toHaveBeenLastCalledWith("group-500", { h: 120, s: 1000, v: 1000 });
    expect(logged()).toContain("tablet_safety_sent");
  });
  it("RESET is red by default", async () => {
    hold(A);
    await tabletLights({ ...auth, effect: "safety" });
    expect(m.hsv).toHaveBeenLastCalledWith("group-500", { h: 0, s: 1000, v: 1000 });
  });
});

describe("tablet lights", () => {
  beforeEach(() => void hold(A));
  it("SHOW puts the table's light group in scene mode and logs it", async () => {
    expect(await tabletLights({ ...auth, effect: "scene" })).toEqual({
      status: "sent",
      quota: false,
    });
    expect(m.scene).toHaveBeenCalledWith("group-500");
    expect(db["tuya_event_log"]).toContainEqual(
      expect.objectContaining({ source: "tablet", table_number: 500, result: "tablet_scene_sent" }),
    );
  });
  it("FUEGO sends the fire colour", async () => {
    await tabletLights({ ...auth, effect: "fire" });
    expect(m.colour.mock.calls).toEqual([["group-500", 20]]);
  });
  it("reports a failed command instead of pretending it worked", async () => {
    m.scene.mockRejectedValue(new Error("tuya_group_command_failed: 1/2 bulbs [x=quota]"));
    expect(await tabletLights({ ...auth, effect: "scene" })).toEqual({
      status: "failed",
      quota: true,
    });
  });
  it.each(["scene", "fire", "safety"] as const)("reports partial %s when one bulb confirms without retrying", async (effect) => {
    const error = Object.assign(new Error("tuya_group_command_failed: 1/2 bulbs [x=quota]"), { accepted: 1, total: 2 });
    const send = effect === "scene" ? m.scene : effect === "fire" ? m.colour : m.hsv;
    send.mockRejectedValue(error);
    expect(await tabletLights({ ...auth, effect })).toEqual({ status: "partial", quota: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(logged()).toContain(`tablet_${effect}_partial`);
  });
  it("demo screens never dispatch real lights", async () => {
    screen.screen!.environment = "demo";
    hold(A, { environment: "demo" });
    expect((await tabletLights({ ...auth, effect: "safety" })).status).toBe("demo");
    expect(m.hsv).not.toHaveBeenCalled();
  });
  it("rejects an unpaired token, a table outside the screen's scope and a table outside 100-900", async () => {
    screen = { ok: false };
    await expect(tabletLights({ ...auth, effect: "scene" })).rejects.toThrow("Unauthorized");
    await expect(tabletClaim(auth)).rejects.toThrow("Unauthorized");
    await expect(tabletRelease(auth)).rejects.toThrow("Unauthorized");
    screen = { ok: true, screen: { tables: [100], environment: "production" } };
    await expect(tabletLights({ ...auth, effect: "scene" })).rejects.toThrow("Unauthorized");
    await expect(tabletLights({ ...auth, table: 1000, effect: "scene" })).rejects.toThrow(
      "Unauthorized",
    );
    expect(m.scene).not.toHaveBeenCalled();
  });
});

describe("tablet waiter call", () => {
  beforeEach(() => void hold(A));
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
    expect(m.hsv).not.toHaveBeenCalled();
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
  it("a repeated delivery of the same press does not touch SERVER again", async () => {
    ingest = { result: "call_created", duplicate: true };
    await tabletPress({ ...auth, kind: "call", key: "k" });
    expect(m.sync).not.toHaveBeenCalled();
  });
  it("falls back to buttons 3/4 and skips SERVER when nothing changed or in demo", async () => {
    db["dining_tables"] = [];
    ingest = { result: "ignored_no_pending", duplicate: false };
    await tabletPress({ ...auth, kind: "attend", key: "k" });
    expect(m.rpc).toHaveBeenCalledWith(
      "ingest_button_event",
      expect.objectContaining({ p_button: 4 }),
    );
    screen.screen!.environment = "demo";
    hold(A, { environment: "demo" });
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

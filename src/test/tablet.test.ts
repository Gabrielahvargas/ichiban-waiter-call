import { describe, expect, it, vi } from "vitest";
import { ACTIONS, grillLights, playsAudio, runAction, type ActionDeps } from "@/modules/tablet/actions";
import {
  TABLET_KEY,
  defaultConfig,
  loadConfig,
  parseConfig,
  reduce,
  saveConfig,
  type TabletConfig,
} from "@/modules/tablet/state";

const deps = () => {
  const d = {
    lights: vi.fn<ActionDeps["lights"]>().mockResolvedValue("sent"),
    audio: vi.fn<ActionDeps["audio"]>().mockResolvedValue("started"),
  };
  return d;
};
const kv = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    m,
  };
};

describe("tablet actions by origin", () => {
  it.each([
    ["show", "scene"],
    ["fuego", "fire"],
  ] as const)("tablet %s sends the table lights and plays its song once", async (id, effect) => {
    const d = deps();
    expect(await runAction("tablet", id, d)).toEqual({ lights: "sent", audio: "started" });
    expect(d.lights.mock.calls).toEqual([[effect]]);
    expect(d.audio.mock.calls).toEqual([[id]]);
  });
  it.each([
    ["physical", "show"],
    ["physical", "fuego"],
    ["tuya", "show"],
    ["tuya", "fuego"],
  ] as const)("%s %s sends lights and never plays audio", async (origin, id) => {
    const d = deps();
    expect(await runAction(origin, id, d)).toEqual({ lights: "sent", audio: "skipped" });
    expect(d.lights).toHaveBeenCalledTimes(1);
    expect(d.audio).not.toHaveBeenCalled();
    expect(playsAudio(origin, id)).toBe(false);
  });
  it("END TABLE sends the table's safety colour and starts no audio", async () => {
    const d = deps();
    expect(await runAction("tablet", "reset", d)).toEqual({ lights: "sent", audio: "skipped" });
    expect(d.lights.mock.calls).toEqual([["safety"]]);
    expect(d.audio).not.toHaveBeenCalled();
  });
  it("a light failure does not stop the music", async () => {
    const d = deps();
    d.lights.mockRejectedValue(new Error("offline"));
    expect(await runAction("tablet", "show", d)).toEqual({ lights: "failed", audio: "started" });
  });
  it.each(["show", "fuego"] as const)("partial %s lights keep local audio playing exactly once", async (id) => {
    const d = deps();
    d.lights.mockResolvedValue("partial");
    expect(await runAction("tablet", id, d)).toEqual({ lights: "partial", audio: "started" });
    expect(d.lights).toHaveBeenCalledTimes(1);
    expect(d.audio.mock.calls).toEqual([[id]]);
  });
  it("call and free buttons touch neither table lights nor audio", async () => {
    for (const id of ["call", "free1", "free2"] as const) {
      const d = deps();
      await runAction("tablet", id, d);
      expect(d.lights).not.toHaveBeenCalled();
      expect(d.audio).not.toHaveBeenCalled();
    }
  });
  it("SHOW and FUEGO reuse the cook-button rules", () => {
    expect(ACTIONS.show.music).toEqual({ button: 1, gesture: "double_click" });
    expect(ACTIONS.fuego.music).toEqual({ button: 1, gesture: "single_click" });
  });
});

describe("tablet state", () => {
  const run = (s: TabletConfig, ...ev: Parameters<typeof reduce>[1][]) => ev.reduce(reduce, s);
  it("starts on the grill screen with the six default buttons", () => {
    const s = defaultConfig();
    expect(s.phase).toBe("grill");
    expect(s.order).toEqual(["show", "free1", "call", "fuego", "free2", "reset"]);
    expect(s.colors).toEqual({
      show: "red",
      free1: "blue",
      call: "green",
      fuego: "purple",
      free2: "orange",
      reset: "teal",
    });
  });
  it("grill -> panel -> waiter call -> confirmed -> panel", () => {
    let s = run(defaultConfig(), { type: "grillOn" });
    expect(s.phase).toBe("panel");
    s = reduce(s, { type: "call" });
    expect(s.phase).toBe("calling");
    s = reduce(s, { type: "attended" });
    expect(s.phase).toBe("panel");
  });
  it("END TABLE returns to the grill screen and keeps table, colours and order", () => {
    const s = run(
      defaultConfig(),
      { type: "selectTable", table: 500 },
      { type: "grillOn" },
      { type: "setColor", id: "show", color: "pink" },
      { type: "move", id: "show", onto: "reset" },
      { type: "reset" },
    );
    expect(s.phase).toBe("grill");
    expect(s.table).toBe(500);
    expect(s.colors.show).toBe("pink");
    expect(s.order).toEqual(["reset", "free1", "call", "fuego", "free2", "show"]);
  });
  it("deselecting leaves the tablet without a table and keeps the button settings", () => {
    const s = run(
      defaultConfig(),
      { type: "selectTable", table: 500 },
      { type: "grillOn" },
      { type: "setColor", id: "show", color: "pink" },
      { type: "setLabel", id: "free1", label: "  POSTRE" },
      { type: "clearTable" },
    );
    expect(s.table).toBeNull();
    expect(s.phase).toBe("grill");
    expect(s.colors.show).toBe("pink");
    expect(s.labels.free1).toBe("POSTRE");
  });
  it("labels are trimmed, capped at 24 characters and can go back to the built-in name", () => {
    let s = reduce(defaultConfig(), { type: "setLabel", id: "show", label: "x".repeat(40) });
    expect(s.labels.show).toHaveLength(24);
    s = reduce(s, { type: "setLabel", id: "show", label: "" });
    expect(s.labels.show).toBe("");
  });
  it("only tables 100-900 can be assigned", () => {
    expect(reduce(defaultConfig(), { type: "selectTable", table: 1000 }).table).toBeNull();
    expect(reduce(defaultConfig(), { type: "selectTable", table: 150 }).table).toBeNull();
    expect(reduce(defaultConfig(), { type: "selectTable", table: 900 }).table).toBe(900);
  });
  it("table, colours, labels and order survive a reload", () => {
    const store = kv();
    const s = run(
      defaultConfig(),
      { type: "selectTable", table: 300 },
      { type: "grillOn" },
      { type: "setColor", id: "call", color: "gray" },
      { type: "setLabel", id: "free2", label: "BEBIDAS" },
      { type: "move", id: "fuego", onto: "show" },
    );
    saveConfig(store, s);
    const back = loadConfig(store);
    expect(back).toEqual(s);
    expect(back.table).toBe(300);
    expect(back.colors.call).toBe("gray");
    expect(back.labels.free2).toBe("BEBIDAS");
    expect(back.order).toEqual(["fuego", "free1", "call", "show", "free2", "reset"]);
  });
  it("ignores damaged stored data", () => {
    const store = kv();
    store.m.set(TABLET_KEY, "{not json");
    expect(loadConfig(store)).toEqual(defaultConfig());
    expect(
      parseConfig({ table: 5, phase: "x", order: ["show"], colors: { show: "nope" } }),
    ).toEqual(defaultConfig());
  });
});

import { hexToHsv, restoreCommands } from "@/modules/tablet/light-state";

describe("table light state", () => {
  it("converts the safety colour to the bulb's colour format", () => {
    expect(hexToHsv("#ff0000")).toEqual({ h: 0, s: 1000, v: 1000 });
    expect(hexToHsv("#00ff00")).toEqual({ h: 120, s: 1000, v: 1000 });
    expect(hexToHsv("#0000ff")).toEqual({ h: 240, s: 1000, v: 1000 });
    expect(hexToHsv("#ff00aa")).toEqual({ h: 320, s: 1000, v: 1000 });
    expect(hexToHsv("#808080")).toEqual({ h: 0, s: 0, v: 502 });
  });
  it("restores a white bulb with its brightness and temperature, not a colour", () => {
    expect(
      restoreCommands([
        { code: "switch_led", value: true },
        { code: "work_mode", value: "white" },
        { code: "bright_value_v2", value: 600 },
        { code: "temp_value_v2", value: 300 },
        { code: "colour_data_v2", value: '{"h":0,"s":1000,"v":1000}' },
      ]),
    ).toEqual([
      { code: "switch_led", value: true },
      { code: "work_mode", value: "white" },
      { code: "bright_value_v2", value: 600 },
      { code: "temp_value_v2", value: 300 },
    ]);
  });
  it("restores a coloured bulb and a scene from their reported text", () => {
    expect(
      restoreCommands([
        { code: "switch_led", value: true },
        { code: "work_mode", value: "colour" },
        { code: "bright_value_v2", value: 600 },
        { code: "colour_data_v2", value: '{"h":200,"s":500,"v":800}' },
      ]),
    ).toEqual([
      { code: "switch_led", value: true },
      { code: "work_mode", value: "colour" },
      { code: "colour_data_v2", value: { h: 200, s: 500, v: 800 } },
    ]);
    expect(
      restoreCommands([
        { code: "work_mode", value: "scene" },
        { code: "scene_data_v2", value: '{"scene_num":3}' },
      ]),
    ).toEqual([
      { code: "work_mode", value: "scene" },
      { code: "scene_data_v2", value: { scene_num: 3 } },
    ]);
  });
  it("a bulb that was off is only turned off", () => {
    expect(
      restoreCommands([
        { code: "switch_led", value: false },
        { code: "work_mode", value: "colour" },
      ]),
    ).toEqual([{ code: "switch_led", value: false }]);
  });
});

describe("TURN GRILL ON puts the table lights back to their normal light", () => {
  it("asks once for the saved original light and reports it sent", async () => {
    const restore = vi.fn().mockResolvedValue({ status: "restored", restored: "original" });
    expect(await grillLights(restore)).toBe("sent");
    expect(restore).toHaveBeenCalledTimes(1);
  });
  it.each([
    [{ status: "restored", restored: "partial" }, "partial"],
    [{ status: "restored", restored: "white" }, "sent"],
    [{ status: "restored", restored: "not_configured" }, "not_configured"],
    [{ status: "restore_failed" }, "failed"],
    [{ status: "not_owner" }, "not_owner"],
  ] as const)("%o -> %s", async (reply, expected) => {
    expect(await grillLights(async () => reply)).toBe(expected);
  });
  it("a call that throws is a light failure, never a crash", async () => {
    expect(await grillLights(() => Promise.reject(new Error("offline")))).toBe("failed");
  });
});

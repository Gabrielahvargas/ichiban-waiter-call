import { describe, expect, it, vi } from "vitest";
import { ACTIONS, playsAudio, runAction, type ActionDeps } from "@/modules/tablet/actions";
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
  it("reset turns the table red and starts no audio", async () => {
    const d = deps();
    expect(await runAction("tablet", "reset", d)).toEqual({ lights: "sent", audio: "skipped" });
    expect(d.lights.mock.calls).toEqual([["red"]]);
    expect(d.audio).not.toHaveBeenCalled();
  });
  it("a light failure does not stop the music", async () => {
    const d = deps();
    d.lights.mockRejectedValue(new Error("offline"));
    expect(await runAction("tablet", "show", d)).toEqual({ lights: "failed", audio: "started" });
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
  it("reset returns to the grill screen and keeps table, colours and order", () => {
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
  it("only tables 100-900 can be assigned", () => {
    expect(reduce(defaultConfig(), { type: "selectTable", table: 1000 }).table).toBeNull();
    expect(reduce(defaultConfig(), { type: "selectTable", table: 150 }).table).toBeNull();
    expect(reduce(defaultConfig(), { type: "selectTable", table: 900 }).table).toBe(900);
  });
  it("table, colours and order survive a reload", () => {
    const store = kv();
    const s = run(
      defaultConfig(),
      { type: "selectTable", table: 300 },
      { type: "grillOn" },
      { type: "setColor", id: "call", color: "gray" },
      { type: "move", id: "fuego", onto: "show" },
    );
    saveConfig(store, s);
    expect(loadConfig(store)).toEqual(s);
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

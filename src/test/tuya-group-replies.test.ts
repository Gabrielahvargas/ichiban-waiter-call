import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// No Cloud data or real Tuya requests: verify counts from actual adapter replies.
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("TUYA_CLIENT_ID", "test-client");
  vi.stubEnv("TUYA_CLIENT_SECRET", "test-secret");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function replies(successes: boolean[]) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    calls.push(path);
    const index = Number(path.match(/bulb-(\d+)/)?.[1] ?? -1);
    const body = path.includes("/token")
      ? { success: true, result: { access_token: "fake-token", expire_time: 3600 } }
      : path.includes("/group/")
        ? { success: true, result: { data_list: successes.map((_, i) => ({ dev_id: `bulb-${i}` })) } }
        : { success: successes[index] ?? false, code: 60001001, msg: "quota" };
    return new Response(JSON.stringify(body), { status: 200 });
  }));
  return calls;
}

describe("Tuya group replies", () => {
  it("sends once to every group member and exposes a verified partial acceptance count", async () => {
    const calls = replies([true, false]);
    const { setGroupHsv } = await import("@/lib/tuya.server");
    await expect(setGroupHsv("group", { h: 0, s: 1000, v: 1000 })).rejects.toMatchObject({ accepted: 1, total: 2 });
    expect(calls.filter(p => p.endsWith("/commands"))).toEqual(["/v1.0/devices/bulb-0/commands", "/v1.0/devices/bulb-1/commands"]);
  });
  it("exposes zero accepted when every member rejects", async () => {
    replies([false, false]);
    const { setGroupScene } = await import("@/lib/tuya.server");
    await expect(setGroupScene("group")).rejects.toMatchObject({ accepted: 0, total: 2 });
  });
  it("full success preserves the existing strict group interface", async () => {
    replies([true, true]);
    const { setGroupScene } = await import("@/lib/tuya.server");
    await expect(setGroupScene("group")).resolves.toBeUndefined();
  });
  it("restoration stays strict even if one bulb accepts", async () => {
    replies([true, false]);
    const { restoreGroupState } = await import("@/lib/tuya.server");
    await expect(restoreGroupState({ devices: [0, 1].map(i => ({ id: `bulb-${i}`, status: [{ code: "switch_led", value: false }] })) })).rejects.toMatchObject({ accepted: 1, total: 2 });
  });
});
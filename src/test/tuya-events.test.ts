import { createHmac } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { fn: string; args: unknown }[] = [];
let musicFails = false;
let musicError: { code?: string; message: string } | null = null;
// Minimal emulation of the DB: events deduped by event_id, orders unique per event,
// expiry measured from the original persisted event time.
const events = new Map<string, number>();
const orders = new Set<string>();
let nowMs = 0;
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args });
      if (fn === "ingest_button_event") {
        const k = (args as { p_idempotency_key: string }).p_idempotency_key;
        const duplicate = events.has(k);
        if (!duplicate) events.set(k, nowMs);
        const b = (args as { p_button: number }).p_button;
        return {
          data: {
            result:
              b === 3 ? "call_created" : b === 4 ? "call_attended" : "ignored_unmapped_button",
            duplicate,
          },
          error: null,
        };
      }
      if (musicFails) throw new Error("connection reset");
      if (musicError) return { data: null, error: musicError };
      const k = (args as { p_idempotency_key: string }).p_idempotency_key;
      if (nowMs >= (events.get(k) ?? 0) + 10_000)
        return { data: { result: "expired" }, error: null };
      if (orders.has(k)) return { data: { result: "duplicate" }, error: null };
      orders.add(k);
      return { data: { result: "order_created" }, error: null };
    },
  },
}));
const lightSyncs: string[] = [];
vi.mock("@/lib/shared-light.server", () => ({
  syncSharedLight: async (r: string) => {
    lightSyncs.push(r);
    return { status: "sent", r };
  },
}));

const { Route } = await import("@/routes/api/public/tuya-events");
const POST = (
  Route.options as unknown as {
    server: { handlers: { POST: (c: { request: Request }) => Promise<Response> } };
  }
).server.handlers.POST;

function req(body: object, secret = "s3cret") {
  const raw = JSON.stringify(body);
  const sig = createHmac("sha256", secret).update(raw).digest("hex");
  return new Request("http://x/api/public/tuya-events", {
    method: "POST",
    body: raw,
    headers: { "x-signature": sig },
  });
}
const ev = (button: number, click_type: string, event_id = `evt-${Math.random()}`) => ({
  button,
  click_type,
  event_id,
  device_id: "dev300xyz",
});

beforeEach(() => {
  process.env["TUYA_WEBHOOK_SECRET"] = "s3cret";
  calls.length = 0;
  lightSyncs.length = 0;
  musicFails = false;
  musicError = null;
  events.clear();
  orders.clear();
  nowMs = 0;
});

describe("tuya-events music hook", () => {
  it("button 1 double click asks for a music order after ingest", async () => {
    const r = await (await POST({ request: req(ev(1, "double_click", "evt-000001")) })).json();
    expect(calls.map((c) => c.fn)).toEqual(["ingest_button_event", "music_enqueue_from_event"]);
    expect(calls[1]?.args).toEqual({ p_idempotency_key: "evt-000001" });
    expect(r.music).toEqual({ result: "order_created" });
  });

  it.each([
    [1, "single_click"],
    [2, "single_click"],
    [2, "double_click"],
    [3, "single_click"],
    [4, "double_click"],
  ])("button %i %s asks for music (rules decide in SQL)", async (b, c) => {
    await POST({ request: req(ev(b, c)) });
    expect(calls.map((x) => x.fn)).toEqual(["ingest_button_event", "music_enqueue_from_event"]);
  });

  it("long press never asks for music", async () => {
    await POST({ request: req(ev(1, "long_click")) });
    expect(calls.map((x) => x.fn)).toEqual(["ingest_button_event"]);
  });

  it("invalid signature: nothing is ingested nor queued", async () => {
    const res = await POST({ request: req(ev(1, "double_click"), "wrong") });
    expect(res.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("red button still creates the call and syncs SERVER lights", async () => {
    const r = await (await POST({ request: req(ev(3, "single_click")) })).json();
    expect(r.result).toBe("call_created");
    expect(r.light).toEqual({ status: "sent", r: "call_created" });
  });

  it("green button still attends and syncs SERVER lights", async () => {
    const r = await (await POST({ request: req(ev(4, "double_click")) })).json();
    expect(r.result).toBe("call_attended");
    expect(r.light.status).toBe("sent");
  });

  it("first enqueue fails -> 503 for redelivery; retry creates exactly one order", async () => {
    musicFails = true;
    const first = await POST({ request: req(ev(1, "double_click", "evt-retry-1")) });
    expect(first.status).toBe(503);
    expect(orders.size).toBe(0);
    musicFails = false;
    nowMs = 2_000;
    const second = await POST({ request: req(ev(1, "double_click", "evt-retry-1")) });
    expect(second.status).toBe(200);
    expect((await second.json()).music).toEqual({ result: "order_created" });
    const third = await POST({ request: req(ev(1, "double_click", "evt-retry-1")) });
    expect((await third.json()).music).toEqual({ result: "duplicate" });
    expect(orders.size).toBe(1);
    expect(events.size).toBe(1);
  });

  it("retry after the 10 s window from the original event creates no order", async () => {
    musicError = { code: "08006", message: "connection failure" };
    expect((await POST({ request: req(ev(1, "double_click", "evt-late-1")) })).status).toBe(503);
    musicError = null;
    nowMs = 11_000;
    const r = await POST({ request: req(ev(1, "double_click", "evt-late-1")) });
    expect(r.status).toBe(200);
    expect((await r.json()).music).toEqual({ result: "expired" });
    expect(orders.size).toBe(0);
  });

  it("feature schema missing is treated as inactive (200, no retry loop)", async () => {
    musicError = { code: "PGRST202", message: "Could not find the function" };
    const r = await POST({ request: req(ev(1, "double_click")) });
    expect(r.status).toBe(200);
    expect((await r.json()).music).toEqual({ status: "inactive" });
  });

  it.each([
    [3, "single_click", "call_created"],
    [4, "double_click", "call_attended"],
  ])(
    "button %i %s with a music rule: enqueue fails -> call/light run once, retry only finishes music",
    async (b, c, result) => {
      musicFails = true;
      const first = await POST({ request: req(ev(b, c, `evt-rg-${b}`)) });
      expect(first.status).toBe(503);
      expect((await first.json()).result).toBe(result);
      expect(lightSyncs).toEqual([result]);
      expect(orders.size).toBe(0);
      musicFails = false;
      nowMs = 1_500;
      const retry = await POST({ request: req(ev(b, c, `evt-rg-${b}`)) });
      expect(retry.status).toBe(200);
      const body = await retry.json();
      expect(body.music).toEqual({ result: "order_created" });
      expect(body.light).toEqual({ status: "skipped", detail: "no_state_change" });
      expect(lightSyncs).toEqual([result]);
      expect(orders.size).toBe(1);
      expect(events.size).toBe(1);
    },
  );

  it("redelivered red press without music failure never re-syncs lights", async () => {
    await POST({ request: req(ev(3, "single_click", "evt-dup-3")) });
    await POST({ request: req(ev(3, "single_click", "evt-dup-3")) });
    expect(lightSyncs).toEqual(["call_created"]);
  });
});

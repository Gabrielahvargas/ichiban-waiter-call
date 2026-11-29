import { createHmac } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { fn: string; args: unknown }[] = [];
let musicFails = false;
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args });
      if (fn === "ingest_button_event") {
        const b = (args as { p_button: number }).p_button;
        return {
          data: {
            result:
              b === 3 ? "call_created" : b === 4 ? "call_attended" : "ignored_unmapped_button",
          },
          error: null,
        };
      }
      if (musicFails) throw new Error("music table missing");
      return { data: { result: "order_created" }, error: null };
    },
  },
}));
vi.mock("@/lib/shared-light.server", () => ({
  syncSharedLight: async (r: string) => ({ status: "sent", r }),
}));

const { Route } = await import("./tuya-events");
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
  musicFails = false;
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
    [2, "double_click"],
    [3, "single_click"],
    [4, "double_click"],
  ])("button %i %s never asks for music", async (b, c) => {
    await POST({ request: req(ev(b, c)) });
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

  it("a music failure never breaks the event response", async () => {
    musicFails = true;
    const res = await POST({ request: req(ev(1, "double_click")) });
    expect(res.status).toBe(200);
    const r = await res.json();
    expect(r.result).toBe("ignored_unmapped_button");
    expect(r.music.status).toBe("error");
  });
});

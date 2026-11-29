import { createFileRoute } from "@tanstack/react-router";
import { createHmac, timingSafeEqual } from "crypto";
import { z } from "zod";

/**
 * Gateway ingestion endpoint for real Zigbee button events (Tuya / Smart Life).
 *
 * It stays intentionally inert until TUYA_WEBHOOK_SECRET is configured on the
 * server: without a verified signing secret we cannot trust any caller, so the
 * endpoint reports "pending" instead of pretending the integration is live.
 * Nothing here invents Tuya endpoints or credentials.
 */

const payloadSchema = z.object({
  /** Optional table number; if omitted, the device_id is used to resolve the table. */
  table_number: z.number().int().positive().optional(),
  /** Raw switch number reported by the device (1 .. 4). The server resolves it
   *  into CALL or ATTEND using this table's configurable mapping. */
  button: z.number().int().min(1).max(4),
  /** Stable idempotency key from the bridge (e.g. pulsar messageId or dataId). */
  event_id: z.string().min(6).max(400),
  /** Tuya device ID of the physical Zigbee button. Required for bridge events. */
  device_id: z.string().min(6).max(200),
  /** Normalized click type; single_click, double_click, long_click. */
  click_type: z.enum(["single_click", "double_click", "long_click"]).default("single_click"),
});

/** PostgREST/Postgres codes meaning the music tables/function do not exist yet. */
function isSchemaMissing(e: { code?: string; message?: string }): boolean {
  return ["PGRST202", "PGRST205", "42883", "42P01"].includes(e.code ?? "");
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export const Route = createFileRoute("/api/public/tuya-events")({
  server: {
    handlers: {
      GET: () => {
        const configured = Boolean(process.env["TUYA_WEBHOOK_SECRET"]);
        return json(
          {
            status: configured ? "armed" : "pending",
            detail: configured
              ? "Signing secret present. Waiting for a verified single-click switch event from the gateway."
              : "TUYA_WEBHOOK_SECRET is not configured, so no gateway event can be trusted yet.",
          },
          200,
        );
      },
      POST: async ({ request }) => {
        const secret = process.env["TUYA_WEBHOOK_SECRET"];
        if (!secret) {
          return json({ status: "pending", error: "integration_not_configured" }, 503);
        }

        const body = await request.text();
        const provided = request.headers.get("x-signature") ?? "";
        const expected = createHmac("sha256", secret).update(body).digest("hex");
        const a = Buffer.from(provided);
        const b = Buffer.from(expected);
        if (a.length !== b.length || !timingSafeEqual(a, b)) {
          return json({ error: "invalid_signature" }, 401);
        }

        let parsed: z.infer<typeof payloadSchema>;
        try {
          parsed = payloadSchema.parse(JSON.parse(body));
        } catch {
          return json({ error: "invalid_payload" }, 400);
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data, error } = await supabaseAdmin.rpc("ingest_button_event", {
          p_table_number: parsed.table_number ?? 0,
          p_button: parsed.button,
          p_environment: "production",
          p_idempotency_key: parsed.event_id,
          p_source: `gateway:${parsed.device_id}`,
          p_click_type: parsed.click_type,
          p_device_id: parsed.device_id,
        } as never);

        if (error) return json({ error: error.message }, 500);

        // Apply the shared waiter-area bulb state from the resulting call state.
        const result = (data as { result?: string } | null)?.result;
        let light: unknown = { status: "skipped", detail: "no_state_change" };
        // A redelivered event (same event_id) returns duplicate:true; its call and light
        // side effects already ran on the first delivery, so they are not repeated.
        const duplicate = (data as { duplicate?: boolean } | null)?.duplicate === true;
        if (!duplicate && (result === "call_created" || result === "call_attended")) {
          try {
            const { syncSharedLight } = await import("@/lib/shared-light.server");
            light = await syncSharedLight(result);
          } catch (e) {
            light = { status: "error", detail: e instanceof Error ? e.message : "unknown_error" };
          }
        }

        // Show music ("Música por función"): any button 1-4, single or double tap, matched
        // in SQL against the table's rules. The event is already persisted (deduped by
        // event_id) and is the outbox; if enqueueing fails for a retryable reason we
        // answer 503 so the bridge redelivers. The retry finds the event as a duplicate,
        // skips call/light work above and only finishes the music enqueue (idempotent).
        // Missing feature schema means the pilot is inactive (200).
        let music: unknown = { status: "skipped" };
        if (parsed.click_type !== "long_click") {
          let failure: string | null = null;
          try {
            const r = await supabaseAdmin.rpc(
              "music_enqueue_from_event" as never,
              {
                p_idempotency_key: parsed.event_id,
              } as never,
            );
            if (!r.error) music = r.data;
            else if (isSchemaMissing(r.error)) music = { status: "inactive" };
            else failure = r.error.message;
          } catch (e) {
            failure = e instanceof Error ? e.message : "unknown_error";
          }
          if (failure !== null) {
            return json(
              { ok: false, error: "music_enqueue_retry", detail: failure, ...(data as object) },
              503,
            );
          }
        }

        return json({ ok: true, ...(data as Record<string, unknown>), light, music }, 200);
      },
    },
  },
});

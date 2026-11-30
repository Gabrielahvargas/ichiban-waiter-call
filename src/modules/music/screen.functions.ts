import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/**
 * Paired screens (not signed in) prove their device token to the database
 * functions; only orders addressed to that screen are returned, and the track
 * link is a short-lived signed URL created here after the claim succeeded.
 */
const auth = z.object({ screenId: z.string().uuid(), token: z.string().min(16).max(200) });

async function rpc(
  fn: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"] ?? process.env["SUPABASE_ANON_KEY"];
  if (!url || !key) return null;
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!res.ok) return null;
  return (await res.json()) as Record<string, unknown>;
}

export const musicHeartbeat = createServerFn({ method: "POST" })
  .inputValidator(
    auth.extend({
      audioState: z.enum(["locked", "ready", "playing", "blocked", "error"]),
      trackName: z.string().max(200).nullable(),
      tableNumber: z.number().int().nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const r = await rpc("music_screen_heartbeat", {
      p_screen_id: data.screenId,
      p_device_token: data.token,
      p_audio_state: data.audioState,
      p_track_name: data.trackName,
      p_table_number: data.tableNumber,
    });
    if (!r?.["ok"]) return { available: r !== null, designated: false };
    return { available: true, designated: Boolean(r["designated"]) };
  });

export const musicClaim = createServerFn({ method: "POST" })
  .inputValidator(auth)
  .handler(async ({ data }) => {
    const receivedAt = Date.now();
    const r = await rpc("music_claim_order", {
      p_screen_id: data.screenId,
      p_device_token: data.token,
    });
    const o = r?.["order"] as
      | {
          id: string;
          table_number: number;
          track_path: string;
          track_name: string | null;
          duration_seconds: number;
          button_event_id: string;
          expires_at: string;
        }
      | null
      | undefined;
    if (!o) return { order: null };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: s } = await supabaseAdmin.storage
      .from("show-music")
      .createSignedUrl(o.track_path, 120);
    return {
      order: {
        id: o.id,
        tableNumber: o.table_number,
        trackName: o.track_name,
        seconds: o.duration_seconds,
        buttonEventId: o.button_event_id,
        expiresAt: o.expires_at,
        serverNow: Date.now(),
        processingMs: Date.now() - receivedAt,
        trackPath: o.track_path,
        url: s?.signedUrl ?? null,
      },
    };
  });

export const musicReport = createServerFn({ method: "POST" })
  .inputValidator(
    auth.extend({
      orderId: z.string().uuid(),
      event: z.enum(["started", "finished", "busy", "blocked", "error", "expired"]),
      detail: z.string().max(300).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const r = await rpc("music_report", {
      p_screen_id: data.screenId,
      p_device_token: data.token,
      p_order_id: data.orderId,
      p_event: data.event,
      p_detail: data.detail,
    });
    return { ok: Boolean(r?.["ok"]) };
  });

/**
 * Tracks of the enabled rules that play on this screen, with short-lived
 * signed links, so the screen can download them once and play locally.
 */
export const musicScreenTracks = createServerFn({ method: "POST" })
  .inputValidator(auth)
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: ok } = await supabaseAdmin.rpc("music_screen_ok" as never, {
      p_screen_id: data.screenId,
      p_device_token: data.token,
    } as never);
    if (!ok) return { tracks: [] as { path: string; name: string; url: string }[] };
    const { data: rules } = await supabaseAdmin
      .from("music_rules" as never)
      .select("track_id, track_path, track_name")
      .eq("target_screen_id", data.screenId)
      .eq("enabled", true);
    type R = { track_id: string | null; track_path: string | null; track_name: string | null };
    const list = (rules ?? []) as R[];
    const ids = [...new Set(list.map((r) => r.track_id).filter((x): x is string => !!x))];
    const byId = new Map<string, { storage_path: string; file_name: string | null }>();
    if (ids.length) {
      const { data: tr } = await supabaseAdmin
        .from("music_tracks" as never)
        .select("id, storage_path, file_name")
        .in("id", ids);
      for (const t of (tr ?? []) as { id: string; storage_path: string; file_name: string | null }[])
        byId.set(t.id, t);
    }
    const seen = new Map<string, string>();
    for (const r of list) {
      const t = r.track_id ? byId.get(r.track_id) : undefined;
      const path = t?.storage_path ?? r.track_path;
      const name = t?.file_name ?? r.track_name ?? "MP3";
      if (path && !seen.has(path)) seen.set(path, name);
    }
    const tracks: { path: string; name: string; url: string }[] = [];
    for (const [path, name] of seen) {
      const { data: s } = await supabaseAdmin.storage.from("show-music").createSignedUrl(path, 300);
      if (s?.signedUrl) tracks.push({ path, name, url: s.signedUrl });
    }
    return { tracks };
  });

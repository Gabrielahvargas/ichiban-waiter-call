/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { checkUploadMeta, looksLikeMp3, musicRuleSchema, newTrackPath } from "./validation";

/**
 * Admin-only management of the "Música por función" pilot. Tables are added by
 * a pending migration; until it is applied these return `available: false`.
 * Generated DB types do not include them yet, hence the loose client typing.
 */
const BUCKET = "show-music";
const ENV = "production";

async function requireAdmin(context: { supabase: any; userId: string }) {
  const { data } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (!data) throw new Error("forbidden");
}

export const getMusicAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const db = context.supabase as any;
    const rule = await db
      .from("music_rules")
      .select(
        "id, enabled, trigger, table_number, track_path, track_name, track_duration_seconds, duration_seconds, target_screen_id",
      )
      .eq("environment", ENV)
      .eq("trigger", "chef_button_double_click")
      .order("updated_at", { ascending: false })
      .limit(1);
    if (rule.error) return { available: false as const, reason: rule.error.message };
    const [tables, screens, status] = await Promise.all([
      db.from("dining_tables").select("table_number").order("table_number"),
      db
        .from("display_screens")
        .select("id, name, last_seen_at, paired_at")
        .eq("environment", ENV)
        .order("name"),
      db.from("music_screen_status").select("screen_id, audio_state, updated_at"),
    ]);
    const st = new Map<string, { audio_state: string; updated_at: string }>(
      ((status.data ?? []) as any[]).map((s) => [s.screen_id, s]),
    );
    return {
      available: true as const,
      rule: (rule.data?.[0] ?? null) as null | {
        id: string;
        enabled: boolean;
        table_number: number;
        track_path: string | null;
        track_name: string | null;
        track_duration_seconds: number | null;
        duration_seconds: number;
        target_screen_id: string | null;
      },
      tables: ((tables.data ?? []) as { table_number: number }[]).map((t) => t.table_number),
      screens: ((screens.data ?? []) as any[])
        .filter((s) => s.paired_at)
        .map((s) => ({
          id: s.id as string,
          name: s.name as string,
          lastSeenAt: (s.last_seen_at as string | null) ?? null,
          audioState: st.get(s.id)?.audio_state ?? null,
          audioUpdatedAt: st.get(s.id)?.updated_at ?? null,
        })),
    };
  });

export const createMusicUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ fileName: z.string().min(1).max(200), size: z.number().int() }))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const meta = checkUploadMeta(data.fileName, data.size);
    if (meta !== "ok") return { ok: false as const, error: meta };
    const path = newTrackPath(data.fileName, Date.now(), crypto.randomUUID().slice(0, 8));
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: signed, error } = await supabaseAdmin.storage
      .from(BUCKET)
      .createSignedUploadUrl(path);
    if (error || !signed) return { ok: false as const, error: "storage_unavailable" };
    return { ok: true as const, path, uploadUrl: signed.signedUrl };
  });

/** Server-side check of the uploaded bytes. Invalid files are deleted; the saved rule is untouched. */
export const finalizeMusicUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ path: z.string().regex(/^rules\/[\w-]+\/[\w-]+\.mp3$/) }))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const store = supabaseAdmin.storage.from(BUCKET);
    const { data: blob, error } = await store.download(data.path);
    if (error || !blob) return { ok: false as const, error: "missing" };
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const meta = checkUploadMeta(data.path, bytes.length);
    if (meta !== "ok" || !looksLikeMp3(bytes)) {
      await store.remove([data.path]);
      return { ok: false as const, error: meta !== "ok" ? meta : "not_mp3" };
    }
    return { ok: true as const };
  });

export const saveMusicRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(musicRuleSchema)
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const db = context.supabase as any;
    const table = await db
      .from("dining_tables")
      .select("table_number")
      .eq("table_number", data.tableNumber)
      .maybeSingle();
    if (!table.data) return { ok: false as const, error: "table_required" };
    if (data.screenId) {
      const sc = await db
        .from("display_screens")
        .select("id, name")
        .eq("id", data.screenId)
        .maybeSingle();
      if (!sc.data) return { ok: false as const, error: "screen_required" };
    }
    const row = {
      environment: ENV,
      trigger: data.trigger,
      enabled: data.enabled,
      table_number: data.tableNumber,
      track_path: data.trackPath,
      track_name: data.trackName,
      track_duration_seconds: data.trackDurationSeconds,
      duration_seconds: data.durationSeconds,
      target_kind: "screen_local",
      target_screen_id: data.screenId,
      updated_by: context.userId,
    };
    // Pilot: one rule per environment+trigger; other tables are switched off first.
    const existing = await db
      .from("music_rules")
      .select("id")
      .eq("environment", ENV)
      .eq("trigger", data.trigger);
    if (existing.error) return { ok: false as const, error: "unavailable" };
    const ids = ((existing.data ?? []) as { id: string }[]).map((r) => r.id);
    const keep = ids[0];
    const others = ids.slice(1);
    if (others.length) await db.from("music_rules").update({ enabled: false }).in("id", others);
    const res = keep
      ? await db.from("music_rules").update(row).eq("id", keep).select("id").single()
      : await db.from("music_rules").insert(row).select("id").single();
    if (res.error) return { ok: false as const, error: "save_failed" };
    // Old track files are kept: past orders keep a snapshot path to them.
    return { ok: true as const, id: res.data.id as string };
  });

export const getMusicPreviewUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ path: z.string().regex(/^rules\/[\w-]+\/[\w-]+\.mp3$/) }))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: s } = await supabaseAdmin.storage.from(BUCKET).createSignedUrl(data.path, 600);
    return { url: s?.signedUrl ?? null };
  });

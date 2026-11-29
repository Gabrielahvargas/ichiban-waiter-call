/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { MusicAdminState } from "./admin-api";
import {
  checkUploadMeta,
  looksLikeMp3,
  musicRuleSchema,
  newTrackPath,
  TRACK_PATH_RE,
} from "./validation";

/**
 * Admin-only management of "Música por función" (song library + rules). Tables
 * come from pending migrations; until applied these return `available: false`.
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
  .handler(async ({ context }): Promise<MusicAdminState> => {
    await requireAdmin(context);
    const db = context.supabase as any;
    const [tracks, rules] = await Promise.all([
      db
        .from("music_tracks")
        .select("id, file_name, duration_seconds")
        .eq("environment", ENV)
        .order("created_at"),
      db
        .from("music_rules")
        .select("id, enabled, table_number, button, gesture, track_id, duration_seconds, target_screen_id")
        .eq("environment", ENV)
        .order("table_number")
        .order("button")
        .order("gesture"),
    ]);
    if (tracks.error || rules.error)
      return { available: false, reason: (tracks.error ?? rules.error).message };
    const [tables, screens, status] = await Promise.all([
      db.from("dining_tables").select("table_number").order("table_number"),
      db
        .from("display_screens")
        .select("id, name, last_seen_at, paired_at")
        .eq("environment", ENV)
        .order("name"),
      db.from("music_screen_status").select("screen_id, audio_state"),
    ]);
    const st = new Map<string, string>(
      ((status.data ?? []) as any[]).map((s) => [s.screen_id, s.audio_state]),
    );
    const ruleRows = (rules.data ?? []) as any[];
    return {
      available: true,
      tracks: ((tracks.data ?? []) as any[]).map((t) => ({
        id: t.id,
        fileName: t.file_name,
        durationSeconds: t.duration_seconds === null ? null : Number(t.duration_seconds),
        inUse: ruleRows.filter((r) => r.track_id === t.id).length,
      })),
      rules: ruleRows.map((r) => ({
        id: r.id,
        enabled: r.enabled,
        tableNumber: r.table_number,
        button: r.button,
        gesture: r.gesture,
        trackId: r.track_id,
        durationSeconds: r.duration_seconds,
        screenId: r.target_screen_id,
      })),
      tables: ((tables.data ?? []) as { table_number: number }[]).map((t) => t.table_number),
      screens: ((screens.data ?? []) as any[])
        .filter((s) => s.paired_at)
        .map((s) => ({
          id: s.id,
          name: s.name,
          lastSeenAt: s.last_seen_at ?? null,
          audioState: st.get(s.id) ?? null,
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

/** Checks the uploaded bytes server-side, then adds the song to the library. Invalid files are deleted. */
export const finalizeMusicUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      path: z.string().regex(TRACK_PATH_RE),
      fileName: z.string().min(1).max(200),
      durationSeconds: z.number().positive().max(36000).nullable(),
    }),
  )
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
    const ins = await (context.supabase as any)
      .from("music_tracks")
      .insert({
        environment: ENV,
        storage_path: data.path,
        file_name: data.fileName,
        duration_seconds: data.durationSeconds ? Math.round(data.durationSeconds * 10) / 10 : null,
        size_bytes: bytes.length,
        created_by: context.userId,
      })
      .select("id")
      .single();
    if (ins.error) {
      await store.remove([data.path]);
      return { ok: false as const, error: "save_failed" };
    }
    return { ok: true as const, id: ins.data.id as string };
  });

/** Adds or edits ONE rule; other rules and songs are never touched. */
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
      const sc = await db.from("display_screens").select("id").eq("id", data.screenId).maybeSingle();
      if (!sc.data) return { ok: false as const, error: "screen_required" };
    }
    if (data.trackId) {
      const tr = await db.from("music_tracks").select("id").eq("id", data.trackId).maybeSingle();
      if (!tr.data) return { ok: false as const, error: "track_required" };
    }
    const row = {
      environment: ENV,
      enabled: data.enabled,
      table_number: data.tableNumber,
      button: data.button,
      gesture: data.gesture,
      track_id: data.trackId,
      duration_seconds: data.durationSeconds,
      target_kind: "screen_local",
      target_screen_id: data.screenId,
      updated_by: context.userId,
    };
    const res = data.id
      ? await db.from("music_rules").update(row).eq("id", data.id).select("id").single()
      : await db.from("music_rules").insert(row).select("id").single();
    if (res.error)
      return { ok: false as const, error: res.error.code === "23505" ? "slot_taken" : "save_failed" };
    return { ok: true as const, id: res.data.id as string };
  });

export const deleteMusicRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ id: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const r = await (context.supabase as any).from("music_rules").delete().eq("id", data.id);
    return r.error ? { ok: false as const, error: "save_failed" } : { ok: true as const };
  });

/** Songs used by any rule cannot be removed; the file stays for past order snapshots otherwise. */
export const deleteMusicTrack = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ id: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const db = context.supabase as any;
    const used = await db
      .from("music_rules")
      .select("id", { count: "exact", head: true })
      .eq("track_id", data.id);
    if ((used.count ?? 0) > 0) return { ok: false as const, error: "track_in_use" };
    const r = await db.from("music_tracks").delete().eq("id", data.id);
    if (r.error) return { ok: false as const, error: r.error.code === "23503" ? "track_in_use" : "save_failed" };
    return { ok: true as const };
  });

export const getMusicPreviewUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ trackId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const t = await (context.supabase as any)
      .from("music_tracks")
      .select("storage_path")
      .eq("id", data.trackId)
      .maybeSingle();
    if (!t.data) return { url: null };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: s } = await supabaseAdmin.storage
      .from(BUCKET)
      .createSignedUrl(t.data.storage_path as string, 600);
    return { url: s?.signedUrl ?? null };
  });

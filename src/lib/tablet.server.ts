/**
 * Server side of the table tablet (/tablet). The tablet is a paired device: it
 * proves its token through screen_state, like every paired screen. Lights go
 * through the existing Tuya group commands, calls through ingest_button_event
 * and the SERVER bulbs through the existing shared-light sync. No music order
 * is ever created here: the tablet plays its own audio locally.
 */
import type { AppEnvironment, ScreenState } from "@/modules/shared/types";
import {
  ACTIONS,
  MUSIC_ACTIONS,
  type LightEffect,
  type LightStatus,
  type MusicActionId,
} from "@/modules/tablet/actions";
import { isTabletTable } from "@/modules/tablet/state";

export interface TabletAuth {
  screenId: string;
  token: string;
  table: number;
}

const FIRE_HUE = 20;

async function verify(data: TabletAuth): Promise<AppEnvironment> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  if (!isTabletTable(data.table)) throw new Error("Unauthorized");
  const { data: raw, error } = await supabaseAdmin.rpc("screen_state", {
    p_screen_id: data.screenId,
    p_device_token: data.token,
  });
  const state = raw as unknown as ScreenState | null;
  if (error || !state?.ok) throw new Error("Unauthorized");
  const scope = state.screen.tables;
  if (scope && scope.length && !scope.includes(data.table)) throw new Error("Unauthorized");
  return state.screen.environment;
}

async function tableRow(table: number) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("dining_tables")
    .select("light_group_id, call_button, attend_button, call_click_type, attend_click_type")
    .eq("table_number", table)
    .maybeSingle();
  return data as {
    light_group_id: string | null;
    call_button: number | null;
    attend_button: number | null;
    call_click_type: string | null;
    attend_click_type: string | null;
  } | null;
}

export interface TabletTrack {
  path: string;
  name: string;
  url: string;
  seconds: number;
}

/** What this tablet can do for its table: direct light control and the songs of SHOW/FUEGO. */
export async function tabletSetup(data: TabletAuth) {
  const environment = await verify(data);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const row = await tableRow(data.table);
  const { data: rules } = await supabaseAdmin
    .from("music_rules" as never)
    .select("table_number, button, gesture, duration_seconds, track_id, track_path, track_name")
    .eq("environment", environment);
  type Rule = {
    table_number: number;
    button: number;
    gesture: string;
    duration_seconds: number;
    track_id: string | null;
    track_path: string | null;
    track_name: string | null;
  };
  const list = ((rules ?? []) as Rule[]).sort((a, b) => a.table_number - b.table_number);
  const music: Record<MusicActionId, TabletTrack | null> = { show: null, fuego: null };
  for (const id of MUSIC_ACTIONS) {
    const want = ACTIONS[id].music!;
    const matches = list.filter((r) => r.button === want.button && r.gesture === want.gesture);
    // The table's own rule wins; otherwise the song configured for that button on another table.
    const rule = matches.find((r) => r.table_number === data.table) ?? matches[0];
    if (!rule) continue;
    let path = rule.track_path;
    let name = rule.track_name;
    if (rule.track_id) {
      const { data: tr } = await supabaseAdmin
        .from("music_tracks" as never)
        .select("storage_path, file_name")
        .eq("id", rule.track_id)
        .maybeSingle();
      const t = tr as { storage_path: string; file_name: string | null } | null;
      if (t) {
        path = t.storage_path;
        name = t.file_name;
      }
    }
    if (!path) continue;
    const { data: s } = await supabaseAdmin.storage.from("show-music").createSignedUrl(path, 300);
    if (s?.signedUrl)
      music[id] = { path, name: name ?? "MP3", url: s.signedUrl, seconds: rule.duration_seconds };
  }
  return { environment, lightsDirect: Boolean(row?.light_group_id), music };
}

/** Sends one light effect to the table's light group. Demo never dispatches lights. */
export async function tabletLights(
  data: TabletAuth & { effect: LightEffect },
): Promise<{ status: LightStatus; quota: boolean }> {
  const environment = await verify(data);
  if (environment !== "production") return { status: "demo", quota: false };
  const row = await tableRow(data.table);
  const group = row?.light_group_id;
  // No cloud light group for this table: its lights stay with Smart Life / the physical button.
  if (!group) return { status: "not_configured", quota: false };
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const tuya = await import("./tuya.server");
  let err: string | null = null;
  try {
    if (data.effect === "scene") await tuya.setGroupScene(group);
    else await tuya.setGroupColour(group, data.effect === "fire" ? FIRE_HUE : 0);
  } catch (e) {
    err = e instanceof Error ? e.message : "unknown_error";
  }
  await supabaseAdmin.from("tuya_event_log").insert({
    source: "tablet",
    device_id: group,
    table_number: data.table,
    result: err ? "light_command_failed" : `tablet_${data.effect}_sent`,
    error: err,
  } as never);
  return { status: err ? "failed" : "sent", quota: Boolean(err?.includes("=quota")) };
}

/** Waiter call / attended from the tablet, through the same state machine as the buttons. */
export async function tabletPress(data: TabletAuth & { kind: "call" | "attend"; key: string }) {
  const environment = await verify(data);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const row = await tableRow(data.table);
  const call = data.kind === "call";
  const { data: res, error } = await supabaseAdmin.rpc("ingest_button_event", {
    p_table_number: data.table,
    p_button: (call ? row?.call_button : row?.attend_button) ?? (call ? 3 : 4),
    p_environment: environment,
    p_idempotency_key: data.key,
    p_source: "tablet",
    p_click_type: (call ? row?.call_click_type : row?.attend_click_type) ?? "single_click",
  } as never);
  if (error) throw new Error("Unable to record call");
  const r = res as { result?: string; duplicate?: boolean } | null;
  const result = r?.result ?? "unknown";
  let lightWarning = false;
  if (
    environment === "production" &&
    !r?.duplicate &&
    (result === "call_created" || result === "call_attended")
  ) {
    try {
      const { syncSharedLight } = await import("./shared-light.server");
      const s = await syncSharedLight(result);
      lightWarning = s.status === "partial" || s.status === "error";
    } catch {
      lightWarning = true;
    }
  }
  return { result, lightWarning };
}

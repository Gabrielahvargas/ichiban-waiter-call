/**
 * Server side of the table tablet (/tablet). The tablet is a paired device: it
 * proves its token through screen_state, like every paired screen. A table is
 * held by one tablet at a time (tablet_table_claims); lights, calls and the
 * safety colour are refused to a tablet that does not hold the table. Lights
 * go through the existing Tuya group commands, calls through
 * ingest_button_event and the SERVER bulbs through the existing shared-light
 * sync. No music order is ever created here: the tablet plays its own audio.
 */
import type { AppEnvironment, ScreenState } from "@/modules/shared/types";
import type { Json } from "@/integrations/supabase/types";
import {
  ACTIONS,
  MUSIC_ACTIONS,
  type LightEffect,
  type LightStatus,
  type MusicActionId,
} from "@/modules/tablet/actions";
import {
  DEFAULT_SAFETY_COLOR,
  hexToHsv,
  isHexColor,
  type GroupLightState,
} from "@/modules/tablet/light-state";
import { isTabletTable } from "@/modules/tablet/state";

export interface TabletAuth {
  screenId: string;
  token: string;
  table: number;
}

const FIRE_HUE = 20;
/** A tablet that gave no sign of life for this long can lose its table to another one. */
export const CLAIM_STALE_MS = 15 * 60_000;
/** A selection that never got its light confirmation stops blocking after this long. */
export const PENDING_STALE_MS = 60_000;

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

async function verify(data: TabletAuth): Promise<AppEnvironment> {
  const db = await admin();
  if (!isTabletTable(data.table)) throw new Error("Unauthorized");
  const { data: raw, error } = await db.rpc("screen_state", {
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
  const db = await admin();
  const { data } = await db
    .from("dining_tables")
    .select(
      "light_group_id, safety_color, call_button, attend_button, call_click_type, attend_click_type",
    )
    .eq("table_number", table)
    .maybeSingle();
  return data;
}

const safetyOf = (row: { safety_color?: string | null } | null) =>
  isHexColor(row?.safety_color) ? row.safety_color : DEFAULT_SAFETY_COLOR;

async function logLight(table: number, group: string, result: string, error: string | null) {
  const db = await admin();
  await db.from("tuya_event_log").insert({
    source: "tablet",
    device_id: group,
    table_number: table,
    result,
    error,
  } as never);
}

const message = (e: unknown) => (e instanceof Error ? e.message : "unknown_error");
const isQuota = (err: string | null) => Boolean(err?.includes("=quota"));

/** Only explicit successful Tuya replies count; never infer success from error text. */
function partialReply(e: unknown): boolean {
  if (!(e instanceof Error) || !("accepted" in e) || !("total" in e)) return false;
  return typeof e.accepted === "number" && typeof e.total === "number" &&
    Number.isInteger(e.accepted) && Number.isInteger(e.total) &&
    e.accepted > 0 && e.accepted < e.total;
}

/* ------------------------------------------------------------- claims */

async function readClaim(environment: AppEnvironment, table: number) {
  const db = await admin();
  const { data } = await db
    .from("tablet_table_claims")
    .select("screen_id, active, original_state, last_seen_at")
    .eq("environment", environment)
    .eq("table_number", table)
    .maybeSingle();
  return data;
}

/** True when this tablet holds the table; also records that it is alive. */
async function holds(environment: AppEnvironment, data: TabletAuth): Promise<boolean> {
  const db = await admin();
  const { data: rows } = await db
    .from("tablet_table_claims")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("environment", environment)
    .eq("table_number", data.table)
    .eq("screen_id", data.screenId)
    .eq("active", true)
    .select("table_number");
  return Boolean(rows?.length);
}

function isStale(claim: { active: boolean; last_seen_at: string }, now: number): boolean {
  return now - Date.parse(claim.last_seen_at) > (claim.active ? CLAIM_STALE_MS : PENDING_STALE_MS);
}

export type ClaimResult =
  | {
      status: "connected";
      lights: "sent" | "partial" | "not_configured" | "demo";
      originalSaved: boolean;
      safetyColor: string;
    }
  | { status: "conflict" }
  | { status: "has_other"; table: number }
  | { status: "failed"; quota: boolean };

/**
 * Takes a table for this tablet. Order matters: reserve the table (so two
 * tablets cannot both win), save what the lights look like now, send the
 * safety colour, and only mark the table as held once the lights answered.
 */
export async function tabletClaim(data: TabletAuth): Promise<ClaimResult> {
  const environment = await verify(data);
  const db = await admin();
  const now = Date.now();
  const stamp = new Date(now).toISOString();
  const mine = (patch: { active?: boolean; original_state?: Json }) =>
    db
      .from("tablet_table_claims")
      .update({ last_seen_at: stamp, ...patch })
      .eq("environment", environment)
      .eq("table_number", data.table)
      .eq("screen_id", data.screenId)
      .select("table_number");

  const { data: others } = await db
    .from("tablet_table_claims")
    .select("table_number")
    .eq("environment", environment)
    .eq("screen_id", data.screenId)
    .neq("table_number", data.table);
  const other = others?.[0];
  if (other) return { status: "has_other", table: other.table_number };

  const existing = await readClaim(environment, data.table);
  const wasMine = existing?.screen_id === data.screenId && existing.active;
  if (!existing) {
    const { error } = await db.from("tablet_table_claims").insert({
      environment,
      table_number: data.table,
      screen_id: data.screenId,
      active: false,
    });
    // Another tablet reserved it between the read and the insert.
    if (error) return { status: "conflict" };
  } else if (existing.screen_id !== data.screenId) {
    if (!isStale(existing, now)) return { status: "conflict" };
    // Take over an abandoned table only if nobody touched it since we read it.
    const { data: won } = await db
      .from("tablet_table_claims")
      .update({ screen_id: data.screenId, active: false, claimed_at: stamp, last_seen_at: stamp })
      .eq("environment", environment)
      .eq("table_number", data.table)
      .eq("screen_id", existing.screen_id)
      .eq("last_seen_at", existing.last_seen_at)
      .select("table_number");
    if (!won?.length) return { status: "conflict" };
  } else {
    await mine({});
  }

  const row = await tableRow(data.table);
  const safetyColor = safetyOf(row);
  const group = row?.light_group_id;
  let lights: "sent" | "partial" | "not_configured" | "demo" = "sent";
  // A table that was already held keeps its first saved state: reading now would save the safety colour.
  let original = (existing?.original_state ?? null) as GroupLightState | null;
  if (environment !== "production") lights = "demo";
  else if (!group) lights = "not_configured";
  else {
    const tuya = await import("./tuya.server");
    if (!existing) {
      try {
        original = await tuya.getGroupState(group);
        await mine({ original_state: original as unknown as Json });
      } catch (e) {
        original = null;
        await logLight(data.table, group, "tablet_state_read_failed", message(e));
      }
    }
    try {
      await tuya.setGroupHsv(group, hexToHsv(safetyColor));
      await logLight(data.table, group, "tablet_safety_sent", null);
    } catch (e) {
      const err = message(e);
      await logLight(data.table, group, "light_command_failed", err);
      if (partialReply(e)) {
        lights = "partial";
        await logLight(data.table, group, "tablet_safety_partial", err);
      } else {
        // No answer from the lights: the table is not taken. A table already held stays held.
        if (!wasMine)
          await db
            .from("tablet_table_claims")
            .delete()
            .eq("environment", environment)
            .eq("table_number", data.table)
            .eq("screen_id", data.screenId);
        return { status: "failed", quota: isQuota(err) };
      }
    }
  }
  const { data: held } = await mine({ active: true });
  if (!held?.length) return { status: "conflict" };
  return { status: "connected", lights, originalSaved: original !== null, safetyColor };
}

export type ReleaseResult =
  | {
      status: "released" | "restored";
      restored: "original" | "white" | "not_configured" | "demo" | "none" | "partial" | "failed";
    }
  | { status: "not_owner" }
  | { status: "restore_failed"; quota: boolean };

/**
 * Deselects the table: first tries to put the lights back, then always removes
 * the assignment, reporting "partial" or "failed" when not every bulb answered,
 * so a bulb Tuya refuses can never trap the tablet on a table. A tablet that
 * does not hold the table restores nothing. With `keep`, it is the RESTORE
 * button: the table stays held with its saved state, and no bulb answering is
 * an error.
 */
export async function tabletRelease(data: TabletAuth, keep = false): Promise<ReleaseResult> {
  const environment = await verify(data);
  const db = await admin();
  const claim = await readClaim(environment, data.table);
  if (!claim) return keep ? { status: "not_owner" } : { status: "released", restored: "none" };
  if (claim.screen_id !== data.screenId) return { status: "not_owner" };
  // Stay alive while restoring so no other tablet can take the table midway.
  await db
    .from("tablet_table_claims")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("environment", environment)
    .eq("table_number", data.table)
    .eq("screen_id", data.screenId);
  const row = await tableRow(data.table);
  const group = row?.light_group_id;
  let restored: "original" | "white" | "not_configured" | "demo" | "partial" | "failed" = "demo";
  if (environment === "production" && !group) restored = "not_configured";
  else if (environment === "production" && group) {
    const tuya = await import("./tuya.server");
    const original = claim.original_state as GroupLightState | null;
    try {
      if (original) {
        await tuya.restoreGroupState(original);
        restored = "original";
      } else {
        // The real state could not be read when the table was taken: normal white is the existing fallback.
        await tuya.setGroupWhite(group);
        restored = "white";
      }
      await logLight(data.table, group, `tablet_restore_${restored}_sent`, null);
    } catch (e) {
      const err = message(e);
      await logLight(data.table, group, "light_command_failed", err);
      const some = partialReply(e);
      if (keep && !some) return { status: "restore_failed", quota: isQuota(err) };
      restored = some ? "partial" : "failed";
      await logLight(data.table, group, `tablet_restore_${restored}`, err);
    }
  }
  if (keep) return { status: "restored", restored };
  await db
    .from("tablet_table_claims")
    .delete()
    .eq("environment", environment)
    .eq("table_number", data.table)
    .eq("screen_id", data.screenId);
  return { status: "released", restored };
}

/** Saves the safety colour of the table this tablet holds. It is applied on RESET and on selection. */
export async function tabletSafetyColor(
  data: TabletAuth & { color: string },
): Promise<{ status: "saved" | "not_owner" }> {
  const environment = await verify(data);
  if (!isHexColor(data.color)) throw new Error("Invalid color");
  if (!(await holds(environment, data))) return { status: "not_owner" };
  const db = await admin();
  const { error } = await db
    .from("dining_tables")
    .update({ safety_color: data.color })
    .eq("table_number", data.table);
  if (error) throw new Error("Unable to save color");
  return { status: "saved" };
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
  const supabaseAdmin = await admin();
  const row = await tableRow(data.table);
  // Also the tablet's heartbeat: a held table stays held while the tablet keeps asking.
  const held = await holds(environment, data);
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
  return {
    environment,
    held,
    lightsDirect: Boolean(row?.light_group_id),
    safetyColor: safetyOf(row),
    music,
  };
}

/** Sends one light effect to the table's light group. Demo never dispatches lights. */
export async function tabletLights(
  data: TabletAuth & { effect: LightEffect },
): Promise<{ status: LightStatus; quota: boolean }> {
  const environment = await verify(data);
  if (!(await holds(environment, data))) return { status: "not_owner", quota: false };
  if (environment !== "production") return { status: "demo", quota: false };
  const row = await tableRow(data.table);
  const group = row?.light_group_id;
  // No cloud light group for this table: its lights stay with Smart Life / the physical button.
  if (!group) return { status: "not_configured", quota: false };
  const tuya = await import("./tuya.server");
  let err: string | null = null;
  let partial = false;
  try {
    if (data.effect === "scene") await tuya.setGroupScene(group);
    else if (data.effect === "fire") await tuya.setGroupColour(group, FIRE_HUE);
    else await tuya.setGroupHsv(group, hexToHsv(safetyOf(row)));
  } catch (e) {
    err = message(e);
    partial = partialReply(e);
  }
  await logLight(
    data.table,
    group,
    partial ? `tablet_${data.effect}_partial` : err ? "light_command_failed" : `tablet_${data.effect}_sent`,
    err,
  );
  return { status: partial ? "partial" : err ? "failed" : "sent", quota: isQuota(err) };
}

/** Waiter call / attended from the tablet, through the same state machine as the buttons. */
export async function tabletPress(data: TabletAuth & { kind: "call" | "attend"; key: string }) {
  const environment = await verify(data);
  if (!(await holds(environment, data))) return { result: "not_owner", lightWarning: false };
  const supabaseAdmin = await admin();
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

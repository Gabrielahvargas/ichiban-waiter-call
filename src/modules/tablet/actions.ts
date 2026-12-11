/**
 * Table-tablet actions. One registry says, per action, which table-light
 * effect to send and which existing show-music rule (button + gesture) holds
 * its song. The origin of a trigger decides whether audio plays: only a tap on
 * the tablet plays music; a physical button / Tuya event never does here.
 */
import type { MusicButton, MusicGesture } from "@/modules/music/targets";

export type ActionOrigin = "tablet" | "physical" | "tuya";
export const ACTION_IDS = ["show", "free1", "call", "fuego", "free2", "reset"] as const;
export type TabletActionId = (typeof ACTION_IDS)[number];
export type LightEffect = "scene" | "fire" | "safety";
export type MusicActionId = "show" | "fuego";

export interface ActionSpec {
  light: LightEffect | null;
  /** The show-music rule whose song and seconds this action reuses. */
  music: { button: MusicButton; gesture: MusicGesture } | null;
}

export const ACTIONS: Record<TabletActionId, ActionSpec> = {
  // SHOW = cook button, two taps: scene mode on the table's light group.
  show: { light: "scene", music: { button: 1, gesture: "double_click" } },
  // FUEGO = cook button, one tap: solid fire colour on the table's light group.
  fuego: { light: "fire", music: { button: 1, gesture: "single_click" } },
  // RESET = the safety colour configured for the table.
  reset: { light: "safety", music: null },
  call: { light: null, music: null },
  free1: { light: null, music: null },
  free2: { light: null, music: null },
};

export const MUSIC_ACTIONS: MusicActionId[] = ["show", "fuego"];

export function playsAudio(origin: ActionOrigin, id: TabletActionId): boolean {
  return origin === "tablet" && ACTIONS[id].music !== null;
}

export type LightStatus = "sent" | "partial" | "not_configured" | "failed" | "demo" | "none" | "not_owner";
export type AudioStatus = "started" | "no_track" | "blocked" | "error" | "skipped";

export interface ActionDeps {
  lights: (effect: LightEffect) => Promise<LightStatus>;
  audio: (id: MusicActionId) => Promise<AudioStatus>;
}

/**
 * Runs one action. Lights and audio start together; a light failure never
 * stops the music and the music never waits for the lights.
 */
export async function runAction(
  origin: ActionOrigin,
  id: TabletActionId,
  deps: ActionDeps,
): Promise<{ lights: LightStatus; audio: AudioStatus }> {
  const spec = ACTIONS[id];
  const lights: Promise<LightStatus> = spec.light
    ? deps.lights(spec.light).catch(() => "failed" as const)
    : Promise.resolve("none");
  const audio: Promise<AudioStatus> = playsAudio(origin, id)
    ? deps.audio(id as MusicActionId).catch(() => "error" as const)
    : Promise.resolve("skipped");
  const [l, a] = await Promise.all([lights, audio]);
  return { lights: l, audio: a };
}

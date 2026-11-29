/**
 * Where a show-music order is played. Only `screen_local` (the speaker or
 * Bluetooth output already active on one paired screen) exists today; a future
 * Wi-Fi speaker target adds a new kind here without touching triggers/orders.
 */
export const TARGET_KINDS = ["screen_local"] as const;
export type MusicTargetKind = (typeof TARGET_KINDS)[number];
export type MusicTarget = { kind: "screen_local"; screenId: string };

/** Physical buttons 1-4 and the two raw gestures a rule can listen to. */
export const BUTTONS = [1, 2, 3, 4] as const;
export const GESTURES = ["single_click", "double_click"] as const;
export type MusicButton = (typeof BUTTONS)[number];
export type MusicGesture = (typeof GESTURES)[number];

/** Exact raw gesture (mirrors music_enqueue_from_event in SQL); long press never triggers. */
export function normalizeGesture(clickType: string): MusicGesture | null {
  const c = clickType.toLowerCase();
  if (c === "single_click" || c === "single") return "single_click";
  if (c === "double_click" || c === "double") return "double_click";
  return null;
}

/** Seconds a claimed order has to start playing, independent of track length. */
export const ORDER_START_WINDOW_SECONDS = 10;

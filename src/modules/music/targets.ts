/**
 * Where a show-music order is played. Only `screen_local` (the speaker or
 * Bluetooth output already active on one paired screen) exists today; a future
 * Wi-Fi speaker target adds a new kind here without touching triggers/orders.
 */
export const TARGET_KINDS = ["screen_local"] as const;
export type MusicTargetKind = (typeof TARGET_KINDS)[number];
export type MusicTarget = { kind: "screen_local"; screenId: string };

export const TRIGGERS = ["chef_button_double_click"] as const;
export type MusicTrigger = (typeof TRIGGERS)[number];

/** Physical event that fires a trigger (mirrors music_enqueue_from_event in SQL). */
export function triggerFor(button: number, clickType: string): MusicTrigger | null {
  const c = clickType.toLowerCase();
  return button === 1 && (c === "double_click" || c === "double")
    ? "chef_button_double_click"
    : null;
}

/** Seconds a claimed order has to start playing, independent of track length. */
export const ORDER_START_WINDOW_SECONDS = 10;

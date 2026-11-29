/** General show start target, measured from persisted app receipt (not physical touch). */
export const SHOW_START_DELAY_MS = 5000;
// Enqueue's existing ten-second validity is anchored to button_events.received_at.
const ORDER_WINDOW_MS = 10000;

export function showTiming(expiresAt: string, serverNow: number, roundTripMs = 0) {
  const expires = Date.parse(expiresAt);
  if (!Number.isFinite(expires) || !Number.isFinite(serverNow))
    return { delayMs: 0, startWindowMs: 0 };
  // The response timestamp avoids dependence on a TV's wall-clock setting.
  // Half the round trip estimates response transit; internet cannot guarantee exact timing.
  const transit = Math.max(0, roundTripMs) / 2;
  return {
    delayMs: Math.max(0, expires - ORDER_WINDOW_MS + SHOW_START_DELAY_MS - serverNow - transit),
    startWindowMs: Math.max(0, expires - serverNow - transit),
  };
}
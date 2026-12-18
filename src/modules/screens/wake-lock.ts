/**
 * Keeps the display from sleeping with the Screen Wake Lock API.
 *
 * Browsers only grant the lock in a secure context (https) and drop it when
 * the page goes to the background, so this module re-acquires it on
 * `visibilitychange` and on a slow timer. Nothing here touches the browser at
 * import time: the screen route is loaded on the server too, and `navigator`
 * only exists in the browser.
 */

type Sentinel = {
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
};

type WakeLockLike = { request(type: "screen"): Promise<Sentinel> };

const REACQUIRE_MS = 60_000;

let sentinel: Sentinel | null = null;
let wanted = false;
let timer: ReturnType<typeof setInterval> | null = null;
let onVisible: (() => void) | null = null;

function wakeLock(): WakeLockLike | null {
  if (typeof navigator === "undefined") return null;
  const wl = (navigator as { wakeLock?: WakeLockLike }).wakeLock;
  return typeof wl?.request === "function" ? wl : null;
}

/** True when this browser can keep the display awake. */
export function wakeLockSupported(): boolean {
  return wakeLock() !== null;
}

/** True while the display is actually being held awake. */
export function wakeLockActive(): boolean {
  return sentinel !== null;
}

async function acquire(): Promise<void> {
  const wl = wakeLock();
  if (!wl || sentinel) return;
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
  try {
    const next = await wl.request("screen");
    sentinel = next;
    next.addEventListener("release", () => {
      if (sentinel === next) sentinel = null;
    });
  } catch {
    // The device refused (battery saver, unsupported WebView): stay inactive.
    sentinel = null;
  }
}

/** Ask the browser to keep the display on until `stopWakeLock` runs. */
export async function startWakeLock(): Promise<boolean> {
  wanted = true;
  if (!wakeLockSupported()) return false;

  if (typeof document !== "undefined" && !onVisible) {
    onVisible = () => {
      if (wanted && document.visibilityState === "visible") void acquire();
    };
    document.addEventListener("visibilitychange", onVisible);
  }
  if (timer === null) timer = setInterval(() => void acquire(), REACQUIRE_MS);

  await acquire();
  return sentinel !== null;
}

/** Release the display so the device can sleep normally again. */
export async function stopWakeLock(): Promise<void> {
  wanted = false;

  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
  if (typeof document !== "undefined" && onVisible) {
    document.removeEventListener("visibilitychange", onVisible);
    onVisible = null;
  }

  const current = sentinel;
  sentinel = null;
  try {
    await current?.release();
  } catch {
    // Already released by the browser.
  }
}

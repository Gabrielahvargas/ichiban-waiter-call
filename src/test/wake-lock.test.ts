import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The wake-lock module keeps browser state between calls, so every test loads
 * a fresh copy of it after stubbing the browser globals it reads.
 */
async function loadModule() {
  vi.resetModules();
  return import("@/modules/screens/wake-lock");
}

function stubBrowser({ supported = true }: { supported?: boolean } = {}) {
  const releaseListeners: Array<() => void> = [];
  const sentinel = {
    release: vi.fn(async () => {}),
    addEventListener(_type: "release", cb: () => void) {
      releaseListeners.push(cb);
    },
    fireRelease() {
      for (const cb of [...releaseListeners]) cb();
    },
  };
  const request = vi.fn(async () => sentinel);

  vi.stubGlobal("navigator", supported ? { wakeLock: { request } } : {});

  const visibilityListeners: Array<() => void> = [];
  const document = {
    visibilityState: "visible",
    addEventListener(_type: string, cb: () => void) {
      visibilityListeners.push(cb);
    },
    removeEventListener(_type: string, cb: () => void) {
      const i = visibilityListeners.indexOf(cb);
      if (i >= 0) visibilityListeners.splice(i, 1);
    },
    fireVisibilityChange() {
      for (const cb of [...visibilityListeners]) cb();
    },
  };
  vi.stubGlobal("document", document);

  return { sentinel, request, visibilityListeners, document };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("screen wake lock", () => {
  it("holds the display awake while the screen app is open", async () => {
    const { request } = stubBrowser();
    const { startWakeLock, wakeLockActive, stopWakeLock } = await loadModule();

    expect(await startWakeLock()).toBe(true);
    expect(request.mock.calls).toEqual([["screen"]]);
    expect(wakeLockActive()).toBe(true);

    await stopWakeLock();
  });

  it("gives the display back to the device when the app closes", async () => {
    const { sentinel } = stubBrowser();
    const { startWakeLock, wakeLockActive, stopWakeLock } = await loadModule();

    await startWakeLock();
    await stopWakeLock();

    expect(sentinel.release.mock.calls).toEqual([[]]);
    expect(wakeLockActive()).toBe(false);
  });

  it("notices when the browser drops the lock on its own", async () => {
    const { sentinel } = stubBrowser();
    const { startWakeLock, wakeLockActive, stopWakeLock } = await loadModule();

    await startWakeLock();
    expect(wakeLockActive()).toBe(true);

    sentinel.fireRelease();
    expect(wakeLockActive()).toBe(false);

    await stopWakeLock();
  });

  it("asks for the lock again when the page comes back to the front", async () => {
    const { request, sentinel, document } = stubBrowser();
    const { startWakeLock, stopWakeLock } = await loadModule();

    await startWakeLock();
    expect(request.mock.calls).toEqual([["screen"]]);

    // The browser drops the lock while the page is in the background.
    sentinel.fireRelease();
    document.fireVisibilityChange();
    await Promise.resolve();

    expect(request.mock.calls).toEqual([["screen"], ["screen"]]);

    await stopWakeLock();
  });

  it("reports the device cannot keep the screen awake when the browser has no wake lock", async () => {
    stubBrowser({ supported: false });
    const { startWakeLock, wakeLockSupported, wakeLockActive, stopWakeLock } = await loadModule();

    expect(wakeLockSupported()).toBe(false);
    expect(await startWakeLock()).toBe(false);
    expect(wakeLockActive()).toBe(false);

    await stopWakeLock();
  });
});

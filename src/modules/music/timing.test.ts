import { afterEach, describe, expect, it, vi } from "vitest";
import { ShowEngine, type AudioLike } from "./engine";
import { showTiming } from "./timing";

class AudioFixture implements AudioLike {
  src = "";
  currentTime = 0;
  duration = 20;
  volume = 1;
  play = vi.fn(async () => undefined);
  pause = vi.fn();
  load = vi.fn();
  removeAttribute() { this.src = ""; }
  addEventListener() {}
  removeEventListener() {}
}
afterEach(() => vi.useRealTimers());

describe("general five-second show start", () => {
  const received = Date.parse("2026-11-29T20:51:00Z");
  const expiry = new Date(received + 10000).toISOString();
  it("arrival after 2 seconds waits 3 seconds, not another 5", () => {
    expect(showTiming(expiry, received + 2000)).toEqual({ delayMs: 3000, startWindowMs: 8000 });
  });
  it("arrival after 4 seconds waits 1 second to reach 5", () => {
    expect(showTiming(expiry, received + 4000)).toEqual({ delayMs: 1000, startWindowMs: 6000 });
  });
  it("response transit is accounted for without the TV wall clock", () => {
    expect(showTiming(expiry, received + 2000, 200)).toEqual({ delayMs: 2900, startWindowMs: 7900 });
  });
  it("late arrivals never add another five seconds or revive expired orders", () => {
    expect(showTiming(expiry, received + 6000).delayMs).toBe(0);
    expect(showTiming(expiry, received + 10000).startWindowMs).toBe(0);
    expect(showTiming("bad", received).startWindowMs).toBe(0);
  });
  it("preloads in silence, stays occupied, starts at 5 and preserves duration", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const audio = new AudioFixture();
    const engine = new ShowEngine(() => audio);
    const play = engine.play({ url: "blob:track", seconds: 20, delayMs: 5000, startWindowMs: 10000 });
    expect(audio.load).toHaveBeenCalledOnce();
    expect(engine.state).toBe("preparing");
    expect(await engine.play({ url: "blob:other", seconds: 12 })).toBe("busy");
    await vi.advanceTimersByTimeAsync(4999);
    expect(audio.play).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await play).toBe("started");
    expect(audio.play).toHaveBeenCalledOnce();
    expect(audio.currentTime).toBe(0);
    engine.stop();
  });
  it("stop or screen teardown during waiting cancels playback permanently", async () => {
    vi.useFakeTimers();
    const audio = new AudioFixture();
    const engine = new ShowEngine(() => audio);
    const onEnd = vi.fn();
    const play = engine.play({ url: "blob:track", seconds: 20, delayMs: 5000, onEnd });
    engine.stop();
    await vi.advanceTimersByTimeAsync(6000);
    expect(await play).toBe("error");
    expect(audio.play).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledWith("stopped", 0);
    expect(onEnd).toHaveBeenCalledOnce();
  });
  it("a timer resuming after expiry never plays the track", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const audio = new AudioFixture();
    const engine = new ShowEngine(() => audio);
    const result = engine.play({ url: "blob:track", seconds: 20, delayMs: 5000, startWindowMs: 4000 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe("expired");
    expect(audio.play).not.toHaveBeenCalled();
  });
  it("manual preview and speaker tests still start immediately", async () => {
    const audio = new AudioFixture();
    const engine = new ShowEngine(() => audio);
    expect(await engine.play({ url: "blob:preview", seconds: 12 })).toBe("started");
    expect(audio.play).toHaveBeenCalledOnce();
    engine.stop();
  });
});
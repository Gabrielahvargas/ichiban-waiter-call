import { describe, expect, it } from "vitest";
import { ShowEngine, effectiveLimitSeconds, type AudioLike } from "./engine";
import { leaseKey, release, tryAcquire, type KV } from "./lease";
import {
  checkUploadMeta,
  looksLikeMp3,
  musicRuleSchema,
  newTrackPath,
  parseSeconds,
  slotTaken,
} from "./validation";
import { normalizeGesture } from "./targets";
import { readFileSync, existsSync } from "fs";

class FakeAudio implements AudioLike {
  src = "";
  currentTime = 0;
  duration = NaN;
  volume = 1;
  paused = true;
  playError: Error | null = null;
  private l = new Map<string, Set<() => void>>();
  constructor(private trackSeconds: number) {}
  async play() {
    if (this.playError) throw this.playError;
    this.duration = this.src.startsWith("data:") ? 0.05 : this.trackSeconds;
    this.paused = false;
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.emit("pause");
  }
  load() {}
  removeAttribute() {
    this.src = "";
  }
  addEventListener(t: string, f: () => void) {
    (this.l.get(t) ?? this.l.set(t, new Set()).get(t)!).add(f);
  }
  removeEventListener(t: string, f: () => void) {
    this.l.get(t)?.delete(f);
  }
  emit(t: string) {
    for (const f of [...(this.l.get(t) ?? [])]) f();
  }
  /** Advance playback time second by second like a real element. */
  advance(seconds: number) {
    for (let i = 0; i < seconds && !this.paused; i++) {
      this.currentTime += 1;
      if (this.currentTime >= this.duration) {
        this.currentTime = this.duration;
        this.paused = true;
        this.emit("ended");
        return;
      }
      this.emit("timeupdate");
    }
  }
}
const noTimers = { set: () => 0, clear: () => undefined };

function setup(track: number) {
  const audio = new FakeAudio(track);
  const engine = new ShowEngine(() => audio, noTimers);
  const ends: [string, number][] = [];
  return { audio, engine, ends, onEnd: (r: string, s: number) => ends.push([r, s]) };
}

describe("show engine", () => {
  it("track of 180 s with 20 s configured stops at 20 s", async () => {
    const { audio, engine, ends, onEnd } = setup(180);
    expect(await engine.play({ url: "blob:a", seconds: 20, onEnd })).toBe("started");
    audio.advance(60);
    expect(ends).toEqual([["limit", 20]]);
    expect(audio.paused).toBe(true);
    expect(engine.state).toBe("idle");
  });

  it("track of 12 s with 20 s configured ends at 12 s", async () => {
    const { audio, engine, ends, onEnd } = setup(12);
    await engine.play({ url: "blob:a", seconds: 20, onEnd });
    audio.advance(30);
    expect(ends).toEqual([["ended", 12]]);
  });

  it("12 s configured on a 12 s track plays exactly 12 s", () => {
    expect(effectiveLimitSeconds(12, 12)).toBe(12);
    expect(effectiveLimitSeconds(180, 20)).toBe(20);
    expect(effectiveLimitSeconds(null, 20)).toBe(20);
  });

  it("always starts from 0 even if the element was elsewhere", async () => {
    const { audio, engine, onEnd } = setup(180);
    audio.currentTime = 95;
    await engine.play({ url: "blob:a", seconds: 20, onEnd });
    expect(audio.currentTime).toBe(0);
  });

  it("manual stop of a preview", async () => {
    const { audio, engine, ends, onEnd } = setup(180);
    await engine.play({ url: "blob:a", seconds: 20, onEnd });
    audio.advance(5);
    engine.stop();
    expect(ends).toEqual([["stopped", 5]]);
    expect(engine.state).toBe("idle");
  });

  it("a second request while playing is skipped as busy, not queued nor restarted", async () => {
    const { audio, engine, ends, onEnd } = setup(180);
    await engine.play({ url: "blob:a", seconds: 20, onEnd });
    audio.advance(4);
    expect(await engine.play({ url: "blob:b", seconds: 20, onEnd })).toBe("busy");
    expect(audio.src).toBe("blob:a");
    expect(audio.currentTime).toBe(4);
    audio.advance(30);
    expect(ends).toEqual([["limit", 20]]);
  });

  it("autoplay refused reports blocked", async () => {
    const { audio, engine, onEnd } = setup(180);
    audio.playError = Object.assign(new Error("x"), { name: "NotAllowedError" });
    expect(await engine.play({ url: "blob:a", seconds: 20, onEnd })).toBe("blocked");
    expect(engine.state).toBe("idle");
  });

  it("media error during playback ends with error", async () => {
    const { audio, engine, ends, onEnd } = setup(180);
    await engine.play({ url: "blob:a", seconds: 20, onEnd });
    audio.emit("error");
    expect(ends[0]?.[0]).toBe("error");
    expect(engine.state).toBe("idle");
  });

  it("external pause ends playback and cleans up", async () => {
    const { audio, engine, ends, onEnd } = setup(180);
    await engine.play({ url: "blob:a", seconds: 20, onEnd });
    audio.pause();
    expect(ends[0]?.[0]).toBe("paused");
  });
});

class MemKV implements KV {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

describe("per-screen lease across tabs", () => {
  it("second tab is refused while first holds the lease, until it expires or is released", () => {
    const kv = new MemKV();
    const k = leaseKey("s1");
    expect(tryAcquire(kv, k, "tabA", 1000, 5000)).toBe(true);
    expect(tryAcquire(kv, k, "tabB", 2000, 5000)).toBe(false);
    expect(tryAcquire(kv, k, "tabB", 7000, 5000)).toBe(true);
    release(kv, k, "tabA");
    expect(tryAcquire(kv, k, "tabA", 8000, 5000)).toBe(false);
    release(kv, k, "tabB");
    expect(tryAcquire(kv, k, "tabA", 8000, 5000)).toBe(true);
  });
});

describe("rule validation", () => {
  const base = {
    id: null,
    enabled: false,
    tableNumber: 300,
    button: 1,
    gesture: "double_click" as const,
    trackId: null,
    durationSeconds: 20,
    screenId: null,
  };
  it("disabled incomplete rule can be saved", () =>
    expect(musicRuleSchema.safeParse(base).success).toBe(true));
  it("enabling without track or screen is blocked", () => {
    const r = musicRuleSchema.safeParse({ ...base, enabled: true });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message).sort()).toEqual([
      "screen_required",
      "track_required",
    ]);
  });
  it("seconds must be whole positive", () => {
    expect(parseSeconds("20")).toBe(20);
    expect(parseSeconds("0")).toBeNull();
    expect(parseSeconds("2.5")).toBeNull();
    expect(parseSeconds("-3")).toBeNull();
    expect(musicRuleSchema.safeParse({ ...base, durationSeconds: 0 }).success).toBe(false);
  });
  it("exact raw gestures: simple and double only, buttons 1-4", () => {
    expect(normalizeGesture("double_click")).toBe("double_click");
    expect(normalizeGesture("single")).toBe("single_click");
    expect(normalizeGesture("long_click")).toBeNull();
    expect(musicRuleSchema.safeParse({ ...base, gesture: "long_click" }).success).toBe(false);
    expect(musicRuleSchema.safeParse({ ...base, button: 5 }).success).toBe(false);
    expect(musicRuleSchema.safeParse({ ...base, button: 4, gesture: "single_click" }).success).toBe(true);
  });
  it("one rule per table + button + gesture; same song may repeat", () => {
    const rules = [
      { id: "a", tableNumber: 300, button: 1, gesture: "double_click" },
      { id: "b", tableNumber: 300, button: 2, gesture: "single_click" },
    ];
    expect(slotTaken(rules, { id: null, tableNumber: 300, button: 1, gesture: "double_click" })).toBe(true);
    expect(slotTaken(rules, { id: "a", tableNumber: 300, button: 1, gesture: "double_click" })).toBe(false);
    expect(slotTaken(rules, { id: null, tableNumber: 300, button: 1, gesture: "single_click" })).toBe(false);
    expect(slotTaken(rules, { id: null, tableNumber: 500, button: 1, gesture: "double_click" })).toBe(false);
  });
  it.skipIf(!existsSync("/tmp/music-fixtures/song-a.mp3"))("real ffmpeg MP3 files pass the server check", () => {
    for (const f of ["song-a.mp3", "song-b.mp3"]) {
      const b = new Uint8Array(readFileSync(`/tmp/music-fixtures/${f}`));
      expect(looksLikeMp3(b)).toBe(true);
      expect(checkUploadMeta(f, b.length)).toBe("ok");
    }
  });
  it("mp3 checks", () => {
    expect(looksLikeMp3(new Uint8Array([0x49, 0x44, 0x33, 4]))).toBe(true);
    expect(looksLikeMp3(new Uint8Array([0xff, 0xfb, 0x90]))).toBe(true);
    expect(looksLikeMp3(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBe(false);
    expect(checkUploadMeta("a.mp3", 16 * 1024 * 1024)).toBe("too_big");
    expect(checkUploadMeta("a.wav", 100)).toBe("not_mp3");
    expect(newTrackPath("Show Hibachi!.mp3", 1, "ab")).toBe("tracks/1-ab/Show-Hibachi-.mp3");
  });
});

/**
 * The single show-music engine used both for Settings preview and for real
 * orders on the designated screen. Plays from 0 and stops at
 * min(track length, configured seconds), on end, on error or on manual stop.
 * It never queues: while preparing/playing, a new request returns "busy".
 */
export interface AudioLike {
  src: string;
  currentTime: number;
  duration: number;
  volume: number;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}

export type EndReason = "limit" | "ended" | "error" | "stopped" | "paused";
export type StartResult = "started" | "busy" | "blocked" | "error" | "expired";
export type EngineState = "idle" | "preparing" | "playing";

export function effectiveLimitSeconds(
  trackSeconds: number | null | undefined,
  configured: number,
): number {
  if (!trackSeconds || !Number.isFinite(trackSeconds) || trackSeconds <= 0) return configured;
  return Math.min(trackSeconds, configured);
}

export interface PlayRequest {
  url: string;
  seconds: number;
  volume?: number;
  delayMs?: number;
  startWindowMs?: number;
  onEnd?: (reason: EndReason, playedSeconds: number) => void;
}

export class ShowEngine {
  state: EngineState = "idle";
  private audio: AudioLike | null = null;
  private cleanup: (() => void) | null = null;
  private onEnd: PlayRequest["onEnd"];

  constructor(
    private readonly create: () => AudioLike = () => new Audio() as unknown as AudioLike,
    private readonly timers: {
      set: (fn: () => void, ms: number) => unknown;
      clear: (h: unknown) => void;
    } = {
      set: (fn, ms) => setInterval(fn, ms),
      clear: (h) => clearInterval(h as ReturnType<typeof setInterval>),
    },
  ) {}

  /** Call from a user gesture: primes the same element so later autoplay is allowed. */
  async unlock(): Promise<boolean> {
    const a = this.element();
    try {
      a.src = SILENT_WAV;
      a.volume = 0;
      await a.play();
      a.pause();
      return true;
    } catch {
      return false;
    }
  }

  async play(req: PlayRequest): Promise<StartResult> {
    if (this.state !== "idle") return "busy";
    this.state = "preparing";
    const requestedAt = performance.now();
    const a = this.element();
    this.onEnd = req.onEnd;
    let limit = req.seconds;
    let ended = false;
    const finish = (reason: EndReason) => {
      if (ended) return;
      ended = true;
      const played = Math.min(a.currentTime || 0, limit);
      this.teardown();
      req.onEnd?.(reason, played);
    };
    const check = () => {
      if (Number.isFinite(a.duration) && a.duration > 0)
        limit = effectiveLimitSeconds(a.duration, req.seconds);
      if (a.currentTime >= limit) finish("limit");
    };
    const onEndedEv = () => finish("ended");
    const onErrorEv = () => finish("error");
    const onPauseEv = () => {
      if (this.state === "playing") finish("paused");
    };
    a.addEventListener("timeupdate", check);
    a.addEventListener("ended", onEndedEv);
    a.addEventListener("error", onErrorEv);
    a.addEventListener("pause", onPauseEv);
    const iv = this.timers.set(check, 200);
    let cancelWait: (() => void) | undefined;
    this.cleanup = () => {
      ended = true;
      cancelWait?.();
      this.timers.clear(iv);
      a.removeEventListener("timeupdate", check);
      a.removeEventListener("ended", onEndedEv);
      a.removeEventListener("error", onErrorEv);
      a.removeEventListener("pause", onPauseEv);
    };
    try {
      a.src = req.url;
      a.volume = Math.max(0, Math.min(1, req.volume ?? 1));
      a.currentTime = 0;
      if ((req.delayMs ?? 0) > 0) {
        // Download/decode while waiting, but do not consume musical time in silence.
        a.load();
        const ready = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => {
            cancelWait = undefined;
            resolve(true);
          }, Math.max(0, (req.delayMs ?? 0) - (performance.now() - requestedAt)));
          cancelWait = () => { clearTimeout(timer); resolve(false); };
        });
        if (!ready || ended) return "error";
      }
      if (req.startWindowMs !== undefined && performance.now() - requestedAt >= req.startWindowMs) {
        this.teardown();
        return "expired";
      }
      await a.play();
      if (ended) return "error";
      this.state = "playing";
      return "started";
    } catch (e) {
      ended = true;
      this.teardown();
      return e instanceof Error && e.name === "NotAllowedError" ? "blocked" : "error";
    }
  }

  stop(): void {
    if (this.state === "idle") return;
    const cb = this.onEnd;
    const played = this.audio?.currentTime ?? 0;
    this.teardown();
    cb?.("stopped", played);
  }

  private teardown() {
    this.cleanup?.();
    this.cleanup = null;
    this.onEnd = undefined;
    this.state = "idle";
    if (this.audio) {
      try {
        this.audio.pause();
        this.audio.removeAttribute("src");
        this.audio.load();
      } catch {
        /* ignore */
      }
    }
  }

  private element(): AudioLike {
    if (!this.audio) this.audio = this.create();
    return this.audio;
  }
}

// 0.05 s of silence, used to unlock autoplay with a gesture.
const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

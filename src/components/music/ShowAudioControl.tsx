import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Volume2, Music2, Radio } from "lucide-react";

import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ShowEngine } from "@/modules/music/engine";
import { showTiming } from "@/modules/music/timing";
import { leaseKey, release, tryAcquire } from "@/modules/music/lease";
import {
  musicClaim,
  musicHeartbeat,
  musicReport,
  musicScreenTracks,
} from "@/modules/music/screen.functions";
import { hasTrack, localTrackUrl, pruneTracks, saveTrack } from "@/modules/music/local-cache";
import { startKeepAwake, stopKeepAwake } from "@/modules/music/keep-awake";

type DownloadState = "none" | "missing" | "downloading" | "ready" | "error";
const KEEP_AWAKE_KEY = "show-keep-awake";
type AudioState = "locked" | "ready" | "waiting" | "playing" | "blocked" | "error";
const POLL_MS = 1500;
const HEARTBEAT_MS = 15000;

/** 1 s 660 Hz tone as a WAV blob URL, for "Test speaker" through the same engine. */
function beepUrl(): string {
  const rate = 22050;
  const n = rate;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  v.setUint32(4, 36 + n * 2, true);
  w(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++)
    v.setInt16(44 + i * 2, Math.sin((2 * Math.PI * 660 * i) / rate) * 12000, true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

/**
 * Compact "Show audio" control on the designated paired screen. Bluetooth is
 * paired in the device's system settings; we only use the active audio output
 * and never claim to detect the speaker.
 */
export function ShowAudioControl({ screenId, token, menuHost, onOpen }: {
  screenId: string;
  token: string;
  menuHost: HTMLElement | null;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const [designated, setDesignated] = useState(false);
  const [state, setState] = useState<AudioState>("locked");
  const [now, setNow] = useState<{ track: string; table: number } | null>(null);
  const engine = useRef<ShowEngine | null>(null);
  const owner = useRef("");
  const [dl, setDl] = useState<DownloadState>("none");
  const [dlProgress, setDlProgress] = useState("");
  const [awake, setAwake] = useState(false);
  const [trackNames, setTrackNames] = useState<string[]>([]);
  const downloadButton = useRef<HTMLButtonElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const auth = { screenId, token };

  useEffect(() => {
    owner.current = crypto.randomUUID();
    engine.current = new ShowEngine();
    return () => {
      engine.current?.stop();
      stopKeepAwake();
      release(localStorage, leaseKey(screenId), owner.current);
    };
  }, [screenId]);

  // Heartbeat: tells Settings our audio state and whether we are the player.
  useEffect(() => {
    let alive = true;
    const beat = () =>
      musicHeartbeat({
        data: {
          ...auth,
          audioState: stateRef.current === "waiting" ? "ready" : stateRef.current,
          trackName: now?.track ?? null,
          tableNumber: now?.table ?? null,
        },
      })
        .then((r) => alive && setDesignated(r.designated))
        .catch(() => undefined);
    void beat();
    const id = setInterval(beat, HEARTBEAT_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenId, token, state, now?.track]);

  // Which songs this screen needs, and whether they are already on the device.
  const checkTracks = async () => {
    const { tracks } = await musicScreenTracks({ data: auth });
    setTrackNames(tracks.map((track) => track.name));
    if (!tracks.length) return { tracks, missing: 0 };
    let missing = 0;
    for (const tr of tracks) if (!(await hasTrack(tr.path))) missing++;
    return { tracks, missing };
  };
  useEffect(() => {
    let alive = true;
    const run = () =>
      checkTracks()
        .then(({ tracks, missing }) => {
          if (!alive) return;
          setDl((d) =>
            d === "downloading" ? d : !tracks.length ? "none" : missing ? "missing" : "ready",
          );
        })
        .catch(() => { if (alive) setDl("error"); });
    void run();
    const id = setInterval(run, 60000);
    return () => {
      alive = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [designated, screenId, token, menuHost]);

  // Short polling for this screen's own orders (atomic claim on the server).
  useEffect(() => {
    if (!designated) return;
    let stop = false;
    let running = false;
    const tick = async () => {
      if (running || stop) return;
      running = true;
      try {
        const requestedAt = performance.now();
        const { order } = await musicClaim({ data: auth });
        if (!order || stop) return;
        const timing = showTiming(order.expiresAt, order.serverNow,
          Math.max(0, performance.now() - requestedAt - order.processingMs));
        const report = (
          event: "started" | "finished" | "busy" | "blocked" | "error" | "expired",
          detail: string | null,
        ) =>
          musicReport({ data: { ...auth, orderId: order.id, event, detail } }).catch(
            () => undefined,
          );
        const eng = engine.current;
        if (!eng) return;
        const key = leaseKey(screenId);
        if (timing.startWindowMs <= 0)
          return void report("expired", "claimed_after_window");
        const local = order.trackPath ? await localTrackUrl(order.trackPath) : null;
        const url = local ?? order.url;
        if (!url) return void report("error", "no_signed_url");
        if (
          eng.state !== "idle" ||
          !tryAcquire(localStorage, key, owner.current, Date.now(), (order.seconds + 5) * 1000 + timing.delayMs)
        )
          return void report(
            "busy",
            eng.state !== "idle" ? `engine_${eng.state}` : "other_tab_playing",
          );
        setNow({ track: order.trackName ?? "MP3", table: order.tableNumber });
        setState("waiting");
        const r = await eng.play({
          url,
          seconds: order.seconds,
          ...timing,
          onEnd: (reason, played) => {
            release(localStorage, key, owner.current);
            setNow(null);
            setState(reason === "error" ? "error" : "ready");
            void report(
              reason === "error" ? "error" : "finished",
              `${reason}:${played.toFixed(1)}s`,
            );
          },
        });
        if (stop) return;
        if (r === "started") {
          setState("playing");
          setNow({ track: order.trackName ?? "MP3", table: order.tableNumber });
          void report("started", null);
        } else {
          release(localStorage, key, owner.current);
          setNow(null);
          if (r === "expired") setState("ready");
          if (r === "blocked") setState("blocked");
          if (r === "error") setState("error");
          void report(r === "busy" ? "busy" : r, null);
        }
      } catch {
        /* network hiccup: next tick retries; expired orders are never played */
      } finally {
        running = false;
      }
    };
    const id = setInterval(() => void tick(), POLL_MS);
    return () => {
      stop = true;
      clearInterval(id);
      engine.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [designated, screenId, token]);

  async function activate() {
    if (engine.current?.state !== "idle") return;
    const ok = await engine.current?.unlock();
    setState(ok ? "ready" : "blocked");
    if (ok && localStorage.getItem(KEEP_AWAKE_KEY) === "1") setAwake(await startKeepAwake());
  }
  async function download() {
    if (dl === "downloading") return;
    const restoreFocus = document.activeElement === downloadButton.current;
    setDl("downloading");
    try {
      const { tracks } = await musicScreenTracks({ data: auth });
      setTrackNames(tracks.map((track) => track.name));
      let i = 0;
      for (const tr of tracks) {
        setDlProgress(`${++i}/${tracks.length}`);
        const res = await fetch(tr.url);
        if (!res.ok) throw new Error("download");
        await saveTrack(tr.path, await res.blob());
      }
      await pruneTracks(tracks.map((x) => x.path));
      setDl(tracks.length ? "ready" : "none");
    } catch {
      setDl("error");
    } finally {
      setDlProgress("");
      requestAnimationFrame(() => {
        if (restoreFocus && document.activeElement === document.body) downloadButton.current?.focus();
      });
    }
  }
  async function toggleAwake() {
    if (awake) {
      stopKeepAwake();
      setAwake(false);
      localStorage.setItem(KEEP_AWAKE_KEY, "0");
    } else {
      const ok = await startKeepAwake();
      setAwake(ok);
      localStorage.setItem(KEEP_AWAKE_KEY, ok ? "1" : "0");
    }
  }
  async function test() {
    const eng = engine.current;
    if (!eng || eng.state !== "idle") return;
    const url = beepUrl();
    const r = await eng.play({ url, seconds: 1, onEnd: () => URL.revokeObjectURL(url) });
    setState(r === "started" ? "ready" : r === "blocked" ? "blocked" : "error");
  }

  const tone =
    state === "playing"
      ? "text-status-ok"
      : state === "ready"
        ? "text-foreground"
        : state === "locked"
          ? "text-muted-foreground"
          : "text-destructive";
  const busy = state === "playing" || state === "waiting";
  return <>
    {designated && <Button type="button" variant="outline" onClick={onOpen}>
      <Music2 />{t("music.screenTitle")}
    </Button>}
    {menuHost && createPortal(
      <div className="flex w-full max-w-lg flex-col gap-3 text-left">
        <div className="border-b border-border pb-3" role="status" aria-live="polite">
          <p className={cn("text-lg font-semibold", tone)}>{t(`music.s_${state}` as never)}</p>
          {now && <p className="break-words text-sm">{t("music.playingInfo", { track: now.track, table: String(now.table) })}</p>}
          <p className={cn("mt-2 text-sm", dl === "error" ? "text-destructive" : "text-muted-foreground")}>
            {dl === "ready" ? t("music.dl_ready")
              : dl === "downloading" ? `${t("music.dl_downloading")} ${dlProgress}`
              : dl === "error" ? t("music.dl_failed")
              : dl === "none" ? t("music.dl_empty") : t("music.dl_pending")}
          </p>
          {trackNames.map((name, i) => <p key={`${i}-${name}`} className="mt-1 break-words text-sm">{name}</p>)}
        </div>
        <Button ref={downloadButton} type="button" data-nav-initial variant="default"
          onClick={() => void download()} disabled={dl === "downloading"}
          className="h-auto min-h-12 justify-start whitespace-normal px-4 py-3 text-base">
          <Download />{dl === "error" ? t("music.dl_error") : t("music.dl_downloadDevice")}
        </Button>
        <Button type="button" variant="outline" onClick={() => void activate()}
          disabled={busy} className="h-auto min-h-12 justify-start whitespace-normal px-4 py-3 text-base">
          <Volume2 />{t("music.activate")}
        </Button>
        <Button type="button" variant="outline" onClick={() => void test()}
          disabled={state === "locked" || state === "blocked" || busy}
          className="h-auto min-h-12 justify-start whitespace-normal px-4 py-3 text-base">
          <Volume2 />{t("music.test")}
        </Button>
        <Button type="button" variant="outline" onClick={() => void toggleAwake()}
          disabled={state === "locked" || state === "blocked"} aria-pressed={awake}
          className="h-auto min-h-12 justify-start whitespace-normal px-4 py-3 text-base">
          <Radio />{awake ? t("music.awake_on") : t("music.awake_off")}
        </Button>
      </div>, menuHost)}
  </>;
}

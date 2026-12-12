import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Settings } from "lucide-react";
import { toast } from "sonner";

import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  claimTabletTable,
  getTabletSetup,
  releaseTabletTable,
  restoreTabletLights,
  saveTabletSafetyColor,
  sendTabletLights,
  sendTabletPress,
} from "@/lib/tablet.functions";
import { ShowEngine } from "@/modules/music/engine";
import { hasTrack, localTrackUrl, saveTrack } from "@/modules/music/local-cache";
import {
  claimPairingCode,
  readDeviceSession,
  storeDeviceSession,
  type DeviceSession,
} from "@/modules/screens/api";
import {
  grillLights,
  runAction,
  type AudioStatus,
  type LightEffect,
  type LightStatus,
  type MusicActionId,
  type TabletActionId,
} from "@/modules/tablet/actions";
import { DEFAULT_SAFETY_COLOR, SAFETY_PRESETS, isHexColor } from "@/modules/tablet/light-state";
import { builtInLabel, buttonLabel, callScreenTexts } from "@/modules/tablet/labels";
import {
  COLORS,
  HOLD_MS,
  LABEL_MAX,
  TABLET_TABLES,
  loadConfig,
  reduce,
  saveConfig,
  defaultConfig,
  type ColorName,
} from "@/modules/tablet/state";

const FULL = "fixed inset-0 touch-none select-none overflow-hidden overscroll-none";
const DRAG_PX = 32;

export function TabletApp() {
  const [session, setSession] = useState<DeviceSession | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setSession(readDeviceSession());
    setReady(true);
  }, []);
  if (!ready) return null;
  if (!session)
    return (
      <PairForm
        onPaired={(s) => {
          storeDeviceSession(s);
          setSession(s);
        }}
      />
    );
  return <TabletPanel session={session} onUnpaired={() => setSession(null)} />;
}

function PairForm({ onPaired }: { onPaired: (s: DeviceSession) => void }) {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function submit() {
    if (busy || code.trim().length < 4) return;
    setBusy(true);
    setError(false);
    try {
      const r = await claimPairingCode(code);
      if ("error" in r) setError(true);
      else onPaired(r);
    } catch {
      setError(true);
    }
    setBusy(false);
  }
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background p-6 text-center text-foreground">
      <h1 className="font-display text-4xl font-bold uppercase">{t("tablet.pairTitle")}</h1>
      <p className="max-w-md text-lg text-muted-foreground">{t("tablet.pairHint")}</p>
      <form
        className="flex flex-col items-center gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input
          aria-label={t("tablet.pairTitle")}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 8))}
          autoCapitalize="characters"
          autoComplete="off"
          className="h-16 w-64 rounded-xl border-2 border-border bg-card text-center text-3xl font-bold tracking-[0.3em]"
        />
        {error && (
          <p role="alert" className="text-lg font-semibold text-destructive">
            {t("tablet.pairError")}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="h-16 w-64 rounded-xl bg-primary text-2xl font-bold text-primary-foreground disabled:opacity-60"
        >
          {t("tablet.pair")}
        </button>
      </form>
      <LanguageSwitcher />
    </main>
  );
}

type Setup = Awaited<ReturnType<typeof getTabletSetup>>;
type TrackState = "none" | "downloading" | "ready" | "online";

function TabletPanel({ session, onUnpaired }: { session: DeviceSession; onUnpaired: () => void }) {
  const { t } = useI18n();
  const [cfg, dispatch] = useReducer(reduce, undefined, () =>
    typeof window === "undefined" ? defaultConfig() : loadConfig(window.localStorage),
  );
  useEffect(() => saveConfig(window.localStorage, cfg), [cfg]);

  const setupFn = useServerFn(getTabletSetup);
  const lightsFn = useServerFn(sendTabletLights);
  const pressFn = useServerFn(sendTabletPress);
  const claimFn = useServerFn(claimTabletTable);
  const releaseFn = useServerFn(releaseTabletTable);
  const restoreFn = useServerFn(restoreTabletLights);
  const safetyFn = useServerFn(saveTabletSafetyColor);

  const [setup, setSetup] = useState<Setup | null>(null);
  const [tracks, setTracks] = useState<Record<MusicActionId, TrackState>>({
    show: "none",
    fuego: "none",
  });
  const [gear, setGear] = useState(false);
  const [editing, setEditing] = useState<TabletActionId | null>(null);
  const [lightNote, setLightNote] = useState<LightStatus | null>(null);
  const [playing, setPlaying] = useState<MusicActionId | null>(null);
  const [tableBusy, setTableBusy] = useState<number | "release" | null>(null);
  const [tableMsg, setTableMsg] = useState<{ bad: boolean; text: string } | null>(null);
  const [safety, setSafety] = useState<string>(DEFAULT_SAFETY_COLOR);

  const table = cfg.table;
  const auth = table ? { screenId: session.screenId, token: session.token, table } : null;
  const authRef = useRef(auth);
  authRef.current = auth;

  /* ------------------------------------------------------------ audio */
  // The one existing engine; the tablet never claims music orders.
  const engine = useRef<ShowEngine | null>(null);
  const unlocking = useRef<Promise<boolean> | null>(null);
  const localUrls = useRef<Partial<Record<MusicActionId, string>>>({});
  useEffect(() => {
    engine.current = new ShowEngine();
    // First touch anywhere unlocks browser audio for later plays.
    const unlock = () => {
      unlocking.current ??= engine.current!.unlock();
    };
    window.addEventListener("pointerdown", unlock, { capture: true, once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock, { capture: true });
      engine.current?.stop();
    };
  }, []);

  const unpairedCheck = useCallback(
    (e: unknown) => {
      if (!(e instanceof Error && e.message.includes("Unauthorized"))) return false;
      storeDeviceSession(null);
      toast.error(t("tablet.unpaired"));
      onUnpaired();
      return true;
    },
    [onUnpaired, t],
  );
  /** The table is no longer held by this tablet: stop using it. */
  const tableLost = useCallback(() => {
    engine.current?.stop();
    setPlaying(null);
    dispatch({ type: "clearTable" });
    setTableMsg({ bad: true, text: t("tablet.tableLost") });
    setGear(true);
    toast.error(t("tablet.tableLost"));
  }, [t]);

  const loadSetup = useCallback(async () => {
    const a = authRef.current;
    if (!a) return null;
    try {
      const s = await setupFn({ data: a });
      if (!s.held) {
        tableLost();
        return null;
      }
      setSetup(s);
      setSafety(s.safetyColor);
      return s;
    } catch (e) {
      unpairedCheck(e);
      return null;
    }
  }, [setupFn, unpairedCheck, tableLost]);

  // Keeps the table held while this tablet is on.
  useEffect(() => {
    if (!table) return;
    const timer = setInterval(() => void loadSetup(), 4 * 60_000);
    return () => clearInterval(timer);
  }, [table, loadSetup]);

  // Songs of SHOW/FUEGO for this table: download once, then play from the device.
  useEffect(() => {
    let alive = true;
    setSetup(null);
    localUrls.current = {};
    setTracks({ show: "none", fuego: "none" });
    if (!table) return;
    void (async () => {
      const s = await loadSetup();
      if (!s || !alive) return;
      for (const id of ["show", "fuego"] as const) {
        const m = s.music[id];
        if (!m) continue;
        try {
          if (!(await hasTrack(m.path))) {
            if (alive) setTracks((p) => ({ ...p, [id]: "downloading" }));
            const res = await fetch(m.url);
            if (!res.ok) throw new Error("download_failed");
            await saveTrack(m.path, await res.blob());
          }
          const url = await localTrackUrl(m.path);
          if (!alive) return;
          if (url) localUrls.current[id] = url;
          setTracks((p) => ({ ...p, [id]: url ? "ready" : "online" }));
        } catch {
          if (alive) setTracks((p) => ({ ...p, [id]: "online" }));
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [table, loadSetup]);

  const playAudio = useCallback(
    async (id: MusicActionId): Promise<AudioStatus> => {
      const eng = engine.current;
      const m = setup?.music[id];
      if (!eng || !m) return "no_track";
      await unlocking.current;
      // Not on the device: ask for a fresh short-lived link instead of a stale one.
      const url = localUrls.current[id] ?? (await loadSetup())?.music[id]?.url;
      if (!url) return "error";
      eng.stop();
      const r = await eng.play({ url, seconds: m.seconds, onEnd: () => setPlaying(null) });
      if (r === "started") {
        setPlaying(id);
        return "started";
      }
      return r === "blocked" ? "blocked" : "error";
    },
    [setup, loadSetup],
  );

  const sendLights = useCallback(
    async (effect: LightEffect): Promise<LightStatus> => {
      const a = authRef.current;
      if (!a) return "none";
      const r = await lightsFn({ data: { ...a, effect } });
      if (r.status === "partial") toast.warning(t("tablet.lightsPartial"));
      else if (r.quota) toast.warning(t("tablet.lightsQuota"));
      if (r.status === "not_owner") tableLost();
      return r.status;
    },
    [lightsFn, t, tableLost],
  );

  /* ------------------------------------------------------------ table */
  async function pickTable(n: number) {
    if (tableBusy !== null || n === table) return;
    if (table) {
      setTableMsg({ bad: true, text: t("tablet.deselectFirst", { table }) });
      return;
    }
    setTableBusy(n);
    setTableMsg(null);
    try {
      const r = await claimFn({
        data: { screenId: session.screenId, token: session.token, table: n },
      });
      if (r.status === "connected") {
        setSafety(r.safetyColor);
        dispatch({ type: "selectTable", table: n });
        const note =
          r.lights === "not_configured"
            ? t("tablet.connectedNoLights")
            : r.lights === "demo"
              ? t("tablet.lightsDemo")
              : r.originalSaved
                ? t("tablet.originalSaved")
                : t("tablet.originalNotSaved");
        const warning = r.lights === "partial" ? ` ${t("tablet.lightsPartial")}` : "";
        setTableMsg({ bad: false, text: `${t("tablet.connected", { table: n })}${warning} ${note}` });
      } else if (r.status === "conflict") {
        setTableMsg({ bad: true, text: t("tablet.conflict", { table: n }) });
      } else if (r.status === "has_other") {
        setTableMsg({ bad: true, text: t("tablet.hasOther", { table: r.table }) });
      } else {
        setTableMsg({
          bad: true,
          text: `${t("tablet.connectFailed", { table: n })}${r.quota ? ` ${t("tablet.lightsQuota")}` : ""}`,
        });
      }
    } catch (e) {
      if (!unpairedCheck(e)) setTableMsg({ bad: true, text: t("tablet.connectError") });
    } finally {
      setTableBusy(null);
    }
  }

  /** RESTORE puts the lights back and keeps the table; DESELECT also frees the table. */
  async function restoreTable(keep: boolean) {
    const a = authRef.current;
    if (!a || tableBusy !== null) return;
    setTableBusy("release");
    setTableMsg(null);
    try {
      const r = await (keep ? restoreFn : releaseFn)({ data: a });
      if (r.status === "released" || r.status === "restored") {
        if (r.status === "released") {
          engine.current?.stop();
          setPlaying(null);
          dispatch({ type: "clearTable" });
        }
        setTableMsg({
          bad: r.restored === "partial" || r.restored === "failed",
          text: `${r.status === "released" ? t("tablet.released", { table: a.table }) : ""} ${
            r.restored === "partial"
              ? t("tablet.restoredPartial")
              : r.restored === "failed"
                ? t("tablet.restoredFailed")
                : r.restored === "original"
                  ? t("tablet.restoredOriginal")
                  : r.restored === "white"
                    ? t("tablet.restoredWhite")
                    : r.restored === "not_configured"
                      ? t("tablet.restoredNone")
                      : ""
          }`.trim(),
        });
      } else if (r.status === "not_owner") {
        tableLost();
      } else {
        // The lights did not go back: the table stays selected.
        setTableMsg({
          bad: true,
          text: `${t("tablet.restoreFailed", { table: a.table })}${"quota" in r && r.quota ? ` ${t("tablet.lightsQuota")}` : ""}`,
        });
      }
    } catch (e) {
      if (!unpairedCheck(e))
        setTableMsg({ bad: true, text: t("tablet.restoreFailed", { table: a.table }) });
    } finally {
      setTableBusy(null);
    }
  }

  const safetyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function pickSafety(color: string, wait = 0) {
    const a = authRef.current;
    if (!a || !isHexColor(color)) return;
    setSafety(color);
    if (safetyTimer.current) clearTimeout(safetyTimer.current);
    // The colour wheel reports every step while it moves: save only where it stops.
    safetyTimer.current = setTimeout(() => {
      void safetyFn({ data: { ...a, color } })
        .then((r) => {
          if (r.status === "not_owner") tableLost();
          else setTableMsg({ bad: false, text: t("tablet.safetySaved", { table: a.table }) });
        })
        .catch(() => setTableMsg({ bad: true, text: t("tablet.safetyError") }));
    }, wait);
  }

  /* ---------------------------------------------------------- actions */
  const callKey = useRef<string>("");
  const fire = useCallback(
    async (id: TabletActionId) => {
      if (!authRef.current) {
        setGear(true);
        return;
      }
      if (id === "free1" || id === "free2") {
        toast(t("tablet.freeInfo"));
        return;
      }
      if (id === "call") {
        dispatch({ type: "call" });
        callKey.current = crypto.randomUUID();
        try {
          const r = await pressFn({
            data: { ...authRef.current, kind: "call", key: callKey.current },
          });
          if (r.result === "not_owner") tableLost();
        } catch {
          dispatch({ type: "attended" });
          toast.error(t("tablet.callError"));
        }
        return;
      }
      if (id === "reset") {
        engine.current?.stop();
        setPlaying(null);
        dispatch({ type: "reset" });
      }
      const r = await runAction("tablet", id, { lights: sendLights, audio: playAudio });
      setLightNote(r.lights);
      if (r.lights === "failed") toast.error(t("tablet.lightsFailed"));
      if (r.audio === "blocked") toast.warning(t("tablet.audioBlocked"));
      if (r.audio === "error") toast.error(t("tablet.audioError"));
    },
    [pressFn, sendLights, playAudio, t, tableLost],
  );

  /** TURN GRILL ON: the lights leave the safety colour and go back to their normal light. */
  async function grillOn() {
    const a = authRef.current;
    if (!a) return;
    const lights = await grillLights(() => restoreFn({ data: a }));
    setLightNote(lights === "failed" ? null : lights);
    if (lights === "not_owner") tableLost();
    else if (lights === "partial") toast.warning(t("tablet.lightsPartial"));
    else if (lights === "failed") toast.error(t("tablet.grillLightsFailed"));
  }

  const attending = useRef(false);
  async function confirmAttended() {
    const a = authRef.current;
    if (!a || attending.current) return;
    attending.current = true;
    try {
      const r = await pressFn({ data: { ...a, kind: "attend", key: crypto.randomUUID() } });
      if (r.result === "not_owner") return tableLost();
      if (r.lightWarning) toast.warning(t("live.lightWarning"));
      dispatch({ type: "attended" });
    } catch {
      toast.error(t("tablet.attendError"));
    } finally {
      attending.current = false;
    }
  }

  /* ------------------------------------------- press / hold / drag */
  const gesture = useRef<{
    id: TabletActionId;
    x: number;
    y: number;
    mode: "press" | "drag" | "held";
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const [pressing, setPressing] = useState<TabletActionId | null>(null);
  const [dragging, setDragging] = useState<TabletActionId | null>(null);
  const [dropOn, setDropOn] = useState<TabletActionId | null>(null);

  function endGesture() {
    if (gesture.current) clearTimeout(gesture.current.timer);
    gesture.current = null;
    setPressing(null);
    setDragging(null);
    setDropOn(null);
  }
  function slotAt(x: number, y: number): TabletActionId | null {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-tablet-button]");
    return (el?.dataset["tabletButton"] as TabletActionId | undefined) ?? null;
  }
  function onDown(e: ReactPointerEvent<HTMLButtonElement>, id: TabletActionId) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    endGesture();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* not supported */
    }
    const timer = setTimeout(() => {
      // Held 4 s: open this button's settings; its action is not fired.
      if (gesture.current?.mode === "press") {
        gesture.current.mode = "held";
        setPressing(null);
        setEditing(id);
      }
    }, HOLD_MS);
    gesture.current = { id, x: e.clientX, y: e.clientY, mode: "press", timer };
    setPressing(id);
  }
  function onMove(e: ReactPointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    if (!g || g.mode === "held") return;
    if (g.mode === "press" && Math.hypot(e.clientX - g.x, e.clientY - g.y) > DRAG_PX) {
      g.mode = "drag";
      clearTimeout(g.timer);
      setPressing(null);
      setDragging(g.id);
    }
    if (g.mode === "drag") setDropOn(slotAt(e.clientX, e.clientY));
  }
  function onUp(e: ReactPointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    endGesture();
    if (!g) return;
    if (g.mode === "press") void fire(g.id);
    else if (g.mode === "drag") {
      const onto = slotAt(e.clientX, e.clientY);
      if (onto && onto !== g.id) dispatch({ type: "move", id: g.id, onto });
    }
  }

  const label = (id: TabletActionId) => buttonLabel(t, id, cfg.labels[id]);
  const callTexts = callScreenTexts(t, table);

  const lightsLine = !setup
    ? null
    : setup.environment !== "production"
      ? t("tablet.lightsDemo")
      : setup.lightsDirect
        ? t("tablet.lightsDirect")
        : t("tablet.lightsFallback");

  const status = (
    <p className="pointer-events-none truncate text-base font-semibold" data-testid="tablet-status">
      {table ? t("tablet.table", { table }) : t("tablet.noTable")} · {t("tablet.origin")}
      {playing ? ` · ♪ ${label(playing)}` : ""}
    </p>
  );
  const gearButton = (
    <button
      type="button"
      aria-label={t("tablet.settings")}
      onClick={() => setGear(true)}
      className="flex size-14 shrink-0 items-center justify-center rounded-full bg-black/40 text-white"
    >
      <Settings className="size-8" aria-hidden />
    </button>
  );

  return (
    <main className={cn(FULL, "bg-black text-white")}>
      {cfg.phase === "grill" && (
        <div className="absolute inset-0 bg-red-600">
          <button
            type="button"
            data-testid="grill"
            onClick={() => {
              // This first touch is the browser's audio unlock.
              unlocking.current ??= engine.current?.unlock() ?? null;
              void document.documentElement.requestFullscreen?.().catch(() => undefined);
              dispatch({ type: "grillOn" });
              if (!table) setGear(true);
              else void grillOn();
            }}
            className="flex size-full touch-manipulation flex-col items-center justify-center gap-6 bg-red-600 p-8 text-white"
          >
            <span className="pointer-events-none font-display text-[clamp(3rem,11vw,9rem)] font-black uppercase leading-none">
              {t("tablet.grill")}
            </span>
            <span className="pointer-events-none text-[clamp(1rem,2.4vw,1.75rem)] font-semibold opacity-90">
              {t("tablet.grillHint")}
            </span>
          </button>
          <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-3 p-3">
            {status}
            {gearButton}
          </div>
        </div>
      )}

      {cfg.phase === "calling" && (
        <button
          type="button"
          data-testid="calling"
          onClick={() => void confirmAttended()}
          className="absolute inset-0 flex touch-manipulation flex-col items-center justify-center gap-6 bg-red-600 p-8 text-white"
        >
          <span className="pointer-events-none font-display text-[clamp(3rem,10vw,8rem)] font-black uppercase leading-none">
            {callTexts.title}
          </span>
          <span className="pointer-events-none text-[clamp(1.1rem,2.6vw,2rem)] font-semibold">
            {callTexts.hint}
          </span>
        </button>
      )}

      {cfg.phase === "panel" && (
        <div className="flex size-full flex-col">
          <header className="flex items-center justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              {status}
              {lightsLine && (
                <p className="truncate text-sm text-white/70" data-testid="tablet-lights">
                  {lightNote === "partial" ? t("tablet.lightsPartial") : lightNote === "failed" ? t("tablet.lightsFailed") : lightsLine}
                </p>
              )}
            </div>
            {gearButton}
          </header>
          <div className="grid min-h-0 flex-1 grid-cols-3 grid-rows-2 gap-3 p-3 pt-0">
            {cfg.order.map((id) => (
              <button
                key={id}
                type="button"
                data-tablet-button={id}
                data-color={cfg.colors[id]}
                onPointerDown={(e) => onDown(e, id)}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={endGesture}
                onContextMenu={(e) => e.preventDefault()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void fire(id);
                  }
                }}
                style={{ backgroundColor: COLORS[cfg.colors[id]] }}
                className={cn(
                  "relative flex touch-none items-center justify-center overflow-hidden rounded-3xl p-3 text-white shadow-lg transition-transform",
                  pressing === id && "scale-[0.97]",
                  dragging === id && "z-10 scale-95 opacity-60",
                  dropOn === id && dragging !== id && "ring-8 ring-white",
                )}
              >
                <span className="pointer-events-none text-balance text-center font-display text-[clamp(1.5rem,4.6vw,4.5rem)] font-black uppercase leading-tight">
                  {label(id)}
                </span>
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-3 origin-left bg-white/80"
                  style={{
                    transform: pressing === id ? "scaleX(1)" : "scaleX(0)",
                    transition: pressing === id ? `transform ${HOLD_MS}ms linear` : "none",
                  }}
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {editing && (
        <Sheet
          title={t("tablet.buttonSettings", { name: label(editing) })}
          onClose={() => setEditing(null)}
          closeLabel={t("tablet.close")}
        >
          <label className="text-lg font-semibold" htmlFor="tablet-button-label">
            {t("tablet.label")}
          </label>
          <input
            id="tablet-button-label"
            value={cfg.labels[editing]}
            maxLength={LABEL_MAX}
            placeholder={builtInLabel(t, editing)}
            autoComplete="off"
            onChange={(e) => dispatch({ type: "setLabel", id: editing, label: e.target.value })}
            className="h-14 rounded-xl border-2 border-white/30 bg-white px-4 text-2xl font-bold uppercase text-black"
          />
          <p className="text-lg font-semibold">{t("tablet.position")}</p>
          <div className="grid grid-cols-6 gap-2">
            {cfg.order.map((other, i) => (
              <button
                key={other}
                type="button"
                data-pos={i + 1}
                aria-label={t("tablet.positionN", { n: i + 1 })}
                aria-pressed={other === editing}
                onClick={() => {
                  if (other !== editing) dispatch({ type: "move", id: editing, onto: other });
                }}
                className={cn(
                  "h-14 rounded-xl border-4 text-2xl font-black",
                  other === editing ? "border-white bg-emerald-600" : "border-white/20 bg-white/10",
                )}
              >
                {i + 1}
              </button>
            ))}
          </div>
          <p className="text-lg font-semibold">{t("tablet.color")}</p>
          <div className="grid grid-cols-4 gap-3">
            {(Object.keys(COLORS) as ColorName[]).map((c) => (
              <button
                key={c}
                type="button"
                aria-label={t(`tablet.colorNames.${c}`)}
                aria-pressed={cfg.colors[editing] === c}
                data-swatch={c}
                onClick={() => dispatch({ type: "setColor", id: editing, color: c })}
                style={{ backgroundColor: COLORS[c] }}
                className={cn(
                  "h-20 rounded-2xl border-4",
                  cfg.colors[editing] === c ? "border-white" : "border-transparent",
                )}
              />
            ))}
          </div>
        </Sheet>
      )}

      {gear && (
        <Sheet
          title={t("tablet.settings")}
          onClose={() => setGear(false)}
          closeLabel={t("tablet.close")}
        >
          <p className="text-lg font-semibold">
            {table ? t("tablet.tableNow", { table }) : t("tablet.chooseTable")}
          </p>
          <div className="grid grid-cols-3 gap-3">
            {TABLET_TABLES.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={table === n}
                disabled={tableBusy !== null}
                onClick={() => void pickTable(n)}
                className={cn(
                  "h-20 rounded-2xl border-4 text-3xl font-black disabled:opacity-50",
                  table === n ? "border-white bg-emerald-600" : "border-white/20 bg-white/10",
                )}
              >
                {tableBusy === n ? "…" : n}
              </button>
            ))}
          </div>
          {tableBusy !== null && (
            <p role="status" className="text-lg font-semibold">
              {t(tableBusy === "release" ? "tablet.restoring" : "tablet.connecting")}
            </p>
          )}
          {tableMsg && (
            <p
              role={tableMsg.bad ? "alert" : "status"}
              data-testid="table-msg"
              data-bad={tableMsg.bad}
              className={cn(
                "rounded-xl p-3 text-lg font-semibold",
                tableMsg.bad ? "bg-red-700" : "bg-emerald-700",
              )}
            >
              {tableMsg.text}
            </p>
          )}
          {table && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  data-testid="restore"
                  disabled={tableBusy !== null}
                  onClick={() => void restoreTable(true)}
                  className="h-16 rounded-2xl border-4 border-white/40 bg-white/10 px-2 text-xl font-bold uppercase disabled:opacity-50"
                >
                  {t("tablet.restore")}
                </button>
                <button
                  type="button"
                  data-testid="deselect"
                  disabled={tableBusy !== null}
                  onClick={() => void restoreTable(false)}
                  className="h-16 rounded-2xl border-4 border-white/40 bg-white/10 px-2 text-xl font-bold uppercase disabled:opacity-50"
                >
                  {t("tablet.deselect")}
                </button>
              </div>
              <p className="text-sm text-white/70">{t("tablet.deselectHint")}</p>
              <p className="text-lg font-semibold">{t("tablet.safetyColor", { table })}</p>
              <p className="text-sm text-white/70">{t("tablet.safetyHint")}</p>
              <div className="grid grid-cols-4 gap-3">
                {SAFETY_PRESETS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    data-safety={hex}
                    aria-label={t("tablet.safetyPreset", { color: hex })}
                    aria-pressed={safety === hex}
                    onClick={() => pickSafety(hex)}
                    style={{ backgroundColor: hex }}
                    className={cn(
                      "h-16 rounded-2xl border-4",
                      safety === hex ? "border-white" : "border-transparent",
                    )}
                  />
                ))}
              </div>
              <label className="flex items-center gap-3 text-base font-semibold">
                <input
                  type="color"
                  value={safety}
                  data-testid="safety-custom"
                  onChange={(e) => pickSafety(e.target.value.toLowerCase(), 600)}
                  className="h-14 w-20 rounded-lg border-2 border-white/40 bg-transparent"
                />
                {t("tablet.safetyCustom")}
              </label>
            </>
          )}
          {lightsLine && <p className="text-base text-white/80">{lightsLine}</p>}
          {setup &&
            (["show", "fuego"] as const).map((id) => (
              <p key={id} className="truncate text-base text-white/80">
                ♪ {label(id)}:{" "}
                {setup.music[id]
                  ? `${setup.music[id]!.name} · ${setup.music[id]!.seconds} s · ${t(
                      tracks[id] === "ready"
                        ? "tablet.audioReady"
                        : tracks[id] === "downloading"
                          ? "tablet.audioDownloading"
                          : "tablet.audioOnline",
                    )}`
                  : t("tablet.audioNone")}
              </p>
            ))}
          <p className="text-sm text-white/60">{t("tablet.holdHint")}</p>
          <div className="flex items-center justify-between gap-3" data-testid="tablet-language">
            <p className="text-lg font-semibold">{t("common.language")}</p>
            {/* Messages already on screen were written in the old language: drop them. */}
            <LanguageSwitcher size="large" onChange={() => setTableMsg(null)} />
          </div>
        </Sheet>
      )}
    </main>
  );
}

function Sheet({
  title,
  closeLabel,
  onClose,
  children,
}: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="absolute inset-0 z-20 flex touch-auto items-center justify-center overflow-y-auto bg-black/80 p-4"
    >
      <div className="flex w-full max-w-xl flex-col gap-4 rounded-3xl bg-neutral-900 p-6 text-white">
        <h2 className="font-display text-3xl font-bold uppercase">{title}</h2>
        {children}
        <button
          type="button"
          data-testid="sheet-close"
          onClick={onClose}
          className="h-16 rounded-2xl bg-white text-2xl font-bold text-black"
        >
          {closeLabel}
        </button>
      </div>
    </div>
  );
}

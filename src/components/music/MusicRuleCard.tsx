import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/i18n";
import type {
  MusicAdminApi,
  MusicAdminState,
  MusicRule,
  MusicScreen,
  RuleDraft,
} from "@/modules/music/admin-api";
import {
  createMusicUpload,
  deleteMusicRule,
  deleteMusicTrack,
  finalizeMusicUpload,
  getMusicAdmin,
  getMusicPreviewUrl,
  saveMusicRule,
} from "@/modules/music/admin.functions";
import { ShowEngine } from "@/modules/music/engine";
import { BUTTONS, GESTURES } from "@/modules/music/targets";
import { checkUploadMeta, musicRuleSchema, parseSeconds, slotTaken } from "@/modules/music/validation";

const HEARTBEAT_STALE_MS = 2 * 60 * 1000;

export function probeDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const a = new Audio();
    a.preload = "metadata";
    a.onloadedmetadata = () => resolve(Number.isFinite(a.duration) ? a.duration : null);
    a.onerror = () => resolve(null);
    a.src = url;
  });
}

function putWithProgress(url: string, file: File, onPct: (n: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.upload.onprogress = (e) =>
      e.lengthComputable && onPct(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => resolve(false);
    const fd = new FormData();
    fd.append("cacheControl", "3600");
    fd.append("", file);
    xhr.send(fd);
  });
}

/** Real API: admin-checked server functions, private bucket, signed links. */
function useServerMusicApi(): MusicAdminApi {
  const load = useServerFn(getMusicAdmin);
  const mkUpload = useServerFn(createMusicUpload);
  const finalize = useServerFn(finalizeMusicUpload);
  const save = useServerFn(saveMusicRule);
  const delRule = useServerFn(deleteMusicRule);
  const delTrack = useServerFn(deleteMusicTrack);
  const preview = useServerFn(getMusicPreviewUrl);
  return useMemo(
    () => ({
      load: () => load(),
      async upload(file, durationSeconds, onPct) {
        const u = await mkUpload({ data: { fileName: file.name, size: file.size } });
        if (!u.ok) return u;
        if (!(await putWithProgress(u.uploadUrl, file, onPct)))
          return { ok: false as const, error: "upload" };
        return finalize({ data: { path: u.path, fileName: file.name, durationSeconds } });
      },
      previewUrl: async (trackId) => (await preview({ data: { trackId } })).url,
      saveRule: (rule) => save({ data: rule as never }),
      removeRule: (id) => delRule({ data: { id } }),
      removeTrack: (id) => delTrack({ data: { id } }),
    }),
    [load, mkUpload, finalize, save, delRule, delTrack, preview],
  );
}

const EMPTY: RuleDraft = {
  id: null,
  enabled: false,
  tableNumber: null,
  button: 1,
  gesture: "double_click",
  trackId: null,
  durationSeconds: 20,
  screenId: null,
};

export function MusicRuleCard({ api: injected }: { api?: MusicAdminApi } = {}) {
  const serverApi = useServerMusicApi();
  const api = injected ?? serverApi;
  return <MusicLibrary api={api} />;
}

function MusicLibrary({ api }: { api: MusicAdminApi }) {
  const { t } = useI18n();
  const [state, setState] = useState<MusicAdminState | null>(null);
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [secondsRaw, setSecondsRaw] = useState("20");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pct, setPct] = useState<number | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const engine = useRef<ShowEngine | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const reload = () =>
    api
      .load()
      .then(setState)
      .catch(() => setState({ available: false, reason: "error" }));
  useEffect(() => {
    void reload();
    return () => engine.current?.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ok = state?.available === true ? state : null;
  const off = !ok || busy;
  const trackName = (id: string | null) => ok?.tracks.find((x) => x.id === id)?.fileName ?? "—";
  const screenName = (id: string | null) => ok?.screens.find((x) => x.id === id)?.name ?? "—";

  async function onFile(file: File) {
    setUploadErr(null);
    const meta = checkUploadMeta(file.name, file.size);
    if (meta !== "ok") return setUploadErr(meta);
    const local = URL.createObjectURL(file);
    const seconds = await probeDuration(local);
    URL.revokeObjectURL(local);
    setPct(0);
    try {
      const r = await api.upload(file, seconds, setPct);
      if (!r.ok) throw new Error(r.error);
      await reload();
    } catch (e) {
      const m = e instanceof Error ? e.message : "upload";
      setUploadErr(["not_mp3", "too_big", "empty"].includes(m) ? m : "upload");
    } finally {
      setPct(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function togglePreview(key: string, trackId: string, seconds: number) {
    engine.current ??= new ShowEngine();
    if (playing) {
      const was = playing;
      engine.current.stop();
      if (was === key) return;
    }
    const url = await api.previewUrl(trackId).catch(() => null);
    if (!url) {
      toast.error(t("music.err_preview"));
      return;
    }
    const r = await engine.current.play({ url, seconds, onEnd: () => setPlaying(null) });
    if (r === "started") setPlaying(key);
    else toast.error(t("music.err_preview"));
  }

  function startEdit(r: MusicRule | null) {
    const d = r ? { ...r } : { ...EMPTY };
    setDraft(d);
    setSecondsRaw(String(d.durationSeconds ?? ""));
    setErrors({});
  }

  function validate(d: RuleDraft) {
    const r = musicRuleSchema.safeParse(d);
    const errs: Record<string, string> = {};
    if (!r.success) for (const i of r.error.issues) errs[String(i.path[0])] ??= i.message;
    if (
      ok &&
      d.tableNumber !== null &&
      d.button !== null &&
      d.gesture !== null &&
      slotTaken(ok.rules, {
        id: d.id,
        tableNumber: d.tableNumber,
        button: d.button,
        gesture: d.gesture,
      })
    )
      errs["button"] ??= "slot_taken";
    setErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function saveRule(d: RuleDraft, closeEditor: boolean) {
    if (!validate(d)) return false;
    setBusy(true);
    try {
      const r = await api.saveRule(d);
      if (!r.ok) {
        setErrors({ form: r.error });
        toast.error(t(`music.err_${r.error}` as never));
        return false;
      }
      toast.success(t("music.saved"));
      if (closeEditor) setDraft(null);
      await reload();
      return true;
    } catch {
      toast.error(t("music.err_save"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function remove(kind: "rule" | "track", id: string) {
    if (kind === "rule" && !window.confirm(t("music.confirmRemove"))) return;
    setBusy(true);
    try {
      const r = kind === "rule" ? await api.removeRule(id) : await api.removeTrack(id);
      if (!r.ok) toast.error(t(`music.err_${r.error}` as never));
      else toast.success(t("music.removed"));
      await reload();
    } finally {
      setBusy(false);
    }
  }

  function screenLabel(s: MusicScreen) {
    const stale =
      !s.lastSeenAt || Date.now() - new Date(s.lastSeenAt).getTime() > HEARTBEAT_STALE_MS;
    const audio = s.audioState ? t(`music.audio_${s.audioState}` as never) : t("music.audio_locked");
    return `${s.name} — ${stale ? t("music.disconnected") : audio}`;
  }

  const input =
    "mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-foreground disabled:opacity-60";
  const btn = "rounded-md border border-border px-3 py-1.5 text-sm font-medium disabled:opacity-50";
  const err = (k: string) =>
    errors[k] && (
      <p className="mt-1 text-sm text-destructive">{t(`music.err_${errors[k]}` as never)}</p>
    );

  return (
    <section className="rounded-xl border border-border bg-card p-5 lg:col-span-2">
      <h2 className="mb-2 font-display text-xl font-semibold uppercase tracking-wide">
        {t("music.title")}
      </h2>
      <p className="mb-4 text-sm text-muted-foreground">{t("music.intro")}</p>
      {state && !ok && (
        <p className="mb-4 rounded-md border border-border bg-muted p-3 text-sm" role="status">
          {t("music.unavailable")}
        </p>
      )}

      {/* Library */}
      <div className="mb-6" aria-label={t("music.library")} role="region">
        <div className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <div className="min-w-0">
            <h3 className="font-semibold">{t("music.library")}</h3>
            <p className="text-xs text-muted-foreground">{t("music.libraryHelp")}</p>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".mp3,audio/mpeg"
            className="hidden"
            data-testid="music-file"
            onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])}
          />
          <button
            type="button"
            disabled={off || pct !== null}
            onClick={() => fileRef.current?.click()}
            className="shrink-0 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {t("music.upload")}
          </button>
        </div>
        {pct !== null && (
          <div className="mb-2">
            <Progress value={pct} />
            <span className="text-xs text-muted-foreground">
              {t("music.uploading", { pct: String(pct) })}
            </span>
          </div>
        )}
        {uploadErr && (
          <p className="mb-2 text-sm text-destructive">{t(`music.err_${uploadErr}` as never)}</p>
        )}
        <ul className="divide-y divide-border rounded-md border border-border">
          {ok && ok.tracks.length === 0 && (
            <li className="p-3 text-sm text-muted-foreground">{t("music.noTracks")}</li>
          )}
          {ok?.tracks.map((tr) => (
            <li
              key={tr.id}
              data-testid="music-track"
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 p-3 sm:flex"
            >
              <div className="min-w-0 sm:flex-1">
                <p className="truncate font-medium">{tr.fileName}</p>
                <p className="text-xs text-muted-foreground">
                  {tr.durationSeconds
                    ? t("music.seconds", { s: String(Math.round(tr.durationSeconds)) })
                    : t("music.unknownLength")}
                  {tr.inUse > 0 && <> · {t("music.inUse", { n: String(tr.inUse) })}</>}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  className={btn}
                  onClick={() =>
                    void togglePreview(`t:${tr.id}`, tr.id, Math.ceil(tr.durationSeconds ?? 3600))
                  }
                >
                  {playing === `t:${tr.id}` ? t("music.stop") : t("music.listen")}
                </button>
                <button
                  type="button"
                  className={btn}
                  disabled={off || tr.inUse > 0}
                  title={tr.inUse > 0 ? t("music.trackInUse") : undefined}
                  onClick={() => void remove("track", tr.id)}
                >
                  {t("music.removeTrack")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* Rules */}
      <div role="region" aria-label={t("music.rules")}>
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="font-semibold">{t("music.rules")}</h3>
          <button
            type="button"
            className={btn}
            disabled={off || draft !== null}
            onClick={() => startEdit(null)}
          >
            {t("music.addRule")}
          </button>
        </div>
        <ul className="divide-y divide-border rounded-md border border-border">
          {ok && ok.rules.length === 0 && (
            <li className="p-3 text-sm text-muted-foreground">{t("music.noRules")}</li>
          )}
          {ok?.rules.map((r) => (
            <li
              key={r.id}
              data-testid="music-rule"
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 p-3 sm:flex"
            >
              <div className="min-w-0 text-sm sm:flex-1">
                <p className="font-medium">
                  {t("music.tableN", { n: String(r.tableNumber) })} ·{" "}
                  {t(`music.button${r.button}` as never)} · {t(`music.${r.gesture}` as never)}
                </p>
                <p className="truncate text-muted-foreground">
                  {trackName(r.trackId)} · {t("music.seconds", { s: String(r.durationSeconds) })}{" "}
                  · {screenName(r.screenId)}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <Switch
                    checked={r.enabled}
                    disabled={off}
                    aria-label={t("music.enabled")}
                    onCheckedChange={(v) => void saveRule({ ...r, enabled: v }, false)}
                  />
                  {r.enabled ? t("music.enabled") : t("music.disabled")}
                </label>
                <button type="button" className={btn} disabled={off} onClick={() => startEdit(r)}>
                  {t("music.editRule")}
                </button>
                <button
                  type="button"
                  className={btn}
                  disabled={off}
                  onClick={() => void remove("rule", r.id)}
                >
                  {t("music.removeRule")}
                </button>
              </div>
            </li>
          ))}
        </ul>

        {draft && ok && (
          <form
            className="mt-4 grid gap-4 rounded-md border border-primary/50 p-4 md:grid-cols-2"
            aria-label={draft.id ? t("music.editRule") : t("music.addRule")}
            onSubmit={(e) => {
              e.preventDefault();
              void saveRule({ ...draft, durationSeconds: parseSeconds(secondsRaw) }, true);
            }}
          >
            <label className="block text-sm font-medium">
              {t("music.table")}
              <select
                className={input}
                aria-label={t("music.table")}
                value={draft.tableNumber ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, tableNumber: e.target.value ? Number(e.target.value) : null })
                }
              >
                <option value="">{t("music.chooseTable")}</option>
                {ok.tables.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              {err("tableNumber")}
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-medium">
                {t("music.button")}
                <select
                  className={input}
                  aria-label={t("music.button")}
                  value={draft.button ?? ""}
                  title={t("music.buttonHelp")}
                  onChange={(e) => setDraft({ ...draft, button: Number(e.target.value) })}
                >
                  {BUTTONS.map((b) => (
                    <option key={b} value={b}>
                      {t(`music.button${b}` as never)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-medium">
                {t("music.gesture")}
                <select
                  className={input}
                  aria-label={t("music.gesture")}
                  value={draft.gesture ?? ""}
                  title={t("music.buttonHelp")}
                  onChange={(e) =>
                    setDraft({ ...draft, gesture: e.target.value as RuleDraft["gesture"] })
                  }
                >
                  {GESTURES.map((g) => (
                    <option key={g} value={g}>
                      {t(`music.${g}` as never)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="col-span-2 text-xs text-muted-foreground">{t("music.buttonHelp")}</p>
              <div className="col-span-2">{err("button")}</div>
            </div>
            <label className="block text-sm font-medium">
              {t("music.song")}
              <select
                className={input}
                aria-label={t("music.song")}
                value={draft.trackId ?? ""}
                onChange={(e) => setDraft({ ...draft, trackId: e.target.value || null })}
              >
                <option value="">{t("music.chooseSong")}</option>
                {ok.tracks.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.fileName}
                  </option>
                ))}
              </select>
              {err("trackId")}
            </label>
            <label className="block text-sm font-medium">
              {t("music.duration")}
              <input
                className={input}
                inputMode="numeric"
                aria-label={t("music.duration")}
                value={secondsRaw}
                onChange={(e) => setSecondsRaw(e.target.value)}
              />
              <span className="mt-1 block text-xs text-muted-foreground">
                {t("music.durationHelp")}
              </span>
              {err("durationSeconds")}
            </label>
            <label className="block text-sm font-medium">
              {t("music.player")}
              <select
                className={input}
                aria-label={t("music.player")}
                value={draft.screenId ?? ""}
                onChange={(e) => setDraft({ ...draft, screenId: e.target.value || null })}
              >
                <option value="">{t("music.choosePlayer")}</option>
                {ok.screens.map((s) => (
                  <option key={s.id} value={s.id}>
                    {screenLabel(s)}
                  </option>
                ))}
              </select>
              {err("screenId")}
            </label>
            <label className="flex items-center gap-2 self-end text-sm font-medium">
              <Switch
                checked={draft.enabled}
                aria-label={t("music.enabled")}
                onCheckedChange={(v) => setDraft({ ...draft, enabled: v })}
              />
              {t("music.enabled")}
            </label>
            <div className="flex flex-wrap gap-2 md:col-span-2">
              <button
                type="button"
                className={btn}
                disabled={!draft.trackId || !parseSeconds(secondsRaw)}
                onClick={() =>
                  draft.trackId &&
                  void togglePreview("draft", draft.trackId, parseSeconds(secondsRaw) ?? 1)
                }
              >
                {playing === "draft" ? t("music.stop") : t("music.listen")}
              </button>
              <button type="button" className={`${btn} ml-auto`} onClick={() => setDraft(null)}>
                {t("music.cancel")}
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-primary px-5 py-2 font-semibold text-primary-foreground disabled:opacity-60"
              >
                {busy ? t("common.saving") : t("music.save")}
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}

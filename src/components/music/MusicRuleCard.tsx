import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/i18n";
import {
  createMusicUpload,
  finalizeMusicUpload,
  getMusicAdmin,
  getMusicPreviewUrl,
  saveMusicRule,
} from "@/modules/music/admin.functions";
import { ShowEngine } from "@/modules/music/engine";
import { checkUploadMeta, musicRuleSchema, parseSeconds } from "@/modules/music/validation";

type Admin = Awaited<ReturnType<typeof getMusicAdmin>>;
type Screens = Extract<Admin, { available: true }>["screens"];
const HEARTBEAT_STALE_MS = 2 * 60 * 1000;

function probeDuration(url: string): Promise<number | null> {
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

export function MusicRuleCard() {
  const { t } = useI18n();
  const load = useServerFn(getMusicAdmin);
  const mkUpload = useServerFn(createMusicUpload);
  const finalize = useServerFn(finalizeMusicUpload);
  const save = useServerFn(saveMusicRule);
  const previewUrl = useServerFn(getMusicPreviewUrl);

  const [admin, setAdmin] = useState<Admin | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [table, setTable] = useState<number | null>(null);
  const [secondsRaw, setSecondsRaw] = useState("20");
  const [screenId, setScreenId] = useState<string | null>(null);
  const [track, setTrack] = useState<{ path: string; name: string; seconds: number | null } | null>(
    null,
  );
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const engine = useRef<ShowEngine | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    load()
      .then((a) => {
        setAdmin(a);
        if (a.available && a.rule) {
          setEnabled(a.rule.enabled);
          setTable(a.rule.table_number);
          setSecondsRaw(String(a.rule.duration_seconds));
          setScreenId(a.rule.target_screen_id);
          if (a.rule.track_path)
            setTrack({
              path: a.rule.track_path,
              name: a.rule.track_name ?? "",
              seconds: a.rule.track_duration_seconds,
            });
        }
      })
      .catch(() => setAdmin({ available: false, reason: "error" }));
    return () => engine.current?.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const available = admin?.available === true;
  const tables = available ? admin.tables : [];
  const screens: Screens = available ? admin.screens : [];

  function form() {
    return {
      enabled,
      trigger: "chef_button_double_click" as const,
      tableNumber: table,
      durationSeconds: parseSeconds(secondsRaw),
      screenId,
      trackPath: track?.path ?? null,
      trackName: track?.name ?? null,
      trackDurationSeconds: track?.seconds ? Math.round(track.seconds * 10) / 10 : null,
    };
  }
  function validate(f = form()) {
    const r = musicRuleSchema.safeParse(f);
    const errs: Record<string, string> = {};
    if (!r.success) for (const i of r.error.issues) errs[String(i.path[0])] ??= i.message;
    setErrors(errs);
    return r.success;
  }

  async function onFile(file: File) {
    setUploadErr(null);
    const meta = checkUploadMeta(file.name, file.size);
    if (meta !== "ok") return setUploadErr(meta);
    const local = URL.createObjectURL(file);
    const seconds = await probeDuration(local);
    setPct(0);
    try {
      const u = await mkUpload({ data: { fileName: file.name, size: file.size } });
      if (!u.ok) throw new Error(u.error);
      if (!(await putWithProgress(u.uploadUrl, file, setPct))) throw new Error("upload");
      const fin = await finalize({ data: { path: u.path } });
      if (!fin.ok) throw new Error(fin.error);
      setTrack({ path: u.path, name: file.name, seconds });
      setLocalUrl(local);
    } catch (e) {
      URL.revokeObjectURL(local);
      const m = e instanceof Error ? e.message : "upload";
      setUploadErr(["not_mp3", "too_big", "empty"].includes(m) ? m : "upload");
    } finally {
      setPct(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function togglePreview() {
    engine.current ??= new ShowEngine();
    if (previewing) return engine.current.stop();
    const secs = parseSeconds(secondsRaw);
    if (!secs || !track) return validate();
    const url =
      localUrl ??
      (await previewUrl({ data: { path: track.path } }).catch(() => ({ url: null }))).url;
    if (!url) return toast.error(t("music.err_preview"));
    const r = await engine.current.play({ url, seconds: secs, onEnd: () => setPreviewing(false) });
    if (r === "started") setPreviewing(true);
    else toast.error(t("music.err_preview"));
  }

  async function onSave() {
    const f = form();
    if (!validate(f)) return;
    setBusy(true);
    try {
      const r = await save({ data: f as never });
      if (!r.ok) {
        setErrors({ form: r.error });
        toast.error(t("music.err_save"));
        return;
      }
      const sc = screens.find((s) => s.id === screenId)?.name ?? "—";
      toast.success(
        enabled
          ? t("music.saved", {
              table: String(table),
              fn: t("music.triggerChef"),
              s: String(f.durationSeconds),
              screen: sc,
            })
          : t("music.savedOff"),
      );
    } catch {
      toast.error(t("music.err_save"));
    } finally {
      setBusy(false);
    }
  }

  function screenLabel(s: Screens[number]) {
    const stale =
      !s.lastSeenAt || Date.now() - new Date(s.lastSeenAt).getTime() > HEARTBEAT_STALE_MS;
    const audio = s.audioState
      ? t(`music.audio_${s.audioState}` as never)
      : t("music.audio_locked");
    return `${s.name} — ${stale ? t("music.disconnected") : audio}`;
  }

  const input =
    "mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-foreground disabled:opacity-60";
  const err = (k: string) =>
    errors[k] && (
      <p className="mt-1 text-sm text-destructive">{t(`music.err_${errors[k]}` as never)}</p>
    );
  const off = !available || busy;

  return (
    <section className="rounded-xl border border-border bg-card p-5 lg:col-span-2">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-display text-xl font-semibold uppercase tracking-wide">
          {t("music.title")}
        </h2>
        <label className="flex items-center gap-2 text-sm font-medium">
          {t("music.enabled")}
          <Switch
            checked={enabled}
            disabled={off}
            onCheckedChange={(v) => {
              setEnabled(v);
              if (v) validate({ ...form(), enabled: true });
            }}
          />
        </label>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">{t("music.intro")}</p>
      {admin && !available && (
        <p className="mb-4 rounded-md border border-border bg-muted p-3 text-sm" role="status">
          {t("music.unavailable")}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block text-sm font-medium">
          {t("music.trigger")}
          <select
            className={input}
            disabled={off}
            value="chef_button_double_click"
            onChange={() => undefined}
          >
            <option value="chef_button_double_click">{t("music.triggerChef")}</option>
          </select>
        </label>
        <label className="block text-sm font-medium">
          {t("music.table")}
          <select
            className={input}
            disabled={off}
            value={table ?? ""}
            onChange={(e) => setTable(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">{t("music.chooseTable")}</option>
            {tables.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          {err("tableNumber")}
        </label>
        <label className="block text-sm font-medium">
          {t("music.duration")}
          <input
            className={input}
            disabled={off}
            inputMode="numeric"
            value={secondsRaw}
            onChange={(e) => setSecondsRaw(e.target.value)}
            onBlur={() => validate()}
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
            disabled={off}
            value={screenId ?? ""}
            onChange={(e) => setScreenId(e.target.value || null)}
          >
            <option value="">{t("music.choosePlayer")}</option>
            {screens.map((s) => (
              <option key={s.id} value={s.id}>
                {screenLabel(s)}
              </option>
            ))}
          </select>
          {err("screenId")}
        </label>
        <div className="md:col-span-2">
          <span className="block text-sm font-medium">{t("music.file")}</span>
          <div className="mt-1 flex flex-wrap items-center gap-3 rounded-md border border-input p-3">
            <input
              ref={fileRef}
              type="file"
              accept=".mp3,audio/mpeg"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])}
            />
            <button
              type="button"
              disabled={off || pct !== null}
              onClick={() => fileRef.current?.click()}
              className="rounded-md border border-border px-4 py-2 text-sm font-medium disabled:opacity-50"
            >
              {track ? t("music.replace") : t("music.upload")}
            </button>
            <span className="min-w-0 flex-1 truncate text-sm">
              {track ? (
                track.name
              ) : (
                <span className="text-muted-foreground">{t("music.noFile")}</span>
              )}
              {track?.seconds ? (
                <span className="ml-2 text-muted-foreground">
                  {t("music.detected", { s: String(Math.round(track.seconds)) })}
                </span>
              ) : null}
            </span>
            {pct !== null && (
              <div className="w-full">
                <Progress value={pct} />
                <span className="text-xs text-muted-foreground">
                  {t("music.uploading", { pct: String(pct) })}
                </span>
              </div>
            )}
          </div>
          {uploadErr && (
            <p className="mt-1 text-sm text-destructive">{t(`music.err_${uploadErr}` as never)}</p>
          )}
          {err("trackPath")}
        </div>
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <button
            type="button"
            disabled={!track || pct !== null}
            onClick={() => void togglePreview()}
            className="rounded-md border border-border px-4 py-2 text-sm font-medium disabled:opacity-50"
          >
            {previewing ? t("music.stop") : t("music.listen")}
          </button>
          <button
            type="button"
            disabled={off}
            onClick={() => void onSave()}
            className="ml-auto rounded-md bg-primary px-5 py-2 font-semibold text-primary-foreground disabled:opacity-60"
          >
            {busy ? t("common.saving") : t("music.save")}
          </button>
        </div>
      </div>
    </section>
  );
}

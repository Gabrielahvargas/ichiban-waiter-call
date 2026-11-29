// Local fixture harness: real MusicRuleCard + real ShowEngine in a real browser,
// with a fake in-browser backend persisted in localStorage (NOT Lovable Cloud).
import { createRoot } from "react-dom/client";
import { I18nProvider } from "@/i18n";
import { MusicRuleCard } from "@/components/music/MusicRuleCard";
import { ShowEngine } from "@/modules/music/engine";
import type { MusicAdminApi, MusicAdminState, RuleDraft } from "@/modules/music/admin-api";
import { normalizeGesture } from "@/modules/music/targets";

type Store = {
  tracks: { id: string; fileName: string; durationSeconds: number | null; dataUrl: string }[];
  rules: (RuleDraft & { id: string })[];
};
const KEY = "harness.music";
const get = (): Store => JSON.parse(localStorage.getItem(KEY) ?? '{"tracks":[],"rules":[]}');
const put = (s: Store) => localStorage.setItem(KEY, JSON.stringify(s));
const SCREEN = "11111111-1111-1111-1111-111111111111";
(window as any).apiLog = [] as string[];
const log = (m: string) => (window as any).apiLog.push(m);

const api: MusicAdminApi = {
  async load(): Promise<MusicAdminState> {
    const s = get();
    return {
      available: true,
      tracks: s.tracks.map((t) => ({
        id: t.id, fileName: t.fileName, durationSeconds: t.durationSeconds,
        inUse: s.rules.filter((r) => r.trackId === t.id).length,
      })),
      rules: s.rules.map((r) => ({ ...r, tableNumber: r.tableNumber!, button: r.button!, gesture: r.gesture!, durationSeconds: r.durationSeconds! })),
      tables: [100, 300, 500],
      screens: [{ id: SCREEN, name: "ichiban", lastSeenAt: new Date().toISOString(), audioState: "ready" }],
    };
  },
  async upload(file, durationSeconds, onPct) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mp3 = (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0);
    if (!mp3) return { ok: false, error: "not_mp3" };
    onPct(100);
    const dataUrl: string = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result as string); fr.readAsDataURL(file); });
    const s = get(); const id = crypto.randomUUID();
    s.tracks.push({ id, fileName: file.name, durationSeconds, dataUrl }); put(s);
    log(`upload ${file.name} ${durationSeconds}`);
    return { ok: true, id };
  },
  async previewUrl(trackId) { return get().tracks.find((t) => t.id === trackId)?.dataUrl ?? null; },
  async saveRule(d) {
    const s = get();
    if (s.rules.some((r) => r.id !== d.id && r.tableNumber === d.tableNumber && r.button === d.button && r.gesture === d.gesture))
      return { ok: false, error: "slot_taken" };
    const id = d.id ?? crypto.randomUUID();
    s.rules = d.id ? s.rules.map((r) => (r.id === d.id ? { ...d, id } : r)) : [...s.rules, { ...d, id }];
    put(s); log(`save ${id}`);
    return { ok: true, id };
  },
  async removeRule(id) { const s = get(); s.rules = s.rules.filter((r) => r.id !== id); put(s); return { ok: true }; },
  async removeTrack(id) {
    const s = get();
    if (s.rules.some((r) => r.trackId === id)) return { ok: false, error: "track_in_use" };
    s.tracks = s.tracks.filter((t) => t.id !== id); put(s); return { ok: true };
  },
};

// Designated-screen simulation: same matching rules as SQL (exact gesture, enabled,
// table, screen), snapshot of track + seconds, single playback via ShowEngine.
const engine = new ShowEngine();
(window as any).pressButton = async (screenId: string, table: number, button: number, click: string) => {
  const g = normalizeGesture(click);
  const s = get();
  const rule = s.rules.find((r) => r.enabled && r.tableNumber === table && r.button === button && r.gesture === g && r.screenId === screenId && r.trackId);
  if (!rule) return { result: "no_order" };
  const track = s.tracks.find((t) => t.id === rule.trackId)!;
  const t0 = performance.now();
  return new Promise((resolve) => {
    void engine.play({
      url: track.dataUrl, seconds: rule.durationSeconds!,
      onEnd: (reason, played) => resolve({ result: "played", track: track.fileName, reason, played, wallSeconds: (performance.now() - t0) / 1000, configured: rule.durationSeconds }),
    }).then((r) => { if (r !== "started") resolve({ result: r }); });
  });
};

createRoot(document.getElementById("root")!).render(
  <I18nProvider><MusicRuleCard api={api} /></I18nProvider>,
);

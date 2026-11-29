/** Client-safe shapes shared by the Settings library UI and its server functions. */
export type MusicTrack = {
  id: string;
  fileName: string;
  durationSeconds: number | null;
  inUse: number;
};
export type MusicRule = {
  id: string;
  enabled: boolean;
  tableNumber: number;
  button: number;
  gesture: "single_click" | "double_click";
  trackId: string | null;
  durationSeconds: number;
  screenId: string | null;
};
export type MusicScreen = {
  id: string;
  name: string;
  lastSeenAt: string | null;
  audioState: string | null;
};
export type MusicAdminState =
  | { available: false; reason: string }
  | {
      available: true;
      tracks: MusicTrack[];
      rules: MusicRule[];
      tables: number[];
      screens: MusicScreen[];
    };
export type RuleDraft = {
  id: string | null;
  enabled: boolean;
  tableNumber: number | null;
  button: number | null;
  gesture: "single_click" | "double_click" | null;
  trackId: string | null;
  durationSeconds: number | null;
  screenId: string | null;
};
type R<T = object> = Promise<({ ok: true } & T) | { ok: false; error: string }>;

/** Everything the library UI needs; the real one calls admin server functions. */
export interface MusicAdminApi {
  load(): Promise<MusicAdminState>;
  /** Upload one MP3 (bytes already checked client-side) and add it to the library. */
  upload(file: File, durationSeconds: number | null, onPct: (n: number) => void): R<{ id: string }>;
  previewUrl(trackId: string): Promise<string | null>;
  saveRule(rule: RuleDraft): R<{ id: string }>;
  removeRule(id: string): R;
  removeTrack(id: string): R;
}

import { z } from "zod";
import { TRIGGERS } from "./targets";

export const MAX_MP3_BYTES = 15 * 1024 * 1024;
export const MAX_DURATION_SECONDS = 3600;

export const musicRuleSchema = z
  .object({
    enabled: z.boolean(),
    trigger: z.enum(TRIGGERS),
    tableNumber: z.number().int().positive().nullable(),
    durationSeconds: z.number().int().positive().max(MAX_DURATION_SECONDS).nullable(),
    screenId: z.string().uuid().nullable(),
    trackPath: z.string().min(1).max(300).nullable(),
    trackName: z.string().max(200).nullable(),
    trackDurationSeconds: z.number().positive().nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.tableNumber === null)
      ctx.addIssue({ code: "custom", path: ["tableNumber"], message: "table_required" });
    if (v.durationSeconds === null)
      ctx.addIssue({ code: "custom", path: ["durationSeconds"], message: "duration_required" });
    if (v.enabled && !v.trackPath)
      ctx.addIssue({ code: "custom", path: ["trackPath"], message: "track_required" });
    if (v.enabled && !v.screenId)
      ctx.addIssue({ code: "custom", path: ["screenId"], message: "screen_required" });
    if (v.trackPath && !v.trackPath.startsWith("rules/"))
      ctx.addIssue({ code: "custom", path: ["trackPath"], message: "track_invalid" });
  });
export type MusicRuleInput = z.infer<typeof musicRuleSchema>;

/** Parse the seconds field: whole positive numbers only. */
export function parseSeconds(raw: string): number | null {
  if (!/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return n > 0 && n <= MAX_DURATION_SECONDS ? n : null;
}

/** MP3 sniffing: ID3v2 tag or an MPEG audio frame sync at the start. */
export function looksLikeMp3(bytes: Uint8Array): boolean {
  if (bytes.length < 3) return false;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true;
  const b0 = bytes[0] ?? 0;
  const b1 = bytes[1] ?? 0;
  return b0 === 0xff && (b1 & 0xe0) === 0xe0 && (b1 & 0x06) !== 0;
}

export function checkUploadMeta(
  name: string,
  size: number,
): "ok" | "not_mp3" | "too_big" | "empty" {
  if (size <= 0) return "empty";
  if (size > MAX_MP3_BYTES) return "too_big";
  if (!/\.mp3$/i.test(name)) return "not_mp3";
  return "ok";
}

/** New, unique storage path for every upload so a failed replace keeps the old track. */
export function newTrackPath(fileName: string, nowMs: number, rand: string): string {
  const safe =
    fileName
      .replace(/\.mp3$/i, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .slice(0, 60) || "track";
  return `rules/${nowMs}-${rand}/${safe}.mp3`;
}

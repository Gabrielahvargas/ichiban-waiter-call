/**
 * Pure helpers for a table's lights: the saved "original" state of each bulb,
 * how to send it back, and the safety colour palette. No network here.
 */
export interface LightStatusEntry {
  code: string;
  value: unknown;
}
export interface GroupLightState {
  devices: { id: string; status: LightStatusEntry[] }[];
}

/** What is kept of a bulb's reported status: power, mode, brightness, temperature, colour and scene. */
export const STATE_CODES = [
  "switch_led",
  "work_mode",
  "bright_value_v2",
  "bright_value",
  "temp_value_v2",
  "temp_value",
  "colour_data_v2",
  "colour_data",
  "scene_data_v2",
  "scene_data",
] as const;

const BY_MODE: Record<string, string[]> = {
  white: ["bright_value_v2", "bright_value", "temp_value_v2", "temp_value"],
  colour: ["colour_data_v2", "colour_data"],
  scene: ["scene_data_v2", "scene_data"],
};

/** Tuya reports colour and scene as JSON text but takes them back as objects. */
function decode(value: unknown): unknown {
  if (typeof value !== "string" || !value.startsWith("{")) return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

/** Commands that put one bulb back the way its saved status says. */
export function restoreCommands(status: LightStatusEntry[]): LightStatusEntry[] {
  const get = (code: string) => status.find((s) => s.code === code);
  const power = get("switch_led");
  if (power?.value === false) return [{ code: "switch_led", value: false }];
  const out: LightStatusEntry[] = [];
  if (power) out.push({ code: "switch_led", value: true });
  const mode = get("work_mode");
  if (mode) out.push({ code: "work_mode", value: mode.value });
  // Only the values of the saved mode: sending a colour to a white bulb would change its mode.
  const wanted = BY_MODE[typeof mode?.value === "string" ? mode.value : "white"] ?? [];
  for (const code of wanted) {
    const entry = get(code);
    if (entry) out.push({ code, value: decode(entry.value) });
  }
  return out;
}

export const DEFAULT_SAFETY_COLOR = "#ff0000";
export const SAFETY_PRESETS = [
  "#ff0000",
  "#ff6a00",
  "#ffd000",
  "#00ff00",
  "#00ffff",
  "#0000ff",
  "#8000ff",
  "#ff00aa",
] as const;

export const isHexColor = (v: unknown): v is string =>
  typeof v === "string" && /^#[0-9a-f]{6}$/.test(v);

/** #rrggbb to the bulb's colour format: hue 0-360, saturation and value 0-1000. */
export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const n = isHexColor(hex) ? parseInt(hex.slice(1), 16) : 0xff0000;
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  h = Math.round(h * 60);
  return {
    h: (h + 360) % 360,
    s: Math.round((max === 0 ? 0 : d / max) * 1000),
    v: Math.round(max * 1000),
  };
}

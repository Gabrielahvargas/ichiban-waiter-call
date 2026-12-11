/**
 * Table-tablet state kept on the device: assigned table, current phase, button
 * order and colours. It only describes the tablet; physical buttons never read it.
 */
import { ACTION_IDS, type TabletActionId } from "./actions";

export const TABLET_TABLES = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
export const HOLD_MS = 4000;

export const COLORS = {
  red: "#dc2626",
  blue: "#2563eb",
  green: "#16a34a",
  purple: "#9333ea",
  orange: "#ea580c",
  teal: "#0891b2",
  pink: "#db2777",
  gray: "#475569",
} as const;
export type ColorName = keyof typeof COLORS;

export type Phase = "grill" | "panel" | "calling";

export interface TabletConfig {
  table: number | null;
  phase: Phase;
  order: TabletActionId[];
  colors: Record<TabletActionId, ColorName>;
  /** Custom button text; empty means the built-in name. */
  labels: Record<TabletActionId, string>;
}

export const LABEL_MAX = 24;
const noLabels = (): Record<TabletActionId, string> => ({
  show: "",
  free1: "",
  call: "",
  fuego: "",
  free2: "",
  reset: "",
});

export const DEFAULT_COLORS: Record<TabletActionId, ColorName> = {
  show: "red",
  free1: "blue",
  call: "green",
  fuego: "purple",
  free2: "orange",
  reset: "teal",
};

export function defaultConfig(): TabletConfig {
  return {
    table: null,
    phase: "grill",
    order: [...ACTION_IDS],
    colors: { ...DEFAULT_COLORS },
    labels: noLabels(),
  };
}

export const isTabletTable = (n: unknown): n is number =>
  typeof n === "number" && (TABLET_TABLES as readonly number[]).includes(n);

/** Accepts anything read from storage and returns a valid config. */
export function parseConfig(raw: unknown): TabletConfig {
  const base = defaultConfig();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<TabletConfig>;
  if (isTabletTable(r.table)) base.table = r.table;
  if (r.phase === "panel" || r.phase === "calling") base.phase = r.phase;
  if (
    Array.isArray(r.order) &&
    r.order.length === ACTION_IDS.length &&
    ACTION_IDS.every((id) => r.order!.includes(id))
  )
    base.order = [...r.order];
  if (r.colors && typeof r.colors === "object")
    for (const id of ACTION_IDS) {
      const c = (r.colors as Record<string, unknown>)[id];
      if (typeof c === "string" && c in COLORS) base.colors[id] = c as ColorName;
    }
  if (r.labels && typeof r.labels === "object")
    for (const id of ACTION_IDS) {
      const l = (r.labels as Record<string, unknown>)[id];
      if (typeof l === "string") base.labels[id] = l.trim().slice(0, LABEL_MAX);
    }
  return base;
}

export type TabletEvent =
  | { type: "grillOn" }
  | { type: "selectTable"; table: number }
  | { type: "clearTable" }
  | { type: "setLabel"; id: TabletActionId; label: string }
  | { type: "call" }
  | { type: "attended" }
  | { type: "reset" }
  | { type: "setColor"; id: TabletActionId; color: ColorName }
  | { type: "move"; id: TabletActionId; onto: TabletActionId };

export function reduce(s: TabletConfig, e: TabletEvent): TabletConfig {
  switch (e.type) {
    case "grillOn":
      return s.phase === "grill" ? { ...s, phase: "panel" } : s;
    case "selectTable":
      return isTabletTable(e.table) ? { ...s, table: e.table } : s;
    case "clearTable":
      // Deselected: no table, back to the start; buttons keep their settings.
      return { ...s, table: null, phase: "grill" };
    case "setLabel":
      // Typed live: keep inner and trailing spaces while the host is still writing.
      return { ...s, labels: { ...s.labels, [e.id]: e.label.trimStart().slice(0, LABEL_MAX) } };
    case "call":
      return s.phase === "panel" ? { ...s, phase: "calling" } : s;
    case "attended":
      return s.phase === "calling" ? { ...s, phase: "panel" } : s;
    case "reset":
      // Back to the start; the table, colours and order stay.
      return { ...s, phase: "grill" };
    case "setColor":
      return e.color in COLORS ? { ...s, colors: { ...s.colors, [e.id]: e.color } } : s;
    case "move": {
      const from = s.order.indexOf(e.id);
      const to = s.order.indexOf(e.onto);
      if (from < 0 || to < 0 || from === to) return s;
      const order = [...s.order];
      order[from] = e.onto;
      order[to] = e.id;
      return { ...s, order };
    }
  }
}

export const TABLET_KEY = "ichiban.tablet.config";
interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export function loadConfig(kv: KV): TabletConfig {
  try {
    return parseConfig(JSON.parse(kv.getItem(TABLET_KEY) ?? "null"));
  } catch {
    return defaultConfig();
  }
}

export function saveConfig(kv: KV, c: TabletConfig): void {
  try {
    kv.setItem(TABLET_KEY, JSON.stringify(c));
  } catch {
    /* storage full or blocked: keep working in memory */
  }
}

/**
 * Every built-in text of the tablet's buttons and call screen comes from the
 * shared translations through these helpers, so no label is fixed to one language.
 */
import type { Translate } from "@/i18n";
import type { TabletActionId } from "./actions";

export function builtInLabel(t: Translate, id: TabletActionId): string {
  return id === "free1" || id === "free2" ? t("tablet.free") : t(`tablet.${id}`);
}

/** The host's own text wins; it is hers and is never translated. */
export function buttonLabel(t: Translate, id: TabletActionId, custom: string): string {
  return custom.trim() || builtInLabel(t, id);
}

export function callScreenTexts(t: Translate, table: number | null) {
  return {
    title: t("tablet.calling"),
    hint: `${table ? `${t("tablet.table", { table })} · ` : ""}${t("tablet.callingHint")}`,
  };
}

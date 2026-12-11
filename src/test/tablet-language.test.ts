import { describe, expect, it } from "vitest";
import { translate, type Language, type Translate } from "@/i18n";
import { en } from "@/i18n/en";
import { es } from "@/i18n/es";
import { buttonLabel, callScreenTexts } from "@/modules/tablet/labels";
import { defaultConfig } from "@/modules/tablet/state";

/** The tablet's six buttons and its call screen, as shown in one language. */
function tabletIn(language: Language) {
  const t: Translate = (key, vars) => translate(language, key, vars);
  const cfg = defaultConfig();
  return {
    grill: t("tablet.grill"),
    buttons: cfg.order.map((id) => buttonLabel(t, id, cfg.labels[id])),
    call: callScreenTexts(t, 500),
    t,
  };
}

describe("tablet language", () => {
  it("switching from Spanish to English shows the six buttons and the call screen in English", () => {
    const before = tabletIn("es");
    expect(before.buttons).toEqual([
      "SHOW",
      "LIBRE",
      "LLAMAR A MESERO",
      "FUEGO",
      "LIBRE",
      "FINALIZAR MESA",
    ]);
    expect(before.call.title).toBe("LLAMADA A MESERO");

    const after = tabletIn("en");
    expect(after.buttons).toEqual(["SHOW", "FREE", "CALL WAITER", "FIRE", "FREE", "END TABLE"]);
    expect(after.call).toEqual({
      title: "WAITER CALLED",
      hint: "Table 500 · Tap anywhere when the waiter has attended",
    });
    expect(after.grill).toBe("TURN GRILL ON");
  });
  it("Spanish shows the grill and the call screen in Spanish", () => {
    const s = tabletIn("es");
    expect(s.grill).toBe("ENCENDER GRILL");
    expect(s.call.hint).toBe("Mesa 500 · Toca en cualquier lugar cuando el mesero haya atendido");
  });
  it("settings, connection, deselect and restore texts exist in both languages", () => {
    const pairs: [string, string, string][] = [
      ["tablet.settings", "Settings", "Configuración"],
      ["tablet.deselect", "Deselect table", "Desvincular mesa"],
      ["tablet.restore", "Restore original", "Restaurar original"],
      ["tablet.restoring", "Restoring original state…", "Restaurando estado original…"],
      ["tablet.restoredOriginal", "Original state restored.", "Estado original restaurado."],
    ];
    for (const [key, english, spanish] of pairs) {
      expect(translate("en", key)).toBe(english);
      expect(translate("es", key)).toBe(spanish);
    }
    expect(translate("en", "tablet.connected", { table: 500 })).toBe("Table 500 connected.");
    expect(translate("es", "tablet.connected", { table: 500 })).toBe("Mesa 500 conectada.");
  });
  it("every tablet text is translated: same keys in both languages and no Spanish left in English", () => {
    const flat = (o: object, p = ""): [string, string][] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === "string" ? [[p + k, v] as [string, string]] : flat(v as object, `${p}${k}.`),
      );
    const english = new Map(flat(en.tablet));
    const spanish = new Map(flat(es.tablet));
    expect([...english.keys()].sort()).toEqual([...spanish.keys()].sort());
    // SHOW and "Color" are the same word in both languages; nothing else may match.
    const same = [...english].filter(([k, v]) => spanish.get(k) === v).map(([k]) => k);
    expect(same.sort()).toEqual(["color", "show"]);
    for (const [, v] of english) expect(v).not.toMatch(/[áéíóúñ¿¡]|\b(mesa|luces|botón)\b/i);
  });
  it("a text the host wrote herself is kept as written in any language", () => {
    const t: Translate = (key, vars) => translate("en", key, vars);
    expect(buttonLabel(t, "free1", "  POSTRE ")).toBe("POSTRE");
  });
});

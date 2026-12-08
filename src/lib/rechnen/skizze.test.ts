// Abnahme KAN-21: das Beispiel von der Skizze einmal durch den ganzen Rechenkern.
import { describe, expect, it } from "vitest";
import { zeigeBetrag, zeigeProzent } from "./anzeige";
import { euroZuCent } from "./dezimal";
import { einstandAm, kaufkurs } from "./einstand";
import { seitKauf } from "./veraenderung";
import { wertAm } from "./wert";

describe("Skizzen-Beispiel", () => {
  it("10 Stück × 10 € = 100 € Einstand, Kurs 10,50 € → Wert 105 €, +5 € / +5 %", () => {
    const e = einstandAm([{ datum: "2026-11-01", art: "kauf", stueckzahl: "10", betrag: 10000 }], "2026-11-30");
    const w = wertAm(
      "stueck_kurs",
      "EUR",
      [{ datum: "2026-11-30", stueckzahl: "10", kurs: "10.5", betrag: null, umrechnungskurs: null }],
      "2026-11-30",
    );
    if (!e.ok || !w.erfasst) throw new Error("Beispiel nicht berechenbar");

    const v = seitKauf(w.euro, e.einstand);
    expect(zeigeBetrag(euroZuCent(e.einstand)!)).toBe("100,00 €");
    expect(zeigeBetrag(euroZuCent(kaufkurs(e.einstand, e.stueck)!)!)).toBe("10,00 €");
    expect(zeigeBetrag(euroZuCent(w.euro)!)).toBe("105,00 €");
    expect(zeigeBetrag(euroZuCent(v.euro)!, { vorzeichen: true })).toBe("+5,00 €");
    expect(zeigeProzent(v.prozent!, { vorzeichen: true })).toBe("+5,0 %");
  });
});

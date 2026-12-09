import { describe, expect, it } from "vitest";
import { feldWertAnzeigen, feldWertLesen, feldWertAlsEingabe } from "./feldwerte";

describe("Feldwerte speichern (KAN-42)", () => {
  it("Betrag-Felder als ganze Cent", () => {
    expect(feldWertLesen("betrag", "150,00 €")).toEqual({ ok: true, wert: "15000" });
    expect(feldWertLesen("betrag", "1.299,90")).toEqual({ ok: true, wert: "129990" });
  });

  it("Prozent und Zahl als Dezimaltext, Komma oder Punkt", () => {
    expect(feldWertLesen("prozent", "0,20 %")).toEqual({ ok: true, wert: "0.2" });
    expect(feldWertLesen("zahl", "3,5")).toEqual({ ok: true, wert: "3.5" });
  });

  it("Datum als ISO-Text", () => {
    expect(feldWertLesen("datum", "15.03.27", null, "2026-12-08")).toEqual({ ok: true, wert: "2027-03-15" });
  });

  it("Auswahl nur aus der Liste", () => {
    const liste = ["ausschüttend", "thesaurierend"];
    expect(feldWertLesen("auswahl", "thesaurierend", liste)).toEqual({ ok: true, wert: "thesaurierend" });
    expect(feldWertLesen("auswahl", "egal", liste).ok).toBe(false);
  });

  it("Ja/Nein als 1/0, leere Eingabe als null", () => {
    expect(feldWertLesen("ja_nein", true)).toEqual({ ok: true, wert: "1" });
    expect(feldWertLesen("ja_nein", false)).toEqual({ ok: true, wert: "0" });
    expect(feldWertLesen("text", "  ")).toEqual({ ok: true, wert: null });
    expect(feldWertLesen("betrag", "")).toEqual({ ok: true, wert: null });
  });

  it("meldet unlesbare Zahlen", () => {
    expect(feldWertLesen("betrag", "zwölf").ok).toBe(false);
  });
});

describe("Feldwerte anzeigen", () => {
  it("deutsch formatiert", () => {
    expect(feldWertAnzeigen("betrag", "129990")).toBe("1.299,90 €");
    expect(feldWertAnzeigen("prozent", "0.2")).toBe("0,2 %");
    expect(feldWertAnzeigen("datum", "2027-03-15")).toBe("15.03.2027");
    expect(feldWertAnzeigen("ja_nein", "1")).toBe("Ja");
    expect(feldWertAnzeigen("text", null)).toBe("–");
  });
});

describe("Gespeicherter Wert zurück ins Eingabefeld (KAN-148)", () => {
  it("lässt sich unverändert wieder lesen", () => {
    const faelle: [Parameters<typeof feldWertAlsEingabe>[0], string][] = [
      ["text", "Notiz"],
      ["zahl", "1.5"],
      ["prozent", "0.2"],
      ["betrag", "129950"],
      ["datum", "2027-03-15"],
      ["ja_nein", "0"],
    ];
    for (const [art, wert] of faelle) {
      expect(feldWertLesen(art, feldWertAlsEingabe(art, wert))).toEqual({ ok: true, wert });
    }
    expect(feldWertAlsEingabe("betrag", null)).toBe("");
  });
});

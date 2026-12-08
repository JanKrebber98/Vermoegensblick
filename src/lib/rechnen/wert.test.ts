import { describe, expect, it } from "vitest";
import { type Wertstand, wertAm } from "./wert";

function stand(datum: string, teile: Partial<Wertstand> = {}): Wertstand {
  return { datum, stueckzahl: null, kurs: null, betrag: null, umrechnungskurs: null, ...teile };
}

function euro(w: ReturnType<typeof wertAm>): string {
  if (!w.erfasst) throw new Error(`nicht erfasst: ${w.grund}`);
  return w.euro.toString();
}

describe("wertAm je Eingabeart", () => {
  it("Stück × Kurs: Skizzen-Beispiel 10 × 10,50 € = 105,00 €", () => {
    const w = wertAm("stueck_kurs", "EUR", [stand("2026-11-15", { stueckzahl: "10", kurs: "10.5" })], "2026-11-30");
    expect(euro(w)).toBe("105");
  });

  it("Stück × Kurs mit Sparplan-Anteilen bleibt exakt", () => {
    const w = wertAm("stueck_kurs", "EUR", [stand("2026-11-15", { stueckzahl: "3.452118", kurs: "98.4" })], "2026-11-15");
    expect(euro(w)).toBe("339.6884112");
  });

  it("Nennwert × Kurs in %: 10.000 € zu 98,75 % = 9.875 €", () => {
    const w = wertAm(
      "nennwert_kurs_prozent",
      "EUR",
      [stand("2026-11-15", { stueckzahl: "10000", kurs: "98.75" })],
      "2026-11-15",
    );
    expect(euro(w)).toBe("9875");
  });

  it.each(["betrag_zins_laufzeit", "betrag_zins", "nur_betrag"] as const)("%s: Wert ist der Betrag", (art) => {
    const w = wertAm(art, "EUR", [stand("2026-11-15", { betrag: 2500000 })], "2026-11-15");
    expect(euro(w)).toBe("25000");
  });
});

describe("wertAm: maßgeblicher Wertstand", () => {
  const staende = [
    stand("2026-09-30", { betrag: 100000 }),
    stand("2026-11-30", { betrag: 300000 }),
    stand("2026-10-31", { betrag: 200000 }),
  ];

  it("nimmt den neuesten Wertstand bis zum Stichtag, egal in welcher Reihenfolge", () => {
    const w = wertAm("nur_betrag", "EUR", staende, "2026-11-15");
    expect(euro(w)).toBe("2000");
    expect(w.erfasst && w.datum).toBe("2026-10-31");
  });

  it("zählt einen Wertstand am Stichtag selbst mit", () => {
    expect(euro(wertAm("nur_betrag", "EUR", staende, "2026-11-30"))).toBe("3000");
  });

  it("bei zwei Wertständen am selben Tag gilt der zuletzt erfasste", () => {
    const zwei = [stand("2026-11-30", { betrag: 100 }), stand("2026-11-30", { betrag: 200 })];
    expect(euro(wertAm("nur_betrag", "EUR", zwei, "2026-12-01"))).toBe("2");
  });

  it("vor dem ersten Wertstand: nicht erfasst", () => {
    const w = wertAm("nur_betrag", "EUR", staende, "2026-09-29");
    expect(w).toEqual({ erfasst: false, grund: "kein_wertstand" });
  });

  it("ohne Wertstände: nicht erfasst", () => {
    expect(wertAm("stueck_kurs", "EUR", [], "2026-11-30")).toEqual({ erfasst: false, grund: "kein_wertstand" });
  });
});

describe("wertAm: fehlende Angaben", () => {
  it("Stück × Kurs ohne Kurs: nicht erfasst statt falsch gerechnet", () => {
    const w = wertAm("stueck_kurs", "EUR", [stand("2026-11-15", { stueckzahl: "10" })], "2026-11-15");
    expect(w).toEqual({ erfasst: false, grund: "angabe_fehlt" });
  });

  it("Betrags-Art ohne Betrag: nicht erfasst", () => {
    const w = wertAm("betrag_zins", "EUR", [stand("2026-11-15")], "2026-11-15");
    expect(w).toEqual({ erfasst: false, grund: "angabe_fehlt" });
  });
});

describe("wertAm: Fremdwährung", () => {
  it("rechnet den Wert in Währung mit dem Umrechnungskurs in Euro um", () => {
    // 10 Stück à 150 USD, 1 USD = 0,92 €
    const w = wertAm(
      "stueck_kurs",
      "USD",
      [stand("2026-11-15", { stueckzahl: "10", kurs: "150", umrechnungskurs: "0.92" })],
      "2026-11-15",
    );
    expect(euro(w)).toBe("1380");
  });

  it("rechnet auch Beträge in Fremdwährung um", () => {
    // 1.000,00 CHF, 1 CHF = 1,06 €
    const w = wertAm("nur_betrag", "CHF", [stand("2026-11-15", { betrag: 100000, umrechnungskurs: "1.06" })], "2026-11-15");
    expect(euro(w)).toBe("1060");
  });

  it("ohne Umrechnungskurs: nicht erfasst", () => {
    const w = wertAm("stueck_kurs", "USD", [stand("2026-11-15", { stueckzahl: "10", kurs: "150" })], "2026-11-15");
    expect(w).toEqual({ erfasst: false, grund: "angabe_fehlt" });
  });

  it("bei Euro wird ein versehentlich eingetragener Umrechnungskurs ignoriert", () => {
    const w = wertAm("nur_betrag", "EUR", [stand("2026-11-15", { betrag: 100000, umrechnungskurs: "2" })], "2026-11-15");
    expect(euro(w)).toBe("1000");
  });
});

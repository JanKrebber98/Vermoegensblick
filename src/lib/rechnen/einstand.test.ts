import { describe, expect, it } from "vitest";
import { Big } from "./dezimal";
import { type Buchung, einstandAm, kaufkurs, kaufwertBuchung, vorgeschlagenerKaufwert } from "./einstand";

function b(datum: string, art: Buchung["art"], betrag: number, stueckzahl: string | null = null): Buchung {
  return { datum, art, stueckzahl, betrag };
}

function stand(buchungen: Buchung[], stichtag = "2099-12-31") {
  const e = einstandAm(buchungen, stichtag);
  if (!e.ok) throw new Error(e.fehler);
  return {
    einstand: e.einstand.toString(),
    stueck: e.stueck.toString(),
    realisiert: e.realisiert.toString(),
  };
}

describe("einstandAm: genauer Weg (Käufe und Verkäufe)", () => {
  const kaeufe = [b("2026-01-10", "kauf", 100000, "10"), b("2026-03-10", "kauf", 120000, "10")];

  it("Einstand ist die Summe der Käufe, Kaufkurs der Durchschnitt", () => {
    const e = stand(kaeufe);
    expect(e).toEqual({ einstand: "2200", stueck: "20", realisiert: "0" });
    expect(kaufkurs(Big(e.einstand), Big(e.stueck))?.toString()).toBe("110");
  });

  it("Verkauf senkt den Einstand anteilig, der Rest des Erlöses ist realisierter Gewinn", () => {
    const e = stand([...kaeufe, b("2026-06-01", "verkauf", 65000, "5")]);
    expect(e).toEqual({ einstand: "1650", stueck: "15", realisiert: "100" });
  });

  it("Verkauf unter Einstand ergibt einen realisierten Verlust", () => {
    const e = stand([...kaeufe, b("2026-06-01", "verkauf", 50000, "5")]);
    expect(e.realisiert).toBe("-50");
  });

  it("nach dem Verkauf aller Stücke ist der Einstand genau 0", () => {
    const krumm = [b("2026-01-10", "kauf", 100000, "3"), b("2026-02-10", "verkauf", 40000, "3")];
    expect(stand(krumm)).toEqual({ einstand: "0", stueck: "0", realisiert: "-600" });
  });

  it("rechnet in zeitlicher Reihenfolge, auch wenn die Liste anders sortiert ist", () => {
    const e = stand([b("2026-06-01", "verkauf", 65000, "5"), ...kaeufe]);
    expect(e).toEqual({ einstand: "1650", stueck: "15", realisiert: "100" });
  });

  it("berücksichtigt nur Buchungen bis zum Stichtag", () => {
    const e = stand([...kaeufe, b("2026-06-01", "verkauf", 65000, "5")], "2026-03-10");
    expect(e).toEqual({ einstand: "2200", stueck: "20", realisiert: "0" });
  });

  it("Sparplan-Anteile bleiben exakt", () => {
    const e = stand([b("2026-01-15", "kauf", 5000, "0.512345"), b("2026-02-15", "kauf", 5000, "0.498765")]);
    expect(e.stueck).toBe("1.01111");
    expect(e.einstand).toBe("100");
  });

  it("lehnt einen Verkauf von mehr Stücken als vorhanden ab", () => {
    const e = einstandAm([b("2026-01-10", "kauf", 100000, "10"), b("2026-02-10", "verkauf", 120000, "11")], "2026-12-31");
    expect(e).toEqual({ ok: false, fehler: "mehr_verkauft_als_vorhanden" });
  });

  it("lehnt negative Beträge ab, Beträge sind immer positiv (KAN-287)", () => {
    expect(einstandAm([b("2026-01-10", "einzahlung", -100)], "2026-12-31")).toEqual({ ok: false, fehler: "betrag_negativ" });
  });

  it("lehnt Kauf oder Verkauf ohne Stückzahl ab", () => {
    expect(einstandAm([b("2026-01-10", "kauf", 100000)], "2026-12-31")).toEqual({ ok: false, fehler: "stueckzahl_fehlt" });
  });
});

describe("einstandAm: Ein- und Auszahlungen (Betrags-Arten und einfacher Weg)", () => {
  it("Einstand = Einzahlungen − Auszahlungen", () => {
    const e = stand([
      b("2026-01-01", "einzahlung", 1000000),
      b("2026-04-01", "einzahlung", 500000),
      b("2026-07-01", "auszahlung", 200000),
    ]);
    expect(e).toEqual({ einstand: "13000", stueck: "0", realisiert: "0" });
  });

  it("ohne Buchungen ist der Einstand 0", () => {
    expect(stand([])).toEqual({ einstand: "0", stueck: "0", realisiert: "0" });
  });
});

describe("kaufkurs", () => {
  it("ist ohne Stücke nicht bestimmt", () => {
    expect(kaufkurs(Big(100), Big(0))).toBeNull();
  });

  it("Skizzen-Beispiel: 100 € für 10 Stück = 10 €", () => {
    expect(kaufkurs(Big(100), Big(10))?.toString()).toBe("10");
  });
});

describe("einfacher Weg: Kaufwert ändern", () => {
  it("schlägt bei Nachkauf alten Kaufwert + zusätzliche Stück × aktueller Kurs vor", () => {
    // 10 Stück für 100 €, jetzt 15 Stück, Kurs 10,50 €
    expect(vorgeschlagenerKaufwert(10000, "10", "15", "10.5")).toBe(15250);
  });

  it("schlägt bei Verkauf den anteilig gesenkten Kaufwert vor (Durchschnittskosten)", () => {
    // 10 Stück für 100 €, jetzt 4 Stück
    expect(vorgeschlagenerKaufwert(10000, "10", "4", "12")).toBe(4000);
  });

  it("bleibt bei gleicher Stückzahl beim alten Kaufwert", () => {
    expect(vorgeschlagenerKaufwert(10000, "10", "10", "12")).toBe(10000);
  });

  it("legt die Differenz als Ein- bzw. Auszahlung an", () => {
    expect(kaufwertBuchung(10000, 15250, "2026-11-30")).toEqual(b("2026-11-30", "einzahlung", 5250));
    expect(kaufwertBuchung(10000, 4000, "2026-11-30")).toEqual(b("2026-11-30", "auszahlung", 6000));
    expect(kaufwertBuchung(10000, 10000, "2026-11-30")).toBeNull();
  });

  it("ein Nachkauf zählt damit nicht als Gewinn", () => {
    const buchungen = [b("2026-01-01", "einzahlung", 10000), kaufwertBuchung(10000, 15250, "2026-11-30")!];
    expect(stand(buchungen).einstand).toBe("152.5");
  });
});

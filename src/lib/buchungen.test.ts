import { describe, expect, it } from "vitest";
import {
  aenderungPruefen,
  bestandsfehler,
  bestandsMeldung,
  buchungPruefen,
  buchungText,
  type BuchungEingabe,
  type BuchungMitId,
  eingabeAus,
  mitAenderung,
  preisJeStueck,
  weichtAb,
  zusammenfassen,
} from "./buchungen";

const HEUTE = "2026-12-09";
const NB = " "; // geschütztes Leerzeichen wie in der Anzeige

const kauf = (id: number, datum: string, stueck: string, betrag: number): BuchungMitId => ({ id, datum, art: "kauf", stueckzahl: stueck, betrag });
const verkauf = (id: number, datum: string, stueck: string, betrag: number): BuchungMitId => ({ id, datum, art: "verkauf", stueckzahl: stueck, betrag });
const eingabe = (x: Partial<BuchungEingabe>): BuchungEingabe => ({ art: "kauf", datum: "15.03.2026", stueck: "10", betrag: "900", ...x });

describe("Bestand prüfen (KAN-155)", () => {
  it("geht auf, solange nie mehr verkauft als gekauft ist", () => {
    expect(bestandsfehler([kauf(1, "2026-01-01", "10", 1000), verkauf(2, "2026-02-01", "10", 1200)])).toBeNull();
  });

  it("meldet den ersten Tag, an dem mehr verkauft ist als vorhanden", () => {
    const f = bestandsfehler([kauf(1, "2026-03-01", "10", 1000), verkauf(2, "2026-02-01", "4", 500)]);
    expect(f).toEqual({ datum: "2026-02-01", vorhanden: "0", verkauft: "4", kaufDanachAmTag: false });
  });

  it("am selben Tag zählt die Reihenfolge der Liste", () => {
    expect(bestandsfehler([kauf(1, "2026-01-01", "5", 500), verkauf(2, "2026-01-01", "5", 600)])).toBeNull();
    const f = bestandsfehler([verkauf(1, "2026-01-01", "5", 600), kauf(2, "2026-01-01", "5", 500)]);
    expect(f?.kaufDanachAmTag).toBe(true);
    expect(bestandsMeldung("stueck_kurs", f!)).toContain("Trag den Kauf zuerst ein, dann den Verkauf.");
  });

  it("rechnet mit Nachkommastellen exakt", () => {
    expect(bestandsfehler([kauf(1, "2026-01-01", "0.1", 10), kauf(2, "2026-01-02", "0.2", 20), verkauf(3, "2026-01-03", "0.3", 40)])).toBeNull();
  });
});

describe("Liste mit einer Änderung", () => {
  const alle = [kauf(1, "2026-01-01", "10", 1000), verkauf(3, "2026-03-01", "5", 700)];

  it("neu: kommt als jüngste hinzu", () => {
    expect(mitAenderung(alle, null, { datum: "2026-03-01", art: "kauf", stueckzahl: "1", betrag: 1 }).map((b) => b.stueckzahl)).toEqual(["10", "5", "1"]);
  });

  it("ändern ersetzt, entfernen lässt weg, zurückholen setzt an der alten Stelle ein", () => {
    expect(mitAenderung(alle, 1, { ...alle[0], stueckzahl: "4" }).map((b) => b.stueckzahl)).toEqual(["4", "5"]);
    expect(mitAenderung(alle, 3, null)).toHaveLength(1);
    expect(mitAenderung(alle, 2, kauf(2, "2026-02-01", "7", 7)).map((b) => b.stueckzahl)).toEqual(["10", "7", "5"]);
  });

  it("den Kauf entfernen, von dem später verkauft wurde: abgelehnt mit Meldung", () => {
    expect(aenderungPruefen("stueck_kurs", alle, 1, null)).toBe(
      "Am 01.03.2026 würdest du 5 Stück verkaufen, hattest aber nur 0 Stück. Prüf bitte Datum und Menge der Käufe und Verkäufe.",
    );
    expect(aenderungPruefen("stueck_kurs", alle, 3, null)).toBeNull();
  });

  it("Anleihen sprechen vom Nennwert", () => {
    expect(aenderungPruefen("nennwert_kurs_prozent", alle, 1, null)).toContain(`Nennwert 5,00${NB}€`);
  });
});

describe("Eingaben prüfen", () => {
  it("ein gültiger Kauf", () => {
    expect(buchungPruefen(eingabe({ stueck: "10,5", betrag: "1.234,56" }), "stueck_kurs", [], null, HEUTE)).toEqual({
      ok: true,
      buchung: { datum: "2026-03-15", art: "kauf", stueckzahl: "10.5", betrag: 123456 },
    });
  });

  it("alle Pflichtfelder auf einmal", () => {
    const r = buchungPruefen(eingabe({ datum: "", stueck: "", betrag: "" }), "stueck_kurs", [], null, HEUTE);
    expect(r).toEqual({
      ok: false,
      fehler: {
        datum: "Bitte gib das Datum laut Abrechnung ein.",
        stueck: "Bitte gib die Stückzahl ein.",
        betrag: "Bitte gib ein, was der Kauf laut Abrechnung gekostet hat.",
      },
    });
  });

  it("kein Datum in der Zukunft, keine 0 Stück, kein negativer Betrag", () => {
    const r = buchungPruefen(eingabe({ datum: "10.12.2026", stueck: "0", betrag: "-5" }), "stueck_kurs", [], null, HEUTE);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.fehler.datum).toBe("Das Datum kann nicht in der Zukunft liegen.");
    expect(r.fehler.stueck).toBe("Die Stückzahl muss größer als 0 sein.");
    expect(r.fehler.betrag).toBeDefined();
  });

  it("0 € ist erlaubt (geschenkte Anteile)", () => {
    expect(buchungPruefen(eingabe({ betrag: "0" }), "stueck_kurs", [], null, HEUTE).ok).toBe(true);
  });

  it("Verkauf von mehr Stücken als vorhanden wird abgelehnt", () => {
    const andere = [kauf(1, "2026-01-01", "10", 1000)];
    const r = buchungPruefen(eingabe({ art: "verkauf", datum: "01.06.2026", stueck: "11" }), "stueck_kurs", andere, null, HEUTE);
    expect(r).toEqual({
      ok: false,
      fehler: { stueck: "Am 01.06.2026 würdest du 11 Stück verkaufen, hattest aber nur 10 Stück. Prüf bitte Datum und Menge der Käufe und Verkäufe." },
    });
    expect(buchungPruefen(eingabe({ art: "verkauf", datum: "01.06.2026", stueck: "10" }), "stueck_kurs", andere, null, HEUTE).ok).toBe(true);
  });

  it("einen Kauf so ändern, dass ein späterer Verkauf nicht mehr gedeckt ist: abgelehnt", () => {
    const alle = [kauf(1, "2026-01-01", "10", 1000), verkauf(2, "2026-02-01", "8", 1000)];
    expect(buchungPruefen(eingabe({ datum: "01.01.2026", stueck: "7" }), "stueck_kurs", alle, 1, HEUTE).ok).toBe(false);
    expect(buchungPruefen(eingabe({ datum: "01.03.2026", stueck: "10" }), "stueck_kurs", alle, 1, HEUTE).ok).toBe(false);
    expect(buchungPruefen(eingabe({ datum: "01.01.2026", stueck: "8" }), "stueck_kurs", alle, 1, HEUTE).ok).toBe(true);
  });

  it("Anleihe: Nennwert statt Stückzahl", () => {
    const r = buchungPruefen(eingabe({ stueck: "", betrag: "9.800" }), "nennwert_kurs_prozent", [], null, HEUTE);
    expect(r.ok === false && r.fehler.stueck).toBe("Bitte gib den Nennwert ein.");
    expect(buchungPruefen(eingabe({ stueck: "10.000", betrag: "9.800" }), "nennwert_kurs_prozent", [], null, HEUTE)).toMatchObject({
      ok: true,
      buchung: { stueckzahl: "10000" },
    });
  });

  it("Eingabefelder aus einer Buchung lassen sich unverändert wieder prüfen", () => {
    const b = { datum: "2026-03-15", art: "verkauf" as const, stueckzahl: "2.5", betrag: 30050 };
    const e = eingabeAus(b);
    expect(e).toEqual({ art: "verkauf", datum: "15.03.2026", stueck: "2,5", betrag: "300,50" });
    expect(buchungPruefen(e, "stueck_kurs", [kauf(1, "2026-01-01", "10", 1000)], null, HEUTE)).toEqual({ ok: true, buchung: b });
  });
});

describe("Zusammenfassung und Anzeige", () => {
  it("Stückzahl, Einstand, Kaufkurs und realisierter Gewinn aus den Buchungen", () => {
    const z = zusammenfassen([kauf(1, "2026-01-01", "10", 100000), kauf(2, "2026-02-01", "10", 120000), verkauf(3, "2026-03-01", "5", 70000)], HEUTE);
    expect(z!.stueck.toString()).toBe("15");
    expect(z!.einstand.toString()).toBe("1650");
    expect(z!.kaufkurs!.toString()).toBe("110");
    expect(z!.realisiert.toString()).toBe("150");
    expect(z!.mitVerkauf).toBe(true);
  });

  it("ohne Stücke kein Kaufkurs", () => {
    expect(zusammenfassen([], HEUTE)!.kaufkurs).toBeNull();
  });

  it("Preis je Stück laut Abrechnung, bei Anleihen in Prozent", () => {
    expect(preisJeStueck("stueck_kurs", kauf(1, "2026-01-01", "4", 10000))!.toString()).toBe("25");
    expect(preisJeStueck("nennwert_kurs_prozent", kauf(1, "2026-01-01", "10000", 980000))!.toString()).toBe("98");
    expect(preisJeStueck("stueck_kurs", kauf(1, "2026-01-01", "0", 0))).toBeNull();
  });

  it("Text für Rückgängig und Papierkorb", () => {
    expect(buchungText("stueck_kurs", kauf(1, "2024-03-15", "10", 90000))).toBe(`Kauf vom 15.03.2024 (10 Stück, 900,00${NB}€)`);
  });

  it("Hinweis, wenn der letzte Wertstand eine andere Stückzahl hat", () => {
    const z = zusammenfassen([kauf(1, "2026-01-01", "10", 1000)], HEUTE);
    expect(weichtAb(z, "10")).toBe(false);
    expect(weichtAb(z, "12")).toBe(true);
    expect(weichtAb(z, null)).toBe(false);
  });
});

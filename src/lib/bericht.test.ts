import { describe, expect, it } from "vitest";
import type { AnlageDaten } from "./aktualisieren";
import { type BerichtDaten, berichtBerechnen, veraenderungTitel } from "./bericht";
import type { Position, Topf } from "./daten/tabellen";

const HEUTE = "2026-12-15";

let naechsteId = 1;
/** Betrags-Anlage mit Werten (Euro) an den angegebenen Tagen. */
function anlage(typId: number, staende: [string, number][], p: Partial<Position> = {}): AnlageDaten {
  const id = naechsteId++;
  return {
    position: {
      id, konto_id: 1, typ_id: typId, name: `Anlage ${id}`, isin: null, waehrung: "EUR", erfassung: "einfach",
      zinssatz: null, beginn: null, faellig_am: null, notiz: null, reihenfolge: 0, im_papierkorb: false, beendet_am: null, ...p,
    },
    typ: { id: typId, name: `Typ ${typId}`, eingabeart: "nur_betrag" },
    konto: { id: 1, bank: "Bank", name: "Konto", reihenfolge: 0 },
    klasse: { zaehlt_als: typId === 3 ? "schuld" : "vermoegen" },
    staende: staende.map(([datum, euro], i) => ({
      id: id * 100 + i, position_id: id, datum, stueckzahl: null, kurs: null, betrag: Math.round(euro * 100), umrechnungskurs: null,
    })),
    buchungen: [],
  };
}

const TOPF: Topf = { id: 1, name: "Wertpapiere", ziel_prozent: "60", toleranz_prozent: "3", reihenfolge: 0 };

function daten(anlagen: AnlageDaten[], toepfe: Topf[] = [TOPF]): BerichtDaten {
  return {
    anlagen,
    klassen: [
      { id: 1, name: "Wertpapiere", farbe: "blue", reihenfolge: 0, zaehlt_als: "vermoegen", topf_id: 1 },
      { id: 2, name: "Tagesgeld", farbe: "green", reihenfolge: 1, zaehlt_als: "vermoegen", topf_id: null },
      { id: 3, name: "Kredite", farbe: "red", reihenfolge: 2, zaehlt_als: "schuld", topf_id: null },
    ],
    typen: [
      { id: 1, name: "Fonds", eingabeart: "nur_betrag", reihenfolge: 0, klasse_id: 1 },
      { id: 2, name: "Tagesgeld", eingabeart: "nur_betrag", reihenfolge: 0, klasse_id: 2 },
      { id: 3, name: "Kredit", eingabeart: "nur_betrag", reihenfolge: 0, klasse_id: 3 },
    ],
    felder: [],
    feldWerte: [],
    ertraege: [],
    toepfe,
  };
}

describe("Vermögensbericht (KAN-71)", () => {
  const fonds = anlage(1, [["2026-10-31", 1_000], ["2026-11-30", 1_100], ["2026-12-10", 1_300]]);
  const tagesgeld = anlage(2, [["2026-10-31", 500]]);
  const kredit = anlage(3, [["2026-10-31", 200]]);
  const d = daten([fonds, tagesgeld, kredit]);

  it("rechnet einen vergangenen Monat zu seinem letzten Tag", () => {
    const b = berichtBerechnen(d, { raster: "monat", jahr: 2026, monat: 11 }, HEUTE);
    expect(b.titel).toBe("Vermögensbericht November 2026");
    expect(b.grenzen).toEqual({ vortag: "2026-10-31", stichtag: "2026-11-30", laufend: false });
    expect(b.erstelltAm).toBe(HEUTE);
    // 1.100 + 500 − 200
    expect(b.uebersicht.gesamtCent).toBe(140_000);
    expect(b.uebersicht.imZeitraum?.cent).toBe(10_000);
    expect(b.uebersicht.kacheln.map((k) => [k.klasse.name, k.cent])).toEqual([
      ["Wertpapiere", 110_000],
      ["Tagesgeld", 50_000],
      ["Kredite", 20_000],
    ]);
    // Tabelle wie „Meine Anlagen“ zum selben Stichtag
    expect(b.blatt.nettoCent).toBe(140_000);
    expect(b.blatt.bloecke.map((x) => x.klasse.name)).toEqual(["Wertpapiere", "Tagesgeld"]);
    expect(b.blatt.schulden.map((x) => x.klasse.name)).toEqual(["Kredite"]);
    // Rebalancing zum Stichtag, nicht zu heute: nur der Fonds liegt im Topf
    expect(b.rebalancing?.zeilen[0].istCent).toBe(110_000);
    expect(b.rebalancing?.ohneTopfCent).toBe(50_000);
    expect(veraenderungTitel(b)).toBe("Veränderung im Monat November 2026");
  });

  it("im laufenden Jahr gilt heute als Stichtag", () => {
    const b = berichtBerechnen(d, { raster: "jahr", jahr: 2026, monat: 1 }, HEUTE);
    expect(b.titel).toBe("Vermögensbericht 2026");
    expect(b.grenzen.stichtag).toBe(HEUTE);
    expect(b.uebersicht.gesamtCent).toBe(160_000);
    expect(b.rebalancing?.zeilen[0].istCent).toBe(130_000);
    expect(veraenderungTitel(b)).toBe("Veränderung seit Jahresbeginn");
  });

  it("ohne Töpfe kein Rebalancing-Teil; Anlagen ohne sichtbare Klasse fehlen", () => {
    const ohneKlasse = anlage(9, [["2026-10-31", 9_999]]);
    const b = berichtBerechnen(daten([fonds, ohneKlasse], []), { raster: "monat", jahr: 2026, monat: 12 }, HEUTE);
    expect(b.rebalancing).toBeNull();
    expect(b.uebersicht.gesamtCent).toBe(130_000);
  });

  it("ein im Zeitraum ausgezahltes Festgeld steht als beendet da, seine Zinsen in der Veränderung", () => {
    const fest = anlage(2, [["2026-10-31", 10_000], ["2026-11-15", 0]], { beendet_am: "2026-11-15", name: "Festgeld" });
    fest.buchungen = [
      { id: 1, position_id: fest.position.id, datum: "2026-01-15", art: "einzahlung", stueckzahl: null, betrag: 1_000_000, im_papierkorb: false },
      { id: 2, position_id: fest.position.id, datum: "2026-11-15", art: "auszahlung", stueckzahl: null, betrag: 1_025_000, im_papierkorb: false },
    ];
    const b = berichtBerechnen(daten([fonds, fest]), { raster: "monat", jahr: 2026, monat: 11 }, HEUTE);
    expect(b.beendet.map((x) => [x.anlage.position.name, x.veraenderungCent])).toEqual([["Festgeld", 25_000]]);
    // Fonds +100 €, Festgeld +250 €
    expect(b.uebersicht.imZeitraum?.cent).toBe(35_000);
    expect(b.blatt.bloecke.flatMap((x) => x.tabellen.flatMap((t) => t.gruppen.flatMap((g) => g.zeilen.map((z) => z.anlage.position.id))))).toEqual([
      fonds.position.id,
    ]);
    // Im Monat danach ist es nicht mehr „in diesem Zeitraum beendet“
    expect(berichtBerechnen(daten([fonds, fest]), { raster: "monat", jahr: 2026, monat: 12 }, HEUTE).beendet).toEqual([]);
  });

  it("laufender Monat, Anlage ohne Wert und Klasse mit gelöschtem Topf", () => {
    const ohneWert = anlage(1, [["2026-10-31", 100]]);
    ohneWert.typ = { ...ohneWert.typ, eingabeart: "stueck_kurs" };
    ohneWert.staende[0] = { ...ohneWert.staende[0], betrag: null };
    const d2 = daten([fonds, tagesgeld, ohneWert]);
    const b = berichtBerechnen({ ...d2, klassen: d2.klassen.map((k) => (k.id === 2 ? { ...k, topf_id: 99 } : k)) }, { raster: "monat", jahr: 2026, monat: 12 }, HEUTE);
    expect(b.grenzen.laufend).toBe(true);
    expect(veraenderungTitel(b)).toBe("Veränderung seit Monatsbeginn");
    expect(b.uebersicht.ohneWert).toBe(1);
    expect(b.rebalancing?.ohneTopfCent).toBe(50_000);
    expect(b.rebalancing?.ohneWert).toBe(1);
  });

  it("Gesamtvermögen oben und am Ende der Tabelle sind in jedem Zeitraum gleich", () => {
    for (const periode of [
      { raster: "monat" as const, jahr: 2026, monat: 10 },
      { raster: "monat" as const, jahr: 2026, monat: 11 },
      { raster: "monat" as const, jahr: 2026, monat: 12 },
      { raster: "jahr" as const, jahr: 2025, monat: 1 },
      { raster: "jahr" as const, jahr: 2026, monat: 1 },
    ]) {
      const b = berichtBerechnen(d, periode, HEUTE);
      expect(b.blatt.nettoCent, JSON.stringify(periode)).toBe(b.uebersicht.gesamtCent);
    }
  });
});

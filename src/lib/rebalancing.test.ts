import { describe, expect, it } from "vitest";
import type { AnlageDaten } from "./aktualisieren";
import type { Klasse, Position, Topf } from "./daten/tabellen";
import { Big } from "./rechnen/dezimal";
import { nachQuotenVerteilen, neuesGeldVerteilen, type RebalancingAnlage, rebalancingBerechnen } from "./rebalancing";

const HEUTE = "2026-12-14";

const WERTPAPIERE: Topf = { id: 1, name: "Wertpapiere", ziel_prozent: "60", toleranz_prozent: "3", reihenfolge: 0 };
const FEST_TAGES: Topf = { id: 2, name: "Fest- und Tagesgeld", ziel_prozent: "40", toleranz_prozent: "3", reihenfolge: 1 };
const TOEPFE = [WERTPAPIERE, FEST_TAGES];

type K = RebalancingAnlage["klasse"];
const K_WP: K = { id: 1, zaehlt_als: "vermoegen", topf_id: 1 };
const K_FEST: K = { id: 2, zaehlt_als: "vermoegen", topf_id: 2 };
const K_TAGES: K = { id: 3, zaehlt_als: "vermoegen", topf_id: 2 };
const K_OHNE: K = { id: 4, zaehlt_als: "vermoegen", topf_id: null };
const K_SCHULD: Pick<Klasse, "id" | "zaehlt_als" | "topf_id"> = { id: 5, zaehlt_als: "schuld", topf_id: 1 };

let naechsteId = 1;
/** Betrags-Anlage mit einem Wertstand am 30.11.2026 (Euro). */
function anlage(klasse: K, euro: number | null, p: Partial<Position> = {}): RebalancingAnlage {
  const id = naechsteId++;
  const cent = euro === null ? null : Math.round(euro * 100);
  const daten: AnlageDaten = {
    position: {
      id, konto_id: 1, typ_id: 1, name: `Anlage ${id}`, isin: null, waehrung: "EUR", erfassung: "einfach",
      zinssatz: null, beginn: null, faellig_am: null, notiz: null, reihenfolge: 0, im_papierkorb: false, beendet_am: null, ...p,
    },
    typ: { id: 1, name: "Typ", eingabeart: "nur_betrag" },
    konto: { id: 1, bank: "Bank", name: "Konto", reihenfolge: 0 },
    klasse: { zaehlt_als: klasse.zaehlt_als },
    staende: [{ id: 1, position_id: id, datum: "2026-11-30", stueckzahl: null, kurs: null, betrag: cent, umrechnungskurs: null }],
    buchungen: [],
  };
  return { daten, klasse };
}

const zahlen = (r: ReturnType<typeof rebalancingBerechnen>) =>
  r.zeilen.map((z) => ({
    name: z.topf.name,
    ist: z.istCent / 100,
    istProzent: z.istProzent === null ? null : Number(z.istProzent.toFixed(2)),
    ziel: z.zielCent / 100,
    differenz: z.differenzCent / 100,
    ausserhalb: z.ausserhalb,
  }));

describe("Rebalancing: Ist und Ziel je Topf (KAN-65, KAN-191)", () => {
  it("Beispiel aus dem Plan: 200.000 € gesamt, 67 % / 33 % bei Ziel 60 % / 40 %", () => {
    const r = rebalancingBerechnen(
      [anlage(K_WP, 100_000), anlage(K_WP, 34_000), anlage(K_FEST, 50_000), anlage(K_TAGES, 16_000)],
      TOEPFE,
      HEUTE,
    );
    expect(r.gesamtCent).toBe(20_000_000);
    expect(zahlen(r)).toEqual([
      { name: "Wertpapiere", ist: 134_000, istProzent: 67, ziel: 120_000, differenz: -14_000, ausserhalb: true },
      { name: "Fest- und Tagesgeld", ist: 66_000, istProzent: 33, ziel: 80_000, differenz: 14_000, ausserhalb: true },
    ]);
    expect(r.zielSumme.eq(100)).toBe(true);
  });

  it("markiert einen Topf erst außerhalb des Toleranzbands (KAN-193)", () => {
    // 63 % liegt genau am Rand: noch drin
    const amRand = rebalancingBerechnen([anlage(K_WP, 63_000), anlage(K_FEST, 37_000)], TOEPFE, HEUTE);
    expect(amRand.zeilen.map((z) => z.ausserhalb)).toEqual([false, false]);
    // 63,01 % ist draußen
    const draussen = rebalancingBerechnen([anlage(K_WP, 63_010), anlage(K_FEST, 36_990)], TOEPFE, HEUTE);
    expect(draussen.zeilen.map((z) => z.ausserhalb)).toEqual([true, true]);
    // eigene Toleranz je Topf
    const weit = rebalancingBerechnen(
      [anlage(K_WP, 65_000), anlage(K_FEST, 35_000)],
      [{ ...WERTPAPIERE, toleranz_prozent: "5" }, { ...FEST_TAGES, toleranz_prozent: "2,5" }],
      HEUTE,
    );
    expect(weit.zeilen.map((z) => z.ausserhalb)).toEqual([false, true]);
  });

  it("zählt Schulden, beendete Anlagen und Klassen ohne Topf nicht mit (KAN-194)", () => {
    const r = rebalancingBerechnen(
      [
        anlage(K_WP, 60_000),
        anlage(K_FEST, 40_000),
        anlage(K_SCHULD, 25_000),
        anlage(K_FEST, 10_000, { beendet_am: "2026-12-01" }),
        anlage(K_OHNE, 5_000),
        anlage(K_WP, null),
      ],
      TOEPFE,
      HEUTE,
    );
    expect(r.gesamtCent).toBe(10_000_000);
    expect(r.ohneTopfCent).toBe(500_000);
    expect(r.ohneWert).toBe(1);
    expect(zahlen(r).map((z) => z.differenz)).toEqual([0, 0]);
  });

  it("Töpfe ohne Anlagen stehen mit 0 € da; ohne Vermögen gibt es keine Anteile", () => {
    const leer = rebalancingBerechnen([], TOEPFE, HEUTE);
    expect(zahlen(leer)).toEqual([
      { name: "Wertpapiere", ist: 0, istProzent: null, ziel: 0, differenz: 0, ausserhalb: false },
      { name: "Fest- und Tagesgeld", ist: 0, istProzent: null, ziel: 0, differenz: 0, ausserhalb: false },
    ]);
    const nurWp = rebalancingBerechnen([anlage(K_WP, 1_000)], TOEPFE, HEUTE);
    expect(zahlen(nurWp)[1]).toMatchObject({ ist: 0, istProzent: 0, ziel: 400, differenz: 400, ausserhalb: true });
  });

  it("nennt die Summe der Zielquoten, auch wenn sie nicht 100 % ist", () => {
    const r = rebalancingBerechnen([anlage(K_WP, 1_000)], [WERTPAPIERE, { ...FEST_TAGES, ziel_prozent: "30" }], HEUTE);
    expect(r.zielSumme.eq(90)).toBe(true);
    expect(r.zeilen.map((z) => z.zielCent)).toEqual([60_000, 30_000]);
  });

  it("die Ziele ergeben zusammen auf den Cent die Summe (größte Reste)", () => {
    const quoten = [Big("33.33"), Big("33.33"), Big("33.34")];
    expect(nachQuotenVerteilen(100, quoten).reduce((s, c) => s + c, 0)).toBe(100);
    expect(nachQuotenVerteilen(1, quoten).reduce((s, c) => s + c, 0)).toBe(1);
    const t = nachQuotenVerteilen(1_000_001, [Big(60), Big(40)]);
    expect(t.reduce((s, c) => s + c, 0)).toBe(1_000_001);
    expect(t).toEqual([600_001, 400_000]);
  });
});

describe("Rechner „Ich lege X € an, wohin?“ (KAN-67, KAN-198)", () => {
  const z = (ist: number, ziel: string) => ({ istCent: Math.round(ist * 100), zielProzent: Big(ziel) });
  const euro = (c: number[] | null) => c && c.map((x) => x / 100);

  it("Beispiel aus dem Plan: 5.000 € gehen ganz in Fest- und Tagesgeld", () => {
    expect(euro(neuesGeldVerteilen([z(134_000, "60"), z(66_000, "40")], 500_000))).toEqual([0, 5_000]);
  });

  it("stimmt die Aufteilung schon, geht das Geld nach Zielquote", () => {
    expect(euro(neuesGeldVerteilen([z(60_000, "60"), z(40_000, "40")], 100_000))).toEqual([600, 400]);
  });

  it("reicht das Geld für alle Lücken, ist danach alles genau am Ziel", () => {
    // nachher 120.000: Ziel 72.000 / 48.000 → 12.000 / 8.000
    expect(euro(neuesGeldVerteilen([z(60_000, "60"), z(40_000, "40")], 2_000_000))).toEqual([12_000, 8_000]);
    // ein Topf drüber: nachher 210.000 → Ziel WP 126.000 < 134.000, FT 84.000 − 66.000 = 18.000 > 10.000
    expect(euro(neuesGeldVerteilen([z(134_000, "60"), z(66_000, "40")], 1_000_000))).toEqual([0, 10_000]);
  });

  it("verteilt im Verhältnis zu dem, was fehlt", () => {
    // nachher 101.000: A Ziel 50.500 − 40.000 = 10.500, B 30.300 − 30.000 = 300, C 20.200 − 30.000 < 0
    const t = neuesGeldVerteilen([z(40_000, "50"), z(30_000, "30"), z(30_000, "20")], 100_000)!;
    expect(t.reduce((s, c) => s + c, 0)).toBe(100_000);
    expect(t[2]).toBe(0);
    expect(t[0]).toBeGreaterThan(t[1]);
    expect(euro(t)).toEqual([972.22, 27.78, 0]);
  });

  it("Summe auf den Cent, auch bei krummen Beträgen und drei Töpfen", () => {
    for (const betrag of [1, 2, 99, 333, 1_000_001]) {
      const t = neuesGeldVerteilen([z(10, "33.33"), z(10, "33.33"), z(10, "33.34")], betrag)!;
      expect(t.reduce((s, c) => s + c, 0)).toBe(betrag);
      expect(t.every((c) => c >= 0)).toBe(true);
    }
  });

  it("ohne Vermögen nach Zielquote; ohne Zielquoten kein Vorschlag; 0 € ergibt 0", () => {
    expect(euro(neuesGeldVerteilen([z(0, "60"), z(0, "40")], 100_000))).toEqual([600, 400]);
    expect(neuesGeldVerteilen([z(1_000, "0"), z(0, "0")], 100_000)).toBeNull();
    expect(neuesGeldVerteilen([z(1_000, "60"), z(0, "40")], 0)).toEqual([0, 0]);
  });

  it("Zielquoten unter 100 %: erst die Lücken, der Rest nach Zielquote", () => {
    // nachher 2.000: Ziel A 1.200 − 1.000 = 200, B 600 − 0 = 600 → 800, Rest 200 im Verhältnis 60:30
    const t = neuesGeldVerteilen([z(1_000, "60"), z(0, "30")], 100_000)!;
    expect(t.reduce((s, c) => s + c, 0)).toBe(100_000);
    expect(euro(t)).toEqual([333.33, 666.67]);
  });
});

import { describe, expect, it } from "vitest";
import type { AnlageDaten } from "./aktualisieren";
import type { Klasse, Position, Topf } from "./daten/tabellen";
import { Big } from "./rechnen/dezimal";
import { nachQuotenVerteilen, type RebalancingAnlage, rebalancingBerechnen } from "./rebalancing";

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

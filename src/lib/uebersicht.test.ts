import { describe, expect, it } from "vitest";
import type { AnlageDaten } from "./aktualisieren";
import type { BuchungZeile, Position, WertstandZeile } from "./daten/tabellen";
import type { Eingabeart } from "./rechnen/wert";
import { type KlasseInfo, type UebersichtAnlage, uebersichtBerechnen } from "./uebersicht";

const HEUTE = "2026-12-14";

const WERTPAPIERE: KlasseInfo = { id: 1, name: "Wertpapiere", farbe: "#4c6ef5", reihenfolge: 0, zaehlt_als: "vermoegen" };
const FESTGELD: KlasseInfo = { id: 2, name: "Festgeld", farbe: "#12b886", reihenfolge: 1, zaehlt_als: "vermoegen" };
const TAGESGELD: KlasseInfo = { id: 3, name: "Tagesgeld", farbe: "#fd7e14", reihenfolge: 2, zaehlt_als: "vermoegen" };
const SCHULDEN: KlasseInfo = { id: 9, name: "Schulden", farbe: "#fa5252", reihenfolge: 9, zaehlt_als: "schuld" };

let naechsteId = 1;
function anlage(
  klasse: KlasseInfo,
  eingabeart: Eingabeart,
  p: Partial<Position> & { bank?: string } = {},
  staende: Partial<WertstandZeile>[] = [],
  buchungen: Partial<Omit<BuchungZeile, "im_papierkorb">>[] = [],
): UebersichtAnlage {
  const id = p.id ?? naechsteId++;
  const { bank = "Bank", ...pos } = p;
  const daten: AnlageDaten = {
    position: {
      id,
      konto_id: 1,
      typ_id: 1,
      name: `Anlage ${id}`,
      isin: null,
      waehrung: "EUR",
      erfassung: "einfach",
      zinssatz: null,
      beginn: null,
      faellig_am: null,
      notiz: null,
      reihenfolge: 0,
      im_papierkorb: false,
      beendet_am: null,
      ...pos,
    },
    typ: { id: 1, name: "Typ", eingabeart },
    konto: { id: pos.konto_id ?? 1, bank, name: "Konto", reihenfolge: 0 },
    klasse,
    staende: staende.map((s, i) => ({ id: i + 1, position_id: id, datum: "2026-11-30", stueckzahl: null, kurs: null, betrag: null, umrechnungskurs: null, ...s })),
    buchungen: buchungen.map((b, i) => ({ id: i + 1, position_id: id, datum: "2025-01-01", art: "einzahlung", stueckzahl: null, betrag: 0, im_papierkorb: false, ...b })),
  };
  return { daten, klasse };
}

/** Betrags-Anlage mit einem Wertstand am 30.11.2026. */
const betrag = (klasse: KlasseInfo, cent: number, p: Partial<Position> & { bank?: string } = {}, art: Eingabeart = "betrag_zins") =>
  anlage(klasse, art, p, [{ betrag: cent }], [{ betrag: cent }]);

describe("Übersicht: Summen und Kacheln (KAN-169, KAN-170)", () => {
  it("ohne Anlagen ist die Übersicht leer", () => {
    const u = uebersichtBerechnen([], HEUTE, null);
    expect(u).toMatchObject({ leer: true, gesamtCent: 0, seitPflege: null, imZeitraum: null, kacheln: [], hinweise: [] });
  });

  it("Gesamtvermögen und eine Kachel je Klasse mit Anteil, in der Reihenfolge der Klassen", () => {
    const u = uebersichtBerechnen(
      [betrag(TAGESGELD, 2_000_000), betrag(WERTPAPIERE, 9_000_000, {}, "nur_betrag"), betrag(WERTPAPIERE, 3_000_000, {}, "nur_betrag"), betrag(FESTGELD, 6_000_000)],
      HEUTE,
      "2026-12-01",
    );
    expect(u.leer).toBe(false);
    expect(u.gesamtCent).toBe(20_000_000);
    expect(u.kacheln.map((k) => [k.klasse.name, k.cent, k.anteil?.toFixed(1)])).toEqual([
      ["Wertpapiere", 12_000_000, "60.0"],
      ["Festgeld", 6_000_000, "30.0"],
      ["Tagesgeld", 2_000_000, "10.0"],
    ]);
  });

  it("Schulden mindern das Gesamtvermögen, ihre Kachel hat keinen Anteil", () => {
    const u = uebersichtBerechnen([betrag(WERTPAPIERE, 10_000_000, {}, "nur_betrag"), betrag(SCHULDEN, 2_500_000, {}, "nur_betrag")], HEUTE, null);
    expect(u.gesamtCent).toBe(7_500_000);
    expect(u.kacheln.map((k) => [k.klasse.name, k.cent, k.anteil?.toFixed(0) ?? null])).toEqual([
      ["Wertpapiere", 10_000_000, "100"],
      ["Schulden", 2_500_000, null],
    ]);
  });

  it("Klassen nur mit beendeten Anlagen bekommen keine Kachel", () => {
    const beendet = anlage(FESTGELD, "betrag_zins_laufzeit", { beendet_am: "2026-12-10" }, [{ datum: "2026-12-10", betrag: 0 }]);
    const u = uebersichtBerechnen([betrag(TAGESGELD, 500_000), beendet], HEUTE, null);
    expect(u.kacheln.map((k) => k.klasse.name)).toEqual(["Tagesgeld"]);
  });

  it("Anlagen ohne berechenbaren Wert fehlen in der Summe und werden gezählt", () => {
    const usd = anlage(WERTPAPIERE, "stueck_kurs", { waehrung: "USD" }, [{ stueckzahl: "10", kurs: "50" }]);
    const u = uebersichtBerechnen([usd, betrag(TAGESGELD, 100_000)], HEUTE, null);
    expect(u.gesamtCent).toBe(100_000);
    expect(u.ohneWert).toBe(1);
  });
});

describe("Übersicht: Veränderung (KAN-169)", () => {
  it("seit Jahresbeginn ohne Nachkauf, Prozent auf Anfangswert plus Zuflüsse", () => {
    // 10 Stück zu 100 € am Jahresende, im Juni 5 Stück für 500 € nachgekauft, heute Kurs 110
    const etf = anlage(
      WERTPAPIERE,
      "stueck_kurs",
      {},
      [
        { datum: "2025-12-15", stueckzahl: "10", kurs: "100" },
        { datum: "2026-06-30", stueckzahl: "15", kurs: "100" },
        { datum: "2026-11-30", stueckzahl: "15", kurs: "110" },
      ],
      [
        { datum: "2025-03-01", betrag: 90_000 },
        { datum: "2026-06-30", betrag: 50_000 },
      ],
    );
    const u = uebersichtBerechnen([etf], HEUTE, "2026-11-30");
    // 1.650 − 1.000 − 500 = 150 €; 150 ÷ 1.500 = 10 %
    expect(u.imZeitraum?.cent).toBe(15_000);
    expect(u.imZeitraum?.prozent?.toFixed(1)).toBe("10.0");
  });

  it("seit der letzten Aktualisierung: letzter gegen vorletzten Wertstand", () => {
    const etf = anlage(WERTPAPIERE, "stueck_kurs", {}, [
      { datum: "2026-10-31", stueckzahl: "10", kurs: "100" },
      { datum: "2026-11-30", stueckzahl: "10", kurs: "105" },
    ]);
    const u = uebersichtBerechnen([etf], HEUTE, "2026-11-30");
    expect(u.seitPflege?.cent).toBe(5_000);
    expect(u.seitPflege?.prozent?.toFixed(1)).toBe("5.0");
  });

  it("nur ein Wertstand: keine Veränderung seit der letzten Aktualisierung", () => {
    const u = uebersichtBerechnen([betrag(TAGESGELD, 100_000)], HEUTE, null);
    expect(u.seitPflege).toBeNull();
  });

  it("ausgezahltes Festgeld zählt nur mit seinen Zinsen", () => {
    const fg = anlage(
      FESTGELD,
      "betrag_zins_laufzeit",
      { beendet_am: "2026-12-10" },
      [
        { datum: "2025-12-10", betrag: 3_000_000 },
        { datum: "2026-12-10", betrag: 0 },
      ],
      [
        { datum: "2025-12-10", betrag: 3_000_000 },
        { datum: "2026-12-10", art: "auszahlung", betrag: 3_090_000 },
      ],
    );
    const u = uebersichtBerechnen([fg], HEUTE, "2026-12-10");
    expect(u.gesamtCent).toBe(0);
    expect(u.seitPflege?.cent).toBe(90_000);
    expect(u.imZeitraum?.cent).toBe(90_000);
  });
});

describe("Übersicht: gewählter Zeitraum (KAN-312)", () => {
  // Festgeld 30.000 € von Dez. 2025 bis zur Auszahlung am 10.12.2026; ETF erst ab 2026
  const fg = () =>
    anlage(
      FESTGELD,
      "betrag_zins_laufzeit",
      { beendet_am: "2026-12-10", faellig_am: "2026-12-10" },
      [
        { datum: "2025-12-10", betrag: 3_000_000 },
        { datum: "2026-12-10", betrag: 0 },
      ],
      [
        { datum: "2025-12-10", betrag: 3_000_000 },
        { datum: "2026-12-10", art: "auszahlung", betrag: 3_090_000 },
      ],
    );
  const etf = () =>
    anlage(
      WERTPAPIERE,
      "stueck_kurs",
      {},
      [
        { datum: "2026-03-31", stueckzahl: "10", kurs: "100" },
        { datum: "2026-11-30", stueckzahl: "10", kurs: "120" },
      ],
      [{ datum: "2026-03-31", betrag: 100_000 }],
    );

  it("früheres Jahr: Stand am Stichtag, Kacheln nur mit Anlagen von damals, keine „seit der letzten Aktualisierung“", () => {
    const u = uebersichtBerechnen([fg(), etf()], HEUTE, "2026-12-10", { vortag: "2024-12-31", stichtag: "2025-12-31" });
    expect(u.gesamtCent).toBe(3_000_000);
    expect(u.kacheln.map((k) => [k.klasse.name, k.cent])).toEqual([["Festgeld", 3_000_000]]);
    expect(u.seitPflege).toBeNull();
    // Das Festgeld kam erst im Dezember 2025 dazu: eingezahlt, kein Gewinn
    expect(u.imZeitraum?.cent).toBe(0);
  });

  it("Monat: Veränderung nur in diesem Monat", () => {
    const u = uebersichtBerechnen([etf()], HEUTE, null, { vortag: "2026-10-31", stichtag: "2026-11-30" });
    expect(u.gesamtCent).toBe(120_000);
    expect(u.imZeitraum?.cent).toBe(20_000);
  });

  it("die Hinweise gelten trotzdem für heute", () => {
    const tg = betrag(TAGESGELD, 12_000_000, { bank: "Sparkasse" }, "betrag_zins");
    const u = uebersichtBerechnen([tg], HEUTE, "2026-12-01", { vortag: "2024-12-31", stichtag: "2025-12-31" });
    // Im Jahr 2025 gab es das Tagesgeld noch nicht (Wertstand vom 30.11.2026), der Hinweis kommt trotzdem
    expect(u.gesamtCent).toBe(0);
    expect(u.hinweise).toEqual([{ art: "einlagensicherung", bank: "Sparkasse", cent: 12_000_000 }]);
  });
});

describe("Übersicht: Hinweise (KAN-172, KAN-185, KAN-187)", () => {
  const festgeld = (faellig_am: string, p: Partial<Position> & { bank?: string } = {}) => betrag(FESTGELD, 1_000_000, { faellig_am, ...p }, "betrag_zins_laufzeit");

  it("Festgeld: fällig, in 30 Tagen fällig, später nicht; beendet nie", () => {
    const u = uebersichtBerechnen(
      [
        festgeld("2027-01-13", { name: "in 30 Tagen" }),
        festgeld("2027-01-14", { name: "in 31 Tagen" }),
        festgeld("2026-12-14", { name: "heute" }),
        festgeld("2026-12-01", { name: "beendet", beendet_am: "2026-12-05" }),
        festgeld("2026-12-10", { name: "überfällig" }),
      ],
      HEUTE,
      "2026-12-01",
    );
    expect(u.hinweise.map((h) => [h.art, "name" in h ? h.name : null])).toEqual([
      ["festgeld_faellig", "überfällig"],
      ["festgeld_faellig", "heute"],
      ["festgeld_bald", "in 30 Tagen"],
    ]);
  });

  it("Hinweis mit Name, Bank, Datum, Betrag und Endbetrag (KAN-59); ohne Zinssatz kein Endbetrag", () => {
    const u = uebersichtBerechnen(
      [
        festgeld("2027-01-01", { name: "Festgeld 1 Jahr", bank: "Sparkasse", zinssatz: "3", beginn: "2026-01-01" }),
        festgeld("2026-12-01", { name: "ohne Zins", bank: "Volksbank" }),
      ],
      HEUTE,
      "2026-12-01",
    );
    expect(u.hinweise).toEqual([
      { art: "festgeld_faellig", positionId: expect.any(Number), name: "ohne Zins", bank: "Volksbank", faelligAm: "2026-12-01", betragCent: 1_000_000, endbetragCent: null },
      {
        art: "festgeld_bald",
        tage: 18,
        positionId: expect.any(Number),
        name: "Festgeld 1 Jahr",
        bank: "Sparkasse",
        faelligAm: "2027-01-01",
        betragCent: 1_000_000,
        // 10.000 € + 3 % für 365 Tage
        endbetragCent: 1_030_000,
      },
    ]);
  });

  it("Aktualisierung: nach mehr als 45 Tagen, sonst nicht", () => {
    const tg = betrag(TAGESGELD, 100_000);
    expect(uebersichtBerechnen([tg], HEUTE, "2026-10-29").hinweise).toEqual([{ art: "aktualisierung", seit: "2026-10-29", tage: 46 }]);
    expect(uebersichtBerechnen([tg], HEUTE, "2026-10-30").hinweise).toEqual([]);
  });

  it("Aktualisierung ohne gespeichertes Datum: neuester Wertstand zählt", () => {
    const alt = anlage(TAGESGELD, "betrag_zins", {}, [{ datum: "2026-09-01", betrag: 100 }]);
    expect(uebersichtBerechnen([alt], HEUTE, null).hinweise).toMatchObject([{ art: "aktualisierung", seit: "2026-09-01" }]);
  });

  it("USB-Sicherung (KAN-68): nach mehr als 30 Tagen oder noch nie, sonst nicht", () => {
    const tg = betrag(TAGESGELD, 100_000);
    const usb = (am: string | null | undefined) => uebersichtBerechnen([tg], HEUTE, "2026-12-01", undefined, am).hinweise;
    expect(usb("2026-11-13")).toEqual([{ art: "usb_sicherung", seit: "2026-11-13", tage: 31 }]);
    expect(usb("2026-11-14")).toEqual([]);
    expect(usb(null)).toEqual([{ art: "usb_sicherung", seit: null, tage: null }]);
    // Nicht geprüft (z. B. in anderen Tests): kein Hinweis
    expect(usb(undefined)).toEqual([]);
  });

  it("USB-Sicherung: ohne laufende Anlage kein Hinweis", () => {
    expect(uebersichtBerechnen([], HEUTE, null, undefined, null).hinweise).toEqual([]);
    const beendet = betrag(TAGESGELD, 100_000, { beendet_am: "2026-12-01" });
    expect(uebersichtBerechnen([beendet], HEUTE, "2026-12-01", undefined, null).hinweise).toEqual([]);
  });

  it("USB-Sicherung steht hinter „Zeit für neue Werte“ und vor der Einlagensicherung", () => {
    const u = uebersichtBerechnen([betrag(TAGESGELD, 10_000_001, { bank: "Sparkasse" })], HEUTE, "2026-10-01", undefined, null);
    expect(u.hinweise.map((h) => h.art)).toEqual(["aktualisierung", "usb_sicherung", "einlagensicherung"]);
  });

  it("Einlagensicherung: Fest- und Tagesgeld je Bank über alle Konten, mehr als 100.000 €", () => {
    const u = uebersichtBerechnen(
      [
        betrag(FESTGELD, 6_000_000, { bank: "Bank C", konto_id: 1 }, "betrag_zins_laufzeit"),
        betrag(TAGESGELD, 4_000_001, { bank: " bank c ", konto_id: 2 }),
        betrag(TAGESGELD, 10_000_000, { bank: "Sparkasse" }),
        betrag(WERTPAPIERE, 50_000_000, { bank: "Sparkasse" }, "nur_betrag"),
      ],
      HEUTE,
      "2026-12-01",
    );
    expect(u.hinweise).toEqual([{ art: "einlagensicherung", bank: "Bank C", cent: 10_000_001 }]);
  });
});

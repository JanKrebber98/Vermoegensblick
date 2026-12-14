import { describe, expect, it } from "vitest";
import type { AnlageDaten } from "./aktualisieren";
import type { BuchungZeile, Position, WertstandZeile } from "./daten/tabellen";
import { blattBerechnen, type KlasseInfo, type TypInfo } from "./meineAnlagen";
import { vergleichBerechnen } from "./vergleich";

const HEUTE = "2026-12-14";
const WERTPAPIERE: KlasseInfo = { id: 1, name: "Wertpapiere", farbe: "#4c6ef5", reihenfolge: 0, zaehlt_als: "vermoegen" };
const TAGESGELD: KlasseInfo = { id: 3, name: "Tagesgeld", farbe: "#fd7e14", reihenfolge: 2, zaehlt_als: "vermoegen" };
const SCHULDEN: KlasseInfo = { id: 9, name: "Kredite", farbe: "#fa5252", reihenfolge: 9, zaehlt_als: "schuld" };
const ETF: TypInfo = { id: 10, name: "ETF", eingabeart: "stueck_kurs", reihenfolge: 0, klasse_id: 1 };
const TAGES: TypInfo = { id: 30, name: "Tagesgeld", eingabeart: "betrag_zins", reihenfolge: 0, klasse_id: 3 };
const KREDIT: TypInfo = { id: 90, name: "Kredit", eingabeart: "nur_betrag", reihenfolge: 0, klasse_id: 9 };
const DEPOT = { id: 1, bank: "Sparkasse", name: "Depot", reihenfolge: 0 };
const GIRO = { id: 2, bank: "Volksbank", name: "Konto", reihenfolge: 1 };

let naechsteId = 1;
function anlage(
  typ: TypInfo,
  konto: typeof DEPOT,
  staende: Partial<WertstandZeile>[],
  buchungen: Partial<Omit<BuchungZeile, "im_papierkorb">>[],
  p: Partial<Position> = {},
): AnlageDaten {
  const id = naechsteId++;
  return {
    position: {
      id,
      konto_id: konto.id,
      typ_id: typ.id,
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
      ...p,
    },
    typ: { id: typ.id, name: typ.name, eingabeart: typ.eingabeart },
    konto,
    klasse: null,
    staende: staende.map((s, i) => ({ id: i + 1, position_id: id, datum: "2026-11-30", stueckzahl: null, kurs: null, betrag: null, umrechnungskurs: null, ...s })),
    buchungen: buchungen.map((b, i) => ({ id: i + 1, position_id: id, datum: "2025-01-01", art: "einzahlung", stueckzahl: null, betrag: 0, im_papierkorb: false, ...b })),
  };
}

// ETF im Depot seit 2025: 100 € → 105 € (Ende 2025) → 120 € (2026)
const etf = () =>
  anlage(
    ETF,
    DEPOT,
    [
      { datum: "2025-01-01", stueckzahl: "10", kurs: "10" },
      { datum: "2025-12-31", stueckzahl: "10", kurs: "10.5" },
      { datum: "2026-11-30", stueckzahl: "10", kurs: "12" },
    ],
    [{ datum: "2025-01-01", betrag: 10_000 }],
  );
// Tagesgeld bei der Volksbank erst ab März 2026: 1.000 € → 1.010 €
const tagesgeld = () =>
  anlage(
    TAGES,
    GIRO,
    [
      { datum: "2026-03-01", betrag: 100_000 },
      { datum: "2026-11-30", betrag: 101_000 },
    ],
    [{ datum: "2026-03-01", betrag: 100_000 }],
  );
// Kredit im Depot: wird kleiner, zählt aber nie mit
const kredit = () =>
  anlage(
    KREDIT,
    DEPOT,
    [
      { datum: "2025-01-01", betrag: 500_000 },
      { datum: "2026-11-30", betrag: 400_000 },
    ],
    [{ datum: "2025-01-01", betrag: 500_000 }],
  );

const blatt = (anlagen: AnlageDaten[], vortag: string, stichtag: string) =>
  blattBerechnen({
    anlagen,
    klassen: [WERTPAPIERE, TAGESGELD, SCHULDEN],
    typen: [ETF, TAGES, KREDIT],
    felder: [],
    feldWerte: [],
    ertraege: [],
    heute: HEUTE,
    zeitraum: { vortag, stichtag },
  });
const name = (k: { bank: string; name: string }) => `${k.bank} ${k.name}`;
const kurz = (v: { cent: number; prozent: { toFixed: (n: number) => string } | null } | null) => (v === null ? null : [v.cent, v.prozent?.toFixed(2) ?? null]);

describe("Vergleich mit dem Zeitraum davor (KAN-58)", () => {
  const anlagen = [etf(), tagesgeld(), kredit()];
  const v2026 = vergleichBerechnen(blatt(anlagen, "2025-12-31", HEUTE), blatt(anlagen, "2024-12-31", "2025-12-31"), name);

  it("Gesamt, dann Klassen, dann Konten; Schulden zählen nicht mit", () => {
    expect(v2026.map((z) => [z.art, z.name])).toEqual([
      ["gesamt", "Gesamt"],
      ["klasse", "Wertpapiere"],
      ["klasse", "Tagesgeld"],
      ["konto", "Sparkasse Depot"],
      ["konto", "Volksbank Konto"],
    ]);
  });

  it("2026 gegen 2025 je Zeile, Ein- und Auszahlungen herausgerechnet", () => {
    expect(v2026.map((z) => [z.name, kurz(z.jetzt), kurz(z.davor)])).toEqual([
      // 2026: +15 € (ETF) + 10 € (Tagesgeld) auf 105 € + 1.000 € Basis; 2025: +5 € auf 100 €
      ["Gesamt", [2_500, "2.26"], [500, "5.00"]],
      ["Wertpapiere", [1_500, "14.29"], [500, "5.00"]],
      // Das Tagesgeld gab es 2025 noch nicht: nicht erfasst
      ["Tagesgeld", [1_000, "1.00"], null],
      // Der Kredit im Depot ändert die Veränderung des Depots nicht
      ["Sparkasse Depot", [1_500, "14.29"], [500, "5.00"]],
      ["Volksbank Konto", [1_000, "1.00"], null],
    ]);
  });

  it("Ohne Daten im Zeitraum davor steht überall „nicht erfasst“", () => {
    const v2025 = vergleichBerechnen(blatt(anlagen, "2024-12-31", "2025-12-31"), blatt(anlagen, "2023-12-31", "2024-12-31"), name);
    expect(v2025.map((z) => [z.name, z.davor])).toEqual([
      ["Gesamt", null],
      ["Wertpapiere", null],
      ["Sparkasse Depot", null],
    ]);
  });

  it("Was es nur im Zeitraum davor gab, steht hinten mit „nicht erfasst“ für jetzt", () => {
    const beendet = anlage(TAGES, GIRO, [{ datum: "2025-01-01", betrag: 50_000 }, { datum: "2025-12-31", betrag: 51_000 }], [{ datum: "2025-01-01", betrag: 50_000 }], {
      beendet_am: "2026-01-15",
    });
    const v = vergleichBerechnen(blatt([etf(), beendet], "2025-12-31", HEUTE), blatt([etf(), beendet], "2024-12-31", "2025-12-31"), name);
    expect(v.map((z) => [z.name, kurz(z.jetzt), kurz(z.davor)])).toEqual([
      ["Gesamt", [1_500, "14.29"], [1_500, "2.50"]],
      ["Wertpapiere", [1_500, "14.29"], [500, "5.00"]],
      ["Tagesgeld", null, [1_000, "2.00"]],
      ["Sparkasse Depot", [1_500, "14.29"], [500, "5.00"]],
      ["Volksbank Konto", null, [1_000, "2.00"]],
    ]);
  });

  it("Monate: November gegen Oktober 2026", () => {
    const v = vergleichBerechnen(blatt(anlagen, "2026-10-31", "2026-11-30"), blatt(anlagen, "2026-09-30", "2026-10-31"), name);
    // Im November stiegen ETF (+15 €) und Tagesgeld (+10 €); im Oktober gab es keinen neuen Wertstand: 0 €
    expect(kurz(v[0].jetzt)).toEqual([2_500, "2.26"]);
    expect(kurz(v[0].davor)).toEqual([0, "0.00"]);
  });
});

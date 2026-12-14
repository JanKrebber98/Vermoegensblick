import { describe, expect, it } from "vitest";
import type { AnlageDaten } from "./aktualisieren";
import type { Position, WertstandZeile } from "./daten/tabellen";
import type { Eingabeart } from "./rechnen/wert";
import { auswahlAusText, auswahlText, mitVorjahr, verlaufBerechnen, type VerlaufAnlage, zeitraeume } from "./verlauf";

const HEUTE = "2026-12-14";

let naechsteId = 1;
function anlage(
  staende: Partial<WertstandZeile>[],
  p: Partial<Position> = {},
  { konto = 1, schuld = false, art = "nur_betrag" as Eingabeart } = {},
): VerlaufAnlage {
  const id = p.id ?? naechsteId++;
  const daten: AnlageDaten = {
    position: {
      id,
      konto_id: konto,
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
      ...p,
    },
    typ: { id: 1, name: "Typ", eingabeart: art },
    konto: { id: konto, bank: "Bank", name: "Konto", reihenfolge: 0 },
    klasse: null,
    staende: staende.map((s, i) => ({ id: i + 1, position_id: id, datum: "2026-01-01", stueckzahl: null, kurs: null, betrag: null, umrechnungskurs: null, ...s })),
    buchungen: [],
  };
  return { daten, schuld };
}

describe("Zeiträume (KAN-175)", () => {
  it("je Jahr bis zum laufenden Jahr; das laufende endet heute", () => {
    expect(zeitraeume("2024-05-03", HEUTE, "jahr")).toEqual([
      { anfang: "2024-01-01", stichtag: "2024-12-31", name: "2024", laufend: false },
      { anfang: "2025-01-01", stichtag: "2025-12-31", name: "2025", laufend: false },
      { anfang: "2026-01-01", stichtag: HEUTE, name: "2026", laufend: true },
    ]);
  });

  it("je Monat über den Jahreswechsel, mit dem letzten Tag des Monats (auch Februar im Schaltjahr)", () => {
    const z = zeitraeume("2023-12-20", "2024-03-02", "monat");
    expect(z.map((x) => [x.name, x.stichtag])).toEqual([
      ["Dez. 2023", "2023-12-31"],
      ["Jan. 2024", "2024-01-31"],
      ["Feb. 2024", "2024-02-29"],
      ["März 2024", "2024-03-02"],
    ]);
    expect(z[3].laufend).toBe(true);
  });
});

describe("Verlauf berechnen (KAN-174, KAN-176)", () => {
  it("Gesamtvermögen: Summe am Ende jedes Jahres, Schulden abgezogen", () => {
    const a = anlage([{ datum: "2025-03-01", betrag: 100_000 }, { datum: "2026-06-01", betrag: 150_000 }]);
    const b = anlage([{ datum: "2025-12-31", betrag: 50_000 }]);
    const kredit = anlage([{ datum: "2025-01-01", betrag: 20_000 }], {}, { schuld: true });
    const v = verlaufBerechnen([a, b, kredit], { art: "gesamt" }, "jahr", HEUTE);
    expect(v.map((p) => [p.name, p.cent])).toEqual([
      ["2025", 130_000],
      ["2026", 180_000],
    ]);
  });

  it("Lücke: ohne neuen Wertstand im Zeitraum gilt der letzte bekannte Wert mit „Stand vom …“", () => {
    const a = anlage([{ datum: "2026-09-15", betrag: 100_000 }]);
    const v = verlaufBerechnen([a], { art: "gesamt" }, "monat", HEUTE);
    expect(v.map((p) => [p.name, p.cent, p.standVom])).toEqual([
      ["Sep. 2026", 100_000, null],
      ["Okt. 2026", 100_000, "2026-09-15"],
      ["Nov. 2026", 100_000, "2026-09-15"],
      ["Dez. 2026", 100_000, "2026-09-15"],
    ]);
  });

  it("laufendes Festgeld löst keinen Hinweis „Stand vom …“ aus, ein fälliges schon", () => {
    const fest = anlage([{ datum: "2026-01-10", betrag: 1_000_000 }], { faellig_am: "2026-11-15" }, { art: "betrag_zins_laufzeit" });
    const v = verlaufBerechnen([fest], { art: "gesamt" }, "monat", HEUTE);
    expect(v.find((p) => p.name === "Okt. 2026")?.standVom).toBeNull();
    expect(v.find((p) => p.name === "Nov. 2026")?.standVom).toBe("2026-01-10");
  });

  it("je Konto nur dessen Anlagen; eine einzelne Anlage zählt positiv, auch als Schuld", () => {
    const depot = anlage([{ datum: "2026-02-01", betrag: 70_000 }], {}, { konto: 1 });
    const kredit = anlage([{ datum: "2026-02-01", betrag: 20_000 }], {}, { konto: 2, schuld: true });
    const giro = anlage([{ datum: "2026-02-01", betrag: 5_000 }], {}, { konto: 2 });
    expect(verlaufBerechnen([depot, kredit, giro], { art: "konto", kontoId: 2 }, "jahr", HEUTE).map((p) => p.cent)).toEqual([-15_000]);
    expect(verlaufBerechnen([depot, kredit, giro], { art: "position", positionId: kredit.daten.position.id }, "jahr", HEUTE).map((p) => p.cent)).toEqual([20_000]);
  });

  it("Wertpapier: Stück × Kurs zum jeweiligen Stichtag", () => {
    const etf = anlage(
      [
        { datum: "2026-10-31", stueckzahl: "10", kurs: "100" },
        { datum: "2026-11-30", stueckzahl: "10", kurs: "110" },
      ],
      {},
      { art: "stueck_kurs" },
    );
    expect(verlaufBerechnen([etf], { art: "gesamt" }, "monat", HEUTE).map((p) => p.cent)).toEqual([100_000, 110_000, 110_000]);
  });

  it("beendete Anlage zählt ab dem Ende mit 0", () => {
    const fest = anlage([{ datum: "2025-01-10", betrag: 1_000_000 }], { beendet_am: "2026-03-01" });
    const v = verlaufBerechnen([fest], { art: "gesamt" }, "jahr", HEUTE);
    expect(v.map((p) => p.cent)).toEqual([1_000_000, 0]);
  });

  it("vor dem ersten Wertstand einer Anlage zählt sie nicht; fehlt eine Angabe, wird sie gezählt", () => {
    const alt = anlage([{ datum: "2025-06-01", betrag: 10_000 }]);
    const neu = anlage([{ datum: "2026-06-01", betrag: 5_000 }]);
    const usd = anlage([{ datum: "2026-06-01", betrag: 5_000 }], { waehrung: "USD" });
    const v = verlaufBerechnen([alt, neu, usd], { art: "gesamt" }, "jahr", HEUTE);
    expect(v.map((p) => [p.cent, p.ohneWert])).toEqual([
      [10_000, 0],
      [15_000, 1],
    ]);
  });

  it("ohne Wertstände: keine Punkte; Wertstände nach heute zählen nicht", () => {
    expect(verlaufBerechnen([anlage([])], { art: "gesamt" }, "jahr", HEUTE)).toEqual([]);
    expect(verlaufBerechnen([anlage([{ datum: "2027-01-01", betrag: 1 }])], { art: "gesamt" }, "jahr", HEUTE)).toEqual([]);
  });

  it("Auswahl als Text hin und zurück", () => {
    for (const a of [{ art: "gesamt" }, { art: "konto", kontoId: 3 }, { art: "position", positionId: 7 }] as const) {
      expect(auswahlAusText(auswahlText(a))).toEqual(a);
    }
    expect(auswahlAusText("unsinn")).toEqual({ art: "gesamt" });
  });
});

describe("Zweite Kurve: ein Jahr früher (KAN-184)", () => {
  const a = anlage([
    { datum: "2025-10-31", betrag: 10_000 },
    { datum: "2025-11-30", betrag: 11_000 },
    { datum: "2026-11-30", betrag: 15_000 },
  ]);

  it("je Monat: derselbe Monat im Vorjahr, davor nicht erfasst", () => {
    const v = mitVorjahr(verlaufBerechnen([a], { art: "gesamt" }, "monat", HEUTE), "monat");
    expect(v.length).toBe(15); // Okt. 2025 bis Dez. 2026
    expect(v.slice(0, 12).every((p) => p.vorjahr === null)).toBe(true);
    expect(v.slice(12).map((p) => [p.name, p.cent, p.vorjahr?.name, p.vorjahr?.cent])).toEqual([
      ["Okt. 2026", 11_000, "Okt. 2025", 10_000],
      ["Nov. 2026", 15_000, "Nov. 2025", 11_000],
      ["Dez. 2026", 15_000, "Dez. 2025", 11_000],
    ]);
  });

  it("je Jahr: das Jahr davor", () => {
    const v = mitVorjahr(verlaufBerechnen([a], { art: "gesamt" }, "jahr", HEUTE), "jahr");
    expect(v.map((p) => [p.name, p.vorjahr?.name ?? null, p.vorjahr?.cent ?? null])).toEqual([
      ["2025", null, null],
      ["2026", "2025", 11_000],
    ]);
  });
});

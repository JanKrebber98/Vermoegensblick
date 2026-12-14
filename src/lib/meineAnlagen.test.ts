import { describe, expect, it } from "vitest";
import type { AnlageDaten } from "./aktualisieren";
import type { BuchungZeile, Position, WertstandZeile } from "./daten/tabellen";
import { blattBerechnen, type FeldInfo, faelligkeitStufe, type KlasseInfo, type TypInfo } from "./meineAnlagen";

const HEUTE = "2026-12-14";

const WERTPAPIERE: KlasseInfo = { id: 1, name: "Wertpapiere", farbe: "#4c6ef5", reihenfolge: 0, zaehlt_als: "vermoegen" };
const FESTGELD: KlasseInfo = { id: 2, name: "Festgeld", farbe: "#12b886", reihenfolge: 1, zaehlt_als: "vermoegen" };
const TAGESGELD: KlasseInfo = { id: 3, name: "Tagesgeld", farbe: "#fd7e14", reihenfolge: 2, zaehlt_als: "vermoegen" };
const SCHULDEN: KlasseInfo = { id: 9, name: "Kredite", farbe: "#fa5252", reihenfolge: 9, zaehlt_als: "schuld" };
const KLASSEN = [TAGESGELD, SCHULDEN, WERTPAPIERE, FESTGELD];

const ETF: TypInfo = { id: 10, name: "ETF", eingabeart: "stueck_kurs", reihenfolge: 0, klasse_id: 1 };
const AKTIE: TypInfo = { id: 11, name: "Aktie", eingabeart: "stueck_kurs", reihenfolge: 1, klasse_id: 1 };
const ANLEIHE: TypInfo = { id: 12, name: "Anleihe", eingabeart: "nennwert_kurs_prozent", reihenfolge: 2, klasse_id: 1 };
const KUNST: TypInfo = { id: 13, name: "Kunst", eingabeart: "nur_betrag", reihenfolge: 3, klasse_id: 1 };
const FEST: TypInfo = { id: 20, name: "Festgeld", eingabeart: "betrag_zins_laufzeit", reihenfolge: 0, klasse_id: 2 };
const TAGES: TypInfo = { id: 30, name: "Tagesgeld", eingabeart: "betrag_zins", reihenfolge: 0, klasse_id: 3 };
const KREDIT: TypInfo = { id: 90, name: "Kredit", eingabeart: "nur_betrag", reihenfolge: 0, klasse_id: 9 };
const TYPEN = [AKTIE, ETF, ANLEIHE, KUNST, FEST, TAGES, KREDIT];

const KONTEN = {
  depot: { id: 1, bank: "Sparkasse", name: "Depot", reihenfolge: 0 },
  giro: { id: 2, bank: "Volksbank", name: "Konto", reihenfolge: 1 },
};

let naechsteId = 1;
function anlage(
  typ: TypInfo,
  p: Partial<Position> = {},
  staende: Partial<WertstandZeile>[] = [],
  buchungen: Partial<Omit<BuchungZeile, "im_papierkorb">>[] = [],
  konto = KONTEN.depot,
): AnlageDaten {
  const id = p.id ?? naechsteId++;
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

/** Betrags-Anlage mit einem Wertstand und gleich hoher Einzahlung. */
const betrag = (typ: TypInfo, cent: number, p: Partial<Position> = {}, konto = KONTEN.depot) =>
  anlage(typ, p, [{ betrag: cent }], [{ betrag: cent }], konto);

/** Wertpapier im einfachen Weg: Stück × Kurs, Kaufwert als Einzahlung. */
const wertpapier = (typ: TypInfo, stueck: string, kurs: string, kaufwertCent: number, p: Partial<Position> = {}, konto = KONTEN.depot) =>
  anlage(typ, p, [{ stueckzahl: stueck, kurs }], [{ betrag: kaufwertCent }], konto);

interface Extra {
  felder?: FeldInfo[];
  feldWerte?: { position_id: number; feld_id: number; wert: string | null }[];
  ertraege?: { position_id: number; datum: string; betrag: number }[];
  /** Standard: laufendes Jahr bis heute */
  zeitraum?: { vortag: string; stichtag: string };
}

const blatt = (anlagen: AnlageDaten[], extra: Extra = {}) =>
  blattBerechnen({
    anlagen,
    klassen: KLASSEN,
    typen: TYPEN,
    felder: extra.felder ?? [],
    feldWerte: extra.feldWerte ?? [],
    ertraege: extra.ertraege ?? [],
    heute: HEUTE,
    zeitraum: extra.zeitraum ?? { vortag: "2025-12-31", stichtag: HEUTE },
  });

describe("Meine Anlagen: Wertpapiere (KAN-61)", () => {
  it("Beispiel aus der Skizze: 10 Stück × 10 € → Kurs 10,50 €: Wert 105 €, +5 € bzw. +5 %", () => {
    const b = blatt([wertpapier(ETF, "10", "10.5", 10_000)]);
    const z = b.bloecke[0].tabellen[0].gruppen[0].zeilen[0];
    expect(z.stueck?.toString()).toBe("10");
    expect(z.kaufkurs?.toString()).toBe("10");
    expect(z.kurs?.toString()).toBe("10.5");
    expect(z.einstandCent).toBe(10_000);
    expect(z.wertCent).toBe(10_500);
    expect(z.veraenderung?.cent).toBe(500);
    expect(z.veraenderung?.prozent?.toString()).toBe("5");
    expect(z.standVom).toBe("2026-11-30");
    expect(z.anteil?.toString()).toBe("100");
  });

  it("Typ-Gruppen in der Reihenfolge der Typen, mit Anzahl und Summe; dazu die Summe des Blocks", () => {
    const b = blatt([wertpapier(AKTIE, "1", "50", 4_000), wertpapier(ETF, "10", "10", 9_000), wertpapier(ETF, "5", "20", 10_000)]);
    const t = b.bloecke[0].tabellen[0];
    expect(t.familie).toBe("wertpapier");
    expect(t.gruppen.map((g) => [g.typ.name, g.summe.anzahl, g.summe.wertCent, g.summe.einstandCent, g.summe.veraenderung?.cent])).toEqual([
      ["ETF", 2, 20_000, 19_000, 1_000],
      ["Aktie", 1, 5_000, 4_000, 1_000],
    ]);
    expect(b.bloecke[0].summe).toMatchObject({ anzahl: 3, wertCent: 25_000, einstandCent: 23_000, veraenderung: { cent: 2_000 } });
  });

  it("Anleihe: Nennwert × Kurs in %, Kaufkurs in % vom Nennwert", () => {
    const z = blatt([wertpapier(ANLEIHE, "10000", "98", 9_500_00)]).bloecke[0].tabellen[0].gruppen[0].zeilen[0];
    expect(z.wertCent).toBe(980_000);
    expect(z.kaufkurs?.toString()).toBe("95");
  });

  it("Seit letzter Pflege: Unterschied zum Wertstand davor", () => {
    const a = anlage(ETF, {}, [{ datum: "2026-10-31", stueckzahl: "10", kurs: "10" }, { stueckzahl: "10", kurs: "11" }], [{ betrag: 10_000 }]);
    expect(blatt([a]).bloecke[0].tabellen[0].gruppen[0].zeilen[0].seitPflegeCent).toBe(1_000);
  });

  it("ohne Kurs (nur Betrag im Wertstand) bleibt der Kurs „nicht erfasst“, der Wert zählt", () => {
    const z = blatt([anlage(ETF, {}, [{ betrag: 50_000 }], [{ betrag: 40_000 }])]).bloecke[0].tabellen[0].gruppen[0].zeilen[0];
    expect(z.kurs).toBeNull();
    expect(z.wertCent).toBe(50_000);
  });

  it("eine Klasse mit Wertpapieren und Nur-Betrag-Typ bekommt zwei Tabellen mit eigenen Spalten", () => {
    const b = blatt([wertpapier(ETF, "1", "100", 10_000), betrag(KUNST, 5_000)]);
    expect(b.bloecke[0].tabellen.map((t) => t.familie)).toEqual(["wertpapier", "betrag"]);
    expect(b.bloecke[0].summe.wertCent).toBe(15_000);
  });
});

describe("Meine Anlagen: Festgeld, Tagesgeld, Gesamt (KAN-62)", () => {
  it("Festgeld: Zinsen bis zur Fälligkeit und Tage bis dahin", () => {
    const f = betrag(FEST, 1_000_000, { zinssatz: "3", beginn: "2026-01-01", faellig_am: "2027-01-01" });
    const z = blatt([f]).bloecke[0].tabellen[0].gruppen[0].zeilen[0];
    expect(z.zinsenBisFaelligkeitCent).toBe(30_000);
    expect(z.tageBisFaellig).toBe(18);
    expect(faelligkeitStufe(z.tageBisFaellig)).toBe("bald");
  });

  describe("Zinsrechner (KAN-60)", () => {
    // 10.000 € zu 3 % seit 01.01.2026, angelegt am selben Tag
    const fest = (p: Partial<Position> = {}) =>
      anlage(FEST, { zinssatz: "3", beginn: "2026-01-01", faellig_am: "2027-01-01", ...p }, [{ datum: "2026-01-01", betrag: 1_000_000 }], [{ datum: "2026-01-01", betrag: 1_000_000 }]);
    const zeile = (b: ReturnType<typeof blatt>) => b.bloecke[0].tabellen[0].gruppen[0].zeilen[0];

    it("Festgeld: aufgelaufene Zinsen bis heute (Betrag × Zinssatz × Tage ÷ 365) und Endbetrag", () => {
      const z = zeile(blatt([fest()]));
      // 347 Tage: 10.000 × 3 % × 347 ÷ 365 = 285,21 €
      expect(z.zinsenBisherCent).toBe(28_521);
      expect(z.zinsenBisFaelligkeitCent).toBe(30_000);
      expect(z.endbetragCent).toBe(1_030_000);
    });

    it("in einem früheren Zeitraum: Zinsen bis zu dessen Stichtag", () => {
      const z = zeile(blatt([fest()], { zeitraum: { vortag: "2026-05-31", stichtag: "2026-06-30" } }));
      // 180 Tage: 147,95 €
      expect(z.zinsenBisherCent).toBe(14_795);
      expect(z.endbetragCent).toBe(1_030_000);
    });

    it("nach der Fälligkeit wachsen die Zinsen nicht weiter", () => {
      const z = zeile(blatt([fest({ faellig_am: "2026-07-01" })]));
      // 181 Tage bis zur Fälligkeit: 148,77 €
      expect(z.zinsenBisherCent).toBe(14_877);
      expect(z.zinsenBisherCent).toBe(z.zinsenBisFaelligkeitCent);
      expect(z.endbetragCent).toBe(1_014_877);
    });

    it("ohne Zinssatz: nicht erfasst (Fest- und Tagesgeld)", () => {
      const f = zeile(blatt([fest({ zinssatz: null })]));
      expect([f.zinsenBisherCent, f.zinsenBisFaelligkeitCent, f.endbetragCent]).toEqual([null, null, null]);
      expect(zeile(blatt([betrag(TAGES, 2_000_000)])).zinsenProJahrCent).toBeNull();
    });

    it("Summen über die bekannten Zinsen; ganz ohne: nicht erfasst", () => {
      const s = blatt([fest(), fest({ zinssatz: "2" }), fest({ zinssatz: null })]).bloecke[0].summe;
      expect(s.zinsenBisFaelligkeitCent).toBe(30_000 + 20_000);
      expect(s.endbetragCent).toBe(1_030_000 + 1_020_000);
      expect(s.zinsenBisherCent).toBe(28_521 + 19_014);
      const t = blatt([betrag(TAGES, 2_000_000, { zinssatz: "2.5" }), betrag(TAGES, 1_000_000, { zinssatz: "1" })]).bloecke[0].summe;
      expect(t.zinsenProJahrCent).toBe(50_000 + 10_000);
      expect(blatt([fest({ zinssatz: null })]).bloecke[0].summe.zinsenBisherCent).toBeNull();
    });
  });

  it("Fälligkeit farbig: ab 30 Tagen vorher „bald“, ab dem Tag selbst „fällig“ (KAN-186)", () => {
    expect(faelligkeitStufe(31)).toBeNull();
    expect(faelligkeitStufe(30)).toBe("bald");
    expect(faelligkeitStufe(1)).toBe("bald");
    expect(faelligkeitStufe(0)).toBe("faellig");
    expect(faelligkeitStufe(-5)).toBe("faellig");
    expect(faelligkeitStufe(null)).toBeNull();
  });

  it("Tagesgeld: Zinsen pro Jahr aus Betrag × Zinssatz", () => {
    const z = blatt([betrag(TAGES, 2_000_000, { zinssatz: "2.5" })]).bloecke[0].tabellen[0].gruppen[0].zeilen[0];
    expect(z.zinsenProJahrCent).toBe(50_000);
  });

  it("Blöcke in der Reihenfolge der Klassen, Anteile je Zeile und Block", () => {
    const b = blatt([betrag(TAGES, 2_000_000), betrag(FEST, 6_000_000), wertpapier(ETF, "100", "120", 1_000_000)]);
    expect(b.bloecke.map((x) => [x.klasse.name, x.summe.wertCent, x.summe.anteil?.toFixed(0)])).toEqual([
      ["Wertpapiere", 1_200_000, "13"],
      ["Festgeld", 6_000_000, "65"],
      ["Tagesgeld", 2_000_000, "22"],
    ]);
  });

  it("Gesamt: Summe Einstand → Summe Wert, Veränderung in € und %", () => {
    const b = blatt([betrag(TAGES, 2_000_000), wertpapier(ETF, "100", "120", 1_000_000)]);
    expect(b.gesamt.einstandCent).toBe(3_000_000);
    expect(b.gesamt.wertCent).toBe(3_200_000);
    expect(b.gesamt.veraenderung?.cent).toBe(200_000);
    expect(b.gesamt.veraenderung?.prozent?.toFixed(2)).toBe("6.67");
  });

  it("Schulden stehen getrennt, zählen nicht ins Gesamt und mindern nur das Nettovermögen", () => {
    const b = blatt([betrag(TAGES, 5_000_000), betrag(KREDIT, 1_000_000)]);
    expect(b.bloecke.map((x) => x.klasse.name)).toEqual(["Tagesgeld"]);
    expect(b.schulden.map((x) => [x.klasse.name, x.summe.wertCent, x.summe.anteil])).toEqual([["Kredite", 1_000_000, null]]);
    expect(b.gesamt.wertCent).toBe(5_000_000);
    expect(b.bloecke[0].summe.anteil?.toString()).toBe("100");
    expect(b.schuldenCent).toBe(1_000_000);
    expect(b.nettoCent).toBe(4_000_000);
  });

  it("Anlagen ohne Wert fehlen in den Summen und werden gezählt", () => {
    const ohne = anlage(ETF, { waehrung: "USD" }, [{ stueckzahl: "1", kurs: "100" }]);
    const b = blatt([ohne, betrag(TAGES, 1_000)]);
    expect(b.bloecke[0].tabellen[0].gruppen[0].zeilen[0].wertCent).toBeNull();
    expect(b.bloecke[0].summe.ohneWert).toBe(1);
    expect(b.gesamt).toMatchObject({ wertCent: 1_000, ohneWert: 1 });
  });

  it("beendete Anlagen stehen nicht in den Blöcken, Anlagen ausgeblendeter Typen gar nicht", () => {
    const fertig = betrag(FEST, 1_000, { beendet_am: "2026-06-01" });
    const geloescht = betrag({ ...ETF, id: 99 }, 1_000);
    const b = blatt([fertig, geloescht, betrag(TAGES, 2_000)]);
    expect(b.beendet).toEqual([fertig]);
    expect(b.bloecke.map((x) => x.klasse.name)).toEqual(["Tagesgeld"]);
  });
});

describe("Meine Anlagen: nach Bank (KAN-63)", () => {
  it("je Konto Summe und Anzahl je Typ in der Reihenfolge der Klassen und Typen, aufgeklappt dieselben Blöcke", () => {
    const b = blatt([
      wertpapier(AKTIE, "1", "100", 10_000),
      wertpapier(ETF, "1", "100", 10_000),
      wertpapier(ETF, "1", "100", 10_000),
      betrag(TAGES, 50_000, {}, KONTEN.giro),
      betrag(KREDIT, 20_000, {}, KONTEN.giro),
    ]);
    expect(b.konten.map((k) => [k.konto.bank, k.nettoCent, k.anzahlJeTyp.map((x) => `${x.typ.name} (${x.anzahl})`).join(", ")])).toEqual([
      ["Sparkasse", 30_000, "ETF (2), Aktie (1)"],
      ["Volksbank", 30_000, "Tagesgeld (1), Kredit (1)"],
    ]);
    expect(b.konten[1].bloecke.map((x) => x.klasse.name)).toEqual(["Tagesgeld", "Kredite"]);
    // Anteil bleibt der Anteil am ganzen Vermögen
    expect(b.konten[1].bloecke[0].summe.anteil?.toFixed(0)).toBe("63");
  });
});

describe("Meine Anlagen: eigene Felder als Spalten (KAN-64)", () => {
  it("nur Felder der Typen in der Tabelle, in ihrer Reihenfolge; Werte je Zeile", () => {
    const ter: FeldInfo = { id: 1, typ_id: ETF.id, name: "TER", feldart: "prozent", reihenfolge: 1 };
    const ertrag: FeldInfo = { id: 2, typ_id: ETF.id, name: "Ertrag", feldart: "auswahl", reihenfolge: 0 };
    const zins: FeldInfo = { id: 3, typ_id: TAGES.id, name: "Bonuszins bis", feldart: "datum", reihenfolge: 0 };
    const etf = wertpapier(ETF, "1", "100", 10_000);
    const aktie = wertpapier(AKTIE, "1", "100", 10_000);
    const b = blatt([etf, aktie, betrag(TAGES, 1_000)], { felder: [ter, ertrag, zins], feldWerte: [{ position_id: etf.position.id, feld_id: 1, wert: "0.2" }] });
    const t = b.bloecke[0].tabellen[0];
    expect(t.felder.map((f) => f.name)).toEqual(["Ertrag", "TER"]);
    expect(t.felder[1].feldJeTyp.get(ETF.id)).toBe(1);
    expect(t.felder[1].feldJeTyp.has(AKTIE.id)).toBe(false);
    expect(t.gruppen[0].zeilen[0].felder.get(1)).toBe("0.2");
    expect(b.bloecke[1].tabellen[0].felder.map((f) => f.name)).toEqual(["Bonuszins bis"]);
  });

  it("gleicher Name und gleiche Feldart in zwei Typen: eine gemeinsame Spalte", () => {
    const terEtf: FeldInfo = { id: 1, typ_id: ETF.id, name: "TER", feldart: "prozent", reihenfolge: 0 };
    const terAktie: FeldInfo = { id: 2, typ_id: AKTIE.id, name: "ter ", feldart: "prozent", reihenfolge: 0 };
    const terText: FeldInfo = { id: 3, typ_id: AKTIE.id, name: "TER", feldart: "text", reihenfolge: 1 };
    const b = blatt([wertpapier(ETF, "1", "100", 10_000), wertpapier(AKTIE, "1", "100", 10_000)], { felder: [terEtf, terAktie, terText] });
    const spalten = b.bloecke[0].tabellen[0].felder;
    expect(spalten.map((s) => [s.name, s.feldart, [...s.feldJeTyp]])).toEqual([
      ["TER", "prozent", [[ETF.id, 1], [AKTIE.id, 2]]],
      ["TER", "text", [[AKTIE.id, 3]]],
    ]);
  });
});

describe("Meine Anlagen: Zeitraum (KAN-57)", () => {
  const erste = (b: ReturnType<typeof blatt>) => b.bloecke[0].tabellen[0].gruppen[0].zeilen[0];

  it("Veränderung im Zeitraum ohne Nachkauf, in % von Anfangswert plus Zufluss; „seit Kauf“ bleibt", () => {
    // 31.12.2025: 10 × 100 = 1.000 €; 15.06.2026 Nachkauf 1.000 € (einfacher Weg: Einzahlung); 30.11.2026: 20 × 110 = 2.200 €
    const a = anlage(
      ETF,
      {},
      [
        { datum: "2025-12-31", stueckzahl: "10", kurs: "100" },
        { datum: "2026-11-30", stueckzahl: "20", kurs: "110" },
      ],
      [
        { datum: "2025-01-01", betrag: 80_000 },
        { datum: "2026-06-15", betrag: 100_000 },
      ],
    );
    const z = erste(blatt([a]));
    expect(z.zeitraum?.cent).toBe(20_000);
    expect(z.zeitraum?.prozent?.toString()).toBe("10");
    expect(z.veraenderung?.cent).toBe(40_000);
    expect(blatt([a]).gesamt.zeitraum).toMatchObject({ cent: 20_000 });
  });

  it("vergangener Zeitraum: Werte am Stichtag; später angelegte Anlagen fehlen, später beendete sind noch da", () => {
    const etf = anlage(ETF, {}, [{ datum: "2025-06-30", stueckzahl: "10", kurs: "100" }, { datum: "2026-06-30", stueckzahl: "10", kurs: "120" }], [{ datum: "2025-06-30", betrag: 100_000 }]);
    const neu = betrag(TAGES, 5_000, {}, KONTEN.giro);
    neu.staende[0].datum = "2026-03-01";
    neu.buchungen[0].datum = "2026-03-01";
    const fest = anlage(FEST, { beendet_am: "2026-02-01" }, [{ datum: "2025-02-01", betrag: 1_000_000 }, { datum: "2026-02-01", betrag: 0 }], [{ datum: "2025-02-01", betrag: 1_000_000 }]);
    const b = blatt([etf, neu, fest], { zeitraum: { vortag: "2024-12-31", stichtag: "2025-12-31" } });
    expect(b.bloecke.map((x) => [x.klasse.name, x.summe.wertCent])).toEqual([
      ["Wertpapiere", 100_000],
      ["Festgeld", 1_000_000],
    ]);
    expect(b.beendet).toEqual([]);
    expect(blatt([etf, neu, fest]).beendet).toEqual([fest]);
  });

  it("Erträge im Zeitraum je Zeile und in den Summen; Spalte nur, wenn Erträge erfasst sind", () => {
    const etf = wertpapier(ETF, "1", "100", 10_000);
    const e = [
      { position_id: etf.position.id, datum: "2026-03-01", betrag: 1_500 },
      { position_id: etf.position.id, datum: "2025-03-01", betrag: 9_999 },
    ];
    const b = blatt([etf], { ertraege: e });
    expect(b.mitErtraegen).toBe(true);
    expect(erste(b).ertraegeCent).toBe(1_500);
    expect(b.gesamt.ertraegeCent).toBe(1_500);
    expect(blatt([etf]).mitErtraegen).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { Big } from "./dezimal";
import { festgeldZinsen, standVom, tageZwischen, zinsen, zinsenProJahr, zinsertragBeiFaelligkeit } from "./zinsen";
import { veraenderungImZeitraum } from "./veraenderung";
import { wertAm, type Wertstand } from "./wert";

describe("zinsen: Betrag × Zinssatz × Tage ÷ 365", () => {
  it("10.000 € zu 3 % über 365 Tage = 300,00 €", () => {
    expect(zinsen(Big(10000), "3", 365).toString()).toBe("300");
  });

  it("anteilig für weniger Tage", () => {
    // 10.000 € × 3 % × 73 / 365 = 60 €
    expect(zinsen(Big(10000), "3", 73).toString()).toBe("60");
  });
});

describe("tageZwischen", () => {
  it("zählt Kalendertage, auch über Schaltjahr und Sommerzeit", () => {
    expect(tageZwischen("2026-01-01", "2027-01-01")).toBe(365);
    expect(tageZwischen("2028-01-01", "2029-01-01")).toBe(366);
    expect(tageZwischen("2026-03-28", "2026-03-30")).toBe(2);
  });
});

describe("festgeldZinsen", () => {
  const festgeld = { betrag: Big(10000), zinssatz: "3", beginn: "2026-01-01", faelligAm: "2027-01-01" };

  it("trennt Zinsen bis heute und bis zur Fälligkeit", () => {
    const z = festgeldZinsen(festgeld, "2026-07-02");
    // 182 Tage
    expect(z?.bisHeute.toFixed(2)).toBe("149.59");
    expect(z?.bisFaelligkeit.toString()).toBe("300");
  });

  it("nach der Fälligkeit wachsen die Zinsen bis heute nicht weiter", () => {
    expect(festgeldZinsen(festgeld, "2027-06-01")?.bisHeute.toString()).toBe("300");
  });

  it("vor Beginn sind noch keine Zinsen aufgelaufen", () => {
    expect(festgeldZinsen(festgeld, "2025-12-01")?.bisHeute.toString()).toBe("0");
  });

  it("Fälligkeit vor Beginn: nicht berechenbar statt negativer Zinsen (KAN-287)", () => {
    expect(festgeldZinsen({ ...festgeld, faelligAm: "2025-06-01" }, "2026-07-02")).toBeNull();
  });

  it("ohne Zinssatz, Beginn oder Fälligkeit: nicht berechenbar", () => {
    expect(festgeldZinsen({ ...festgeld, zinssatz: null }, "2026-07-02")).toBeNull();
    expect(festgeldZinsen({ ...festgeld, beginn: null }, "2026-07-02")).toBeNull();
    expect(festgeldZinsen({ ...festgeld, faelligAm: null }, "2026-07-02")).toBeNull();
  });
});

describe("zinsertragBeiFaelligkeit", () => {
  it("ausgezahlter Betrag − Einstand", () => {
    expect(zinsertragBeiFaelligkeit(1030000, Big(10000)).toString()).toBe("300");
  });
});

describe("Tagesgeld", () => {
  it("Zinsen pro Jahr = Betrag × Zinssatz", () => {
    expect(zinsenProJahr(Big(20000), "2.5").toString()).toBe("500");
  });

  it("Differenz ohne Ein- und Auszahlung zählt als Zinsen", () => {
    const tagesgeld = {
      art: "betrag_zins" as const,
      waehrung: "EUR",
      staende: [
        { datum: "2026-01-31", stueckzahl: null, kurs: null, betrag: 2000000, umrechnungskurs: null },
        { datum: "2026-02-28", stueckzahl: null, kurs: null, betrag: 2504200, umrechnungskurs: null },
      ],
      buchungen: [{ datum: "2026-02-15", art: "einzahlung" as const, stueckzahl: null, betrag: 500000 }],
    };
    expect(veraenderungImZeitraum(tagesgeld, "2026-01-31", "2026-02-28")?.toString()).toBe("42");
  });
});

describe("Lücken: Stand vom …", () => {
  const staende: Wertstand[] = [
    { datum: "2026-10-31", stueckzahl: null, kurs: null, betrag: 100000, umrechnungskurs: null },
    { datum: "2026-12-31", stueckzahl: null, kurs: null, betrag: 120000, umrechnungskurs: null },
  ];

  it("Monat ohne Wertstand liefert den Vormonatswert und dessen Datum", () => {
    const november = wertAm("nur_betrag", "EUR", staende, "2026-11-30");
    expect(november.erfasst && november.euro.toString()).toBe("1000");
    expect(standVom(november, "2026-11-01")).toBe("2026-10-31");
  });

  it("kein Hinweis, wenn im Zeitraum gepflegt wurde", () => {
    const dezember = wertAm("nur_betrag", "EUR", staende, "2026-12-31");
    expect(standVom(dezember, "2026-12-01")).toBeNull();
  });

  it("kein Hinweis, wenn gar kein Wert erfasst ist", () => {
    expect(standVom(wertAm("nur_betrag", "EUR", [], "2026-12-31"), "2026-12-01")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { Big } from "./dezimal";
import type { Buchung } from "./einstand";
import {
  ertraegeBis,
  gesamtrendite,
  type PositionDaten,
  seitKauf,
  seitLetzterPflege,
  veraenderungImZeitraum,
} from "./veraenderung";
import type { Wertstand } from "./wert";

function stand(datum: string, stueckzahl: string, kurs: string): Wertstand {
  return { datum, stueckzahl, kurs, betrag: null, umrechnungskurs: null };
}
function betragStand(datum: string, betrag: number): Wertstand {
  return { datum, stueckzahl: null, kurs: null, betrag, umrechnungskurs: null };
}
function b(datum: string, art: Buchung["art"], betrag: number, stueckzahl: string | null = null): Buchung {
  return { datum, art, stueckzahl, betrag };
}
const s = (d: ReturnType<typeof veraenderungImZeitraum>) => d?.toString() ?? null;

describe("seitKauf", () => {
  it("Skizzen-Beispiel: Wert 105 €, Einstand 100 € → +5 € / +5 %", () => {
    const v = seitKauf(Big(105), Big(100));
    expect(v.euro.toString()).toBe("5");
    expect(v.prozent?.toString()).toBe("5");
  });

  it("Verlust wird negativ", () => {
    const v = seitKauf(Big(90), Big(100));
    expect(v.euro.toString()).toBe("-10");
    expect(v.prozent?.toString()).toBe("-10");
  });

  it("Einstand 0: Prozent nicht berechenbar", () => {
    expect(seitKauf(Big(50), Big(0)).prozent).toBeNull();
  });
});

describe("veraenderungImZeitraum", () => {
  const ohneNachkauf: PositionDaten = {
    art: "stueck_kurs",
    waehrung: "EUR",
    staende: [stand("2026-11-30", "10", "10"), stand("2026-12-31", "10", "10.5")],
    buchungen: [b("2026-11-01", "kauf", 10000, "10")],
  };

  it("Wert am Ende − Wert am Anfang", () => {
    expect(s(veraenderungImZeitraum(ohneNachkauf, "2026-11-30", "2026-12-31"))).toBe("5");
  });

  it("ein Nachkauf im Monat verändert die Veränderung nicht (genauer Weg)", () => {
    const mitNachkauf: PositionDaten = {
      ...ohneNachkauf,
      staende: [stand("2026-11-30", "10", "10"), stand("2026-12-31", "15", "10.5")],
      buchungen: [...ohneNachkauf.buchungen, b("2026-12-15", "kauf", 5250, "5")],
    };
    expect(s(veraenderungImZeitraum(mitNachkauf, "2026-11-30", "2026-12-31"))).toBe("5");
  });

  it("ein Nachkauf im Monat verändert die Veränderung nicht (einfacher Weg)", () => {
    const einfach: PositionDaten = {
      art: "stueck_kurs",
      waehrung: "EUR",
      staende: [stand("2026-11-30", "10", "10"), stand("2026-12-31", "15", "10.5")],
      buchungen: [b("2026-11-01", "einzahlung", 10000), b("2026-12-31", "einzahlung", 5250)],
    };
    expect(s(veraenderungImZeitraum(einfach, "2026-11-30", "2026-12-31"))).toBe("5");
  });

  it("ein Verkauf zählt nicht als Verlust", () => {
    const verkauf: PositionDaten = {
      ...ohneNachkauf,
      staende: [stand("2026-11-30", "10", "10"), stand("2026-12-31", "6", "10.5")],
      buchungen: [...ohneNachkauf.buchungen, b("2026-12-15", "verkauf", 4200, "4")],
    };
    // 63 − 100 + 42 = 5
    expect(s(veraenderungImZeitraum(verkauf, "2026-11-30", "2026-12-31"))).toBe("5");
  });

  it("Festgeld: Einzahlung im Zeitraum ist kein Gewinn, Zinsen schon", () => {
    const festgeld: PositionDaten = {
      art: "betrag_zins",
      waehrung: "EUR",
      staende: [betragStand("2026-01-31", 1000000), betragStand("2026-02-28", 1502000)],
      buchungen: [b("2026-01-01", "einzahlung", 1000000), b("2026-02-10", "einzahlung", 500000)],
    };
    expect(s(veraenderungImZeitraum(festgeld, "2026-01-31", "2026-02-28"))).toBe("20");
  });

  it("Buchungen am Anfangstag stecken schon im Anfangswert und zählen nicht", () => {
    const p: PositionDaten = {
      art: "nur_betrag",
      waehrung: "EUR",
      staende: [betragStand("2026-01-31", 150000), betragStand("2026-02-28", 160000)],
      buchungen: [b("2026-01-01", "einzahlung", 100000), b("2026-01-31", "einzahlung", 50000)],
    };
    expect(s(veraenderungImZeitraum(p, "2026-01-31", "2026-02-28"))).toBe("100");
  });

  it("Position im Zeitraum neu angelegt: Anfangswert 0, die Einzahlung gleicht aus", () => {
    const neu: PositionDaten = {
      art: "nur_betrag",
      waehrung: "EUR",
      staende: [betragStand("2026-12-10", 100000), betragStand("2026-12-31", 101000)],
      buchungen: [b("2026-12-10", "einzahlung", 100000)],
    };
    expect(s(veraenderungImZeitraum(neu, "2026-11-30", "2026-12-31"))).toBe("10");
  });

  it("Einzahlung zwischen altem Wertstand und Zeitraumanfang ist kein Gewinn (KAN-285)", () => {
    const p: PositionDaten = {
      art: "nur_betrag",
      waehrung: "EUR",
      staende: [betragStand("2026-01-01", 100000), betragStand("2026-04-01", 160000)],
      buchungen: [b("2026-02-01", "einzahlung", 50000)],
    };
    expect(s(veraenderungImZeitraum(p, "2026-03-01", "2026-04-30"))).toBe("100");
  });

  it("Einzahlung vor dem ersten Wertstand, der im Zeitraum liegt, ist kein Gewinn (KAN-285)", () => {
    const p: PositionDaten = {
      art: "nur_betrag",
      waehrung: "EUR",
      staende: [betragStand("2026-03-15", 52000)],
      buchungen: [b("2026-02-01", "einzahlung", 50000)],
    };
    expect(s(veraenderungImZeitraum(p, "2026-03-01", "2026-03-31"))).toBe("20");
  });

  it("Einzahlung nach dem letzten Wertstand im Zeitraum ist kein Verlust (KAN-285)", () => {
    const p: PositionDaten = {
      art: "nur_betrag",
      waehrung: "EUR",
      staende: [betragStand("2026-01-01", 100000), betragStand("2026-03-01", 100000)],
      buchungen: [b("2026-03-15", "einzahlung", 50000)],
    };
    expect(s(veraenderungImZeitraum(p, "2026-03-01", "2026-03-31"))).toBe("0");
  });

  it("ohne Wert am Ende: nicht berechenbar", () => {
    expect(veraenderungImZeitraum(ohneNachkauf, "2026-10-01", "2026-10-31")).toBeNull();
  });

  it("fehlt am Anfang eine Angabe: nicht berechenbar statt falsch", () => {
    const luecke: PositionDaten = {
      ...ohneNachkauf,
      staende: [{ ...stand("2026-11-30", "10", "10"), kurs: null }, stand("2026-12-31", "10", "10.5")],
    };
    expect(veraenderungImZeitraum(luecke, "2026-11-30", "2026-12-31")).toBeNull();
  });
});

describe("seitLetzterPflege", () => {
  it("Wert − Wert beim vorherigen Wertstand", () => {
    const p: PositionDaten = {
      art: "stueck_kurs",
      waehrung: "EUR",
      staende: [stand("2026-10-31", "10", "9"), stand("2026-11-30", "10", "10"), stand("2026-12-31", "10", "10.5")],
      buchungen: [],
    };
    expect(seitLetzterPflege(p, "2026-12-31")?.toString()).toBe("5");
    expect(seitLetzterPflege(p, "2026-12-15")?.toString()).toBe("10");
  });

  it("ein Nachkauf seit der letzten Pflege zählt nicht als Gewinn", () => {
    const p: PositionDaten = {
      art: "stueck_kurs",
      waehrung: "EUR",
      staende: [stand("2026-11-30", "10", "10"), stand("2026-12-31", "15", "10.5")],
      buchungen: [b("2026-12-31", "einzahlung", 5250)],
    };
    expect(seitLetzterPflege(p, "2026-12-31")?.toString()).toBe("5");
  });

  it("mit nur einem Wertstand: nicht berechenbar", () => {
    const p: PositionDaten = { art: "nur_betrag", waehrung: "EUR", staende: [betragStand("2026-12-31", 100)], buchungen: [] };
    expect(seitLetzterPflege(p, "2026-12-31")).toBeNull();
  });
});

describe("gesamtrendite", () => {
  it("(Wert − Einstand + realisierte Gewinne + Erträge) ÷ Einstand, in Prozent", () => {
    // Wert 1.732,50, Einstand 1.650, realisiert 100, Dividenden 42,50 → 225 / 1.650
    const r = gesamtrendite({ wert: Big("1732.5"), einstand: Big(1650), realisiert: Big(100), ertraege: Big("42.5") });
    expect(r?.toFixed(4)).toBe("13.6364");
  });

  it("Einstand 0: nicht berechenbar", () => {
    expect(gesamtrendite({ wert: Big(0), einstand: Big(0), realisiert: Big(100), ertraege: Big(0) })).toBeNull();
  });
});

describe("ertraegeBis", () => {
  it("summiert die Erträge (brutto) bis zum Stichtag", () => {
    const e = [
      { datum: "2026-06-15", betrag: 4210 },
      { datum: "2026-12-15", betrag: 4040 },
      { datum: "2027-06-15", betrag: 5000 },
    ];
    expect(ertraegeBis(e, "2026-12-31").toString()).toBe("82.5");
  });
});

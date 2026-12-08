import { describe, expect, it } from "vitest";
import { leseBetragCent, leseDatum, leseDezimal, leseKurs, leseStueckzahl } from "./eingabe";

function wert<T>(e: { ok: true; wert: T } | { ok: false; fehler: string }): T {
  if (!e.ok) throw new Error(`Erwartet gültig, bekam Fehler: ${e.fehler}`);
  return e.wert;
}

function text(e: ReturnType<typeof leseDezimal>): string {
  return wert(e).toString();
}

describe("leseDezimal: Komma und Punkt", () => {
  it.each([
    ["1234,56", "1234.56"],
    ["1234,5", "1234.5"],
    ["1.234,56", "1234.56"],
    ["1.234.567,8", "1234567.8"],
    ["1234.56", "1234.56"],
    ["1,234.56", "1234.56"],
    ["0,5", "0.5"],
    [",5", "0.5"],
    ["5,", "5"],
    ["42", "42"],
    ["0", "0"],
  ])("%s → %s", (eingabe, erwartet) => {
    expect(text(leseDezimal(eingabe))).toBe(erwartet);
  });

  it("liest einen einzelnen Punkt mit genau drei Ziffern als Tausenderpunkt", () => {
    expect(text(leseDezimal("1.234"))).toBe("1234");
    expect(text(leseDezimal("12.500"))).toBe("12500");
  });

  it("liest einen Punkt ohne gültige Tausendergruppe als Dezimalpunkt", () => {
    expect(text(leseDezimal("1.5"))).toBe("1.5");
    expect(text(leseDezimal("98.40"))).toBe("98.4");
    expect(text(leseDezimal("1234.567"))).toBe("1234.567");
  });

  it("ignoriert Leerzeichen, Euro- und Prozentzeichen", () => {
    expect(text(leseDezimal(" 1 234,56 € "))).toBe("1234.56");
    expect(text(leseDezimal("1 234,56 €"))).toBe("1234.56");
    expect(text(leseDezimal("3,5 %"))).toBe("3.5");
  });

  it("versteht Plus, Bindestrich und echtes Minuszeichen", () => {
    expect(text(leseDezimal("+5,00"))).toBe("5");
    expect(text(leseDezimal("-5,25"))).toBe("-5.25");
    expect(text(leseDezimal("−5,25"))).toBe("-5.25");
  });

  it.each(["", "   ", "abc", "1,234,567", "1.23.4", "1,2,3", "12a", "--5", "1.234,5.6", "€", "1 2,3.4"])(
    "lehnt „%s“ ab",
    (eingabe) => {
      const e = leseDezimal(eingabe);
      expect(e.ok).toBe(false);
    },
  );

  it("gibt eine verständliche Meldung bei leerer Eingabe", () => {
    const e = leseDezimal("");
    expect(e.ok).toBe(false);
    if (!e.ok) expect(e.fehler).toBe("Bitte gib eine Zahl ein.");
  });
});

describe("leseBetragCent", () => {
  it.each([
    ["1.234,56", 123456],
    ["1234,5", 123450],
    ["100", 10000],
    ["0,01", 1],
    ["-42,10", -4210],
    ["0", 0],
  ])("%s → %i Cent", (eingabe, cent) => {
    expect(wert(leseBetragCent(eingabe))).toBe(cent);
  });

  it("rundet mehr als zwei Nachkommastellen kaufmännisch", () => {
    expect(wert(leseBetragCent("2,345"))).toBe(235);
    expect(wert(leseBetragCent("2,344"))).toBe(234);
    expect(wert(leseBetragCent("-2,345"))).toBe(-235);
  });

  it("lehnt Beträge außerhalb des sicheren Ganzzahlbereichs ab", () => {
    expect(leseBetragCent("999999999999999999").ok).toBe(false);
  });
});

describe("leseStueckzahl", () => {
  it("liefert Dezimaltext mit Punkt", () => {
    expect(wert(leseStueckzahl("3,452118"))).toBe("3.452118");
    expect(wert(leseStueckzahl("150"))).toBe("150");
    expect(wert(leseStueckzahl("10,500"))).toBe("10.5");
  });

  it("lehnt mehr als 6 Nachkommastellen ab", () => {
    const e = leseStueckzahl("1,1234567");
    expect(e.ok).toBe(false);
    if (!e.ok) expect(e.fehler).toBe("Höchstens 6 Stellen nach dem Komma.");
  });

  it("zählt Nullen am Ende nicht als Nachkommastellen", () => {
    expect(wert(leseStueckzahl("1,1234560"))).toBe("1.123456");
  });

  it("fragt bei „3.452“ nach, statt still 3452 daraus zu machen (KAN-286)", () => {
    const e = leseStueckzahl("3.452");
    expect(e.ok).toBe(false);
    if (!e.ok) expect(e.fehler).toBe("Bitte schreib die Zahl mit Komma, z. B. 3,452.");
  });

  it("versteht eindeutige Tausenderpunkte weiterhin", () => {
    expect(wert(leseStueckzahl("1.500,5"))).toBe("1500.5");
    expect(wert(leseStueckzahl("1.234.567"))).toBe("1234567");
  });

  it("lehnt negative Stückzahlen ab", () => {
    expect(leseStueckzahl("-3").ok).toBe(false);
  });
});

describe("leseKurs", () => {
  it("liefert Dezimaltext mit bis zu 4 Nachkommastellen", () => {
    expect(wert(leseKurs("98,40"))).toBe("98.4");
    expect(wert(leseKurs("0,1234"))).toBe("0.1234");
    expect(wert(leseKurs("1.234,5678"))).toBe("1234.5678");
  });

  it("lehnt mehr als 4 Nachkommastellen ab", () => {
    const e = leseKurs("1,12345");
    expect(e.ok).toBe(false);
    if (!e.ok) expect(e.fehler).toBe("Höchstens 4 Stellen nach dem Komma.");
  });

  it("fragt bei „12.345“ nach (KAN-286)", () => {
    expect(leseKurs("12.345").ok).toBe(false);
  });

  it("lehnt negative Kurse ab", () => {
    expect(leseKurs("-1").ok).toBe(false);
  });
});

describe("leseDatum", () => {
  it.each([
    ["15.03.2027", "2027-03-15"],
    ["5.3.2027", "2027-03-05"],
    ["15.03.27", "2027-03-15"],
    ["01.01.95", "1995-01-01"],
    ["01.01.36", "2036-01-01"],
    ["01.01.37", "1937-01-01"],
    [" 01.01.2026 ", "2026-01-01"],
    ["2027-03-15", "2027-03-15"],
    ["29.02.2028", "2028-02-29"],
  ])("%s → %s", (eingabe, iso) => {
    // zweistellige Jahre: bis 10 Jahre nach „heute“ 20xx, sonst 19xx (KAN-286)
    expect(wert(leseDatum(eingabe, "2026-12-08"))).toBe(iso);
  });

  it.each(["", "31.02.2027", "29.02.2027", "32.01.2027", "15.13.2027", "15.03.", "15/03/2027", "2027-02-30", "1.1.1"])(
    "lehnt „%s“ ab",
    (eingabe) => {
      expect(leseDatum(eingabe).ok).toBe(false);
    },
  );

  it("nennt das erwartete Format im Fehler", () => {
    const e = leseDatum("morgen");
    expect(e.ok).toBe(false);
    if (!e.ok) expect(e.fehler).toBe("Bitte ein Datum wie 15.03.2027 eingeben.");
  });
});

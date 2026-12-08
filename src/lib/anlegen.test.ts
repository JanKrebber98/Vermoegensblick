import { describe, expect, it } from "vitest";
import { type AnlageEingabe, anlagePruefen, LEERE_EINGABE } from "./anlegen";
import { Big } from "./rechnen/dezimal";
import { einstandAm } from "./rechnen/einstand";
import { festgeldZinsen } from "./rechnen/zinsen";
import { wertAm } from "./rechnen/wert";

const HEUTE = "2026-12-08";
const ETF = { id: 1, eingabeart: "stueck_kurs" as const };
const ANLEIHE = { id: 7, eingabeart: "nennwert_kurs_prozent" as const };
const FESTGELD = { id: 5, eingabeart: "betrag_zins_laufzeit" as const };
const TAGESGELD = { id: 6, eingabeart: "betrag_zins" as const };
const GIRO = { id: 8, eingabeart: "nur_betrag" as const };

const eingabe = (e: Partial<AnlageEingabe>): AnlageEingabe => ({ ...LEERE_EINGABE, konto_id: 2, name: "MSCI World", ...e });

function ok(e: AnlageEingabe, felder: Parameters<typeof anlagePruefen>[1] = []) {
  const r = anlagePruefen(e, felder, HEUTE);
  if (!r.ok) throw new Error(JSON.stringify(r.fehler));
  return r.anlage;
}
function fehler(e: AnlageEingabe, felder: Parameters<typeof anlagePruefen>[1] = []) {
  const r = anlagePruefen(e, felder, HEUTE);
  if (r.ok) throw new Error("erwartet Fehler");
  return r.fehler;
}

describe("Pflichtangaben (KAN-27)", () => {
  it("ohne Typ, Konto und Name: je eine Meldung", () => {
    const f = fehler({ ...LEERE_EINGABE });
    expect(Object.keys(f).sort()).toEqual(["konto", "name", "typ"]);
  });

  it("Wertpapier: Stückzahl und Kurs sind Pflicht, der Rest nicht", () => {
    const f = fehler(eingabe({ typ: ETF }));
    expect(f).toEqual({ stueck: "Bitte gib die Stückzahl ein.", kurs: "Bitte gib den aktuellen Kurs ein." });
  });

  it("Betrags-Art: nur der Betrag ist Pflicht", () => {
    expect(fehler(eingabe({ typ: GIRO }))).toEqual({ betrag: "Bitte gib den aktuellen Betrag ein." });
  });

  it("„3.452“ als Stückzahl ist unklar und wird nicht still als 3452 gelesen", () => {
    expect(fehler(eingabe({ typ: ETF, stueck: "3.452", kurs: "100" })).stueck).toContain("Komma");
  });

  it("beim Nennwert ist „10.000“ eindeutig zehntausend", () => {
    expect(ok(eingabe({ typ: ANLEIHE, stueck: "10.000", kurs: "100" })).wertstand.stueckzahl).toBe("10000");
  });
});

describe("Wertpapiere: einfacher Weg (KAN-27)", () => {
  it("Stück und Kurs ergeben den Wertstand, der Kaufwert eine Einzahlung", () => {
    const a = ok(eingabe({ typ: ETF, stueck: "12,5", kurs: "98,40", kauf: "1.000", isin: " ie00b4l5y983 " }));
    expect(a.position).toEqual({
      konto_id: 2,
      typ_id: 1,
      name: "MSCI World",
      isin: "IE00B4L5Y983",
      erfassung: "einfach",
      zinssatz: null,
      beginn: null,
      faellig_am: null,
    });
    expect(a.wertstand).toEqual({ datum: HEUTE, stueckzahl: "12.5", kurs: "98.4", betrag: null });
    expect(a.buchung).toEqual({ datum: HEUTE, art: "einzahlung", stueckzahl: null, betrag: 100000 });
  });

  it("ohne Kaufwert zählt der heutige Wert als Kaufwert", () => {
    expect(ok(eingabe({ typ: ETF, stueck: "10", kurs: "98,40" })).buchung?.betrag).toBe(98400);
  });

  it("Kaufkurs statt Kaufwert: Stück × Kaufkurs, auf Cent gerundet", () => {
    const a = ok(eingabe({ typ: ETF, stueck: "3,333", kurs: "100", kaufArt: "kurs", kauf: "90,005" }));
    expect(a.buchung?.betrag).toBe(29999); // 3,333 × 90,005 = 299,986665 €
  });

  it("Anleihe: Nennwert × Kurs in %", () => {
    const a = ok(eingabe({ typ: ANLEIHE, stueck: "10.000", kurs: "98,5", kaufArt: "kurs", kauf: "97" }));
    expect(a.wertstand).toMatchObject({ stueckzahl: "10000", kurs: "98.5" });
    expect(a.buchung?.betrag).toBe(970000);
  });

  it("Kaufwert 0 (z. B. geschenkt): keine Buchung", () => {
    expect(ok(eingabe({ typ: ETF, stueck: "1", kurs: "10", kauf: "0" })).buchung).toBeNull();
  });
});

describe("Wertpapiere: genauer Weg (KAN-27)", () => {
  it("erste Buchung ist ein Kauf mit Stückzahl am Kaufdatum", () => {
    const a = ok(eingabe({ typ: ETF, stueck: "10", kurs: "100", kauf: "900", erfassung: "genau", kaufdatum: "15.03.2024" }));
    expect(a.position.erfassung).toBe("genau");
    expect(a.buchung).toEqual({ datum: "2024-03-15", art: "kauf", stueckzahl: "10", betrag: 90000 });
  });

  it("auch ein geschenktes Wertpapier (0 €) bekommt einen Kauf mit Stückzahl (KAN-296)", () => {
    const a = ok(eingabe({ typ: ETF, stueck: "10", kurs: "50", kauf: "0", erfassung: "genau" }));
    expect(a.buchung).toEqual({ datum: HEUTE, art: "kauf", stueckzahl: "10", betrag: 0 });
    expect(ok(eingabe({ typ: ETF, stueck: "10", kurs: "0", erfassung: "genau" })).buchung).toMatchObject({ art: "kauf", stueckzahl: "10", betrag: 0 });
  });

  it("ohne Kaufdatum gilt heute; ein Datum in der Zukunft geht nicht", () => {
    expect(ok(eingabe({ typ: ETF, stueck: "1", kurs: "10", erfassung: "genau" })).buchung?.datum).toBe(HEUTE);
    expect(fehler(eingabe({ typ: ETF, stueck: "1", kurs: "10", erfassung: "genau", kaufdatum: "01.01.2030" })).kaufdatum).toContain(
      "Zukunft",
    );
  });

  it("Betrags-Arten kennen keinen genauen Weg", () => {
    const a = ok(eingabe({ typ: GIRO, betrag: "1.234,56", erfassung: "genau" }));
    expect(a.position.erfassung).toBe("einfach");
    expect(a.buchung?.art).toBe("einzahlung");
  });
});

describe("Betrags-Arten (KAN-27)", () => {
  it("Festgeld mit Zins und Laufzeit; die Einzahlung steht am Beginn", () => {
    const a = ok(eingabe({ typ: FESTGELD, betrag: "10.000", zinssatz: "3,25", beginn: "01.06.2026", faellig: "01.06.2027" }));
    expect(a.position).toMatchObject({ zinssatz: "3.25", beginn: "2026-06-01", faellig_am: "2027-06-01" });
    expect(a.wertstand).toEqual({ datum: HEUTE, stueckzahl: null, kurs: null, betrag: 1000000 });
    expect(a.buchung).toEqual({ datum: "2026-06-01", art: "einzahlung", stueckzahl: null, betrag: 1000000 });
  });

  it("Beginn in der Vergangenheit: Rechenkern sieht Einstand, Wert und Zinsen seit Beginn (KAN-296)", () => {
    const a = ok(eingabe({ typ: FESTGELD, betrag: "10.000", zinssatz: "3,65", beginn: "08.12.2025", faellig: "08.12.2027" }));
    const e = einstandAm([a.buchung!], HEUTE);
    expect(e.ok && e.einstand.toFixed(2)).toBe("10000.00");
    const w = wertAm("betrag_zins_laufzeit", "EUR", [{ ...a.wertstand, umrechnungskurs: null }], HEUTE);
    expect(w.erfasst && w.euro.toFixed(2)).toBe("10000.00");
    const z = festgeldZinsen(
      { betrag: Big(a.wertstand.betrag!).div(100), zinssatz: a.position.zinssatz, beginn: a.position.beginn, faelligAm: a.position.faellig_am },
      HEUTE,
    );
    expect(z).not.toBeNull();
    expect(z!.bisHeute.toFixed(2)).toBe("365.00"); // 10.000 € × 3,65 % × 365/365
  });

  it("Wertpapier im einfachen Weg: Einstand = Kaufwert, Stückzahl im Wertstand (KAN-296)", () => {
    const a = ok(eingabe({ typ: ETF, stueck: "10", kurs: "120", kauf: "1.000" }));
    const e = einstandAm([a.buchung!], HEUTE);
    expect(e.ok && e.einstand.toFixed(2)).toBe("1000.00");
    const w = wertAm("stueck_kurs", "EUR", [{ ...a.wertstand, umrechnungskurs: null }], HEUTE);
    expect(w.erfasst && w.euro.toFixed(2)).toBe("1200.00");
  });

  it("ein Beginn in der Zukunft: Einzahlung heute, damit der Einstand schon zählt", () => {
    expect(ok(eingabe({ typ: FESTGELD, betrag: "100", beginn: "01.01.2027" })).buchung?.datum).toBe(HEUTE);
  });

  it("Fälligkeit vor dem Beginn geht nicht", () => {
    expect(fehler(eingabe({ typ: FESTGELD, betrag: "100", beginn: "01.06.2026", faellig: "01.01.2026" })).faellig).toContain("nach dem Beginn");
  });

  it("Tagesgeld: Zinssatz freiwillig; ein Zinssatz von 325 % ist ein Tippfehler", () => {
    expect(ok(eingabe({ typ: TAGESGELD, betrag: "5000" })).position.zinssatz).toBeNull();
    expect(fehler(eingabe({ typ: TAGESGELD, betrag: "5000", zinssatz: "325" })).zinssatz).toContain("Prozent");
  });

  it("Zins und Laufzeit werden bei Arten ohne Zins nicht gespeichert", () => {
    const a = ok(eingabe({ typ: GIRO, betrag: "10", zinssatz: "2", beginn: "01.01.2026" }));
    expect(a.position).toMatchObject({ zinssatz: null, beginn: null });
  });

  it("negativer Betrag: Hinweis auf die Klasse Schulden", () => {
    expect(fehler(eingabe({ typ: GIRO, betrag: "-500" })).betrag).toContain("Schulden");
  });
});

describe("Freiwillige Felder (KAN-27)", () => {
  const FELDER = [
    { id: 11, feldart: "prozent" as const, auswahlwerte: null },
    { id: 12, feldart: "betrag" as const, auswahlwerte: null },
    { id: 13, feldart: "ja_nein" as const, auswahlwerte: null },
    { id: 14, feldart: "auswahl" as const, auswahlwerte: ["ausschüttend", "thesaurierend"] },
  ];

  it("gespeichert wird nur, was ausgefüllt ist; Betrag in Cent", () => {
    const a = ok(eingabe({ typ: ETF, stueck: "1", kurs: "1", felder: { 11: "0,2", 12: "50", 14: "" } }), FELDER);
    expect(a.feldwerte).toEqual([
      { feld_id: 11, wert: "0.2" },
      { feld_id: 12, wert: "5000" },
    ]);
  });

  it("ein nicht beantwortetes Ja/Nein bleibt leer, ein abgehaktes wird gespeichert", () => {
    expect(ok(eingabe({ typ: ETF, stueck: "1", kurs: "1" }), FELDER).feldwerte).toEqual([]);
    expect(ok(eingabe({ typ: ETF, stueck: "1", kurs: "1", felder: { 13: "1" } }), FELDER).feldwerte).toEqual([{ feld_id: 13, wert: "1" }]);
  });

  it("ungültige Angabe: Meldung am Feld", () => {
    expect(fehler(eingabe({ typ: ETF, stueck: "1", kurs: "1", felder: { 14: "jährlich" } }), FELDER)).toHaveProperty("feld14");
  });
});

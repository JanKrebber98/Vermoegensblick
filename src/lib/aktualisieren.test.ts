import { describe, expect, it } from "vitest";
import {
  type AnlageDaten,
  erledigt,
  festgeldEndbetragCent,
  karteAuswerten,
  kartenArt,
  kartenDesLaufs,
  type KartenEingabe,
  kaufwertVorschlag,
  LEERE_KARTE,
  umbuchungsZiele,
  vorbelegen,
  zusammenfassen,
  zusammenfassungText,
} from "./aktualisieren";
import { einstandAm } from "./rechnen/einstand";
import { seitLetzterPflege } from "./rechnen/veraenderung";
import type { BuchungZeile, Position, WertstandZeile } from "./daten/tabellen";
import type { Eingabeart } from "./rechnen/wert";

const HEUTE = "2026-12-08";
/** Die Anzeige setzt ein geschütztes Leerzeichen vor „€“. */
const ohneNbsp = (s: string) => s.replace(/ /g, " ");

let naechsteId = 1;
function anlage(
  eingabeart: Eingabeart,
  p: Partial<Position> = {},
  staende: Partial<WertstandZeile>[] = [],
  buchungen: Partial<Omit<BuchungZeile, "im_papierkorb">>[] = [],
): AnlageDaten {
  const id = p.id ?? naechsteId++;
  return {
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
      ...p,
    },
    typ: { id: 1, name: "Typ", eingabeart },
    konto: { id: p.konto_id ?? 1, bank: "Bank", name: "Depot", reihenfolge: 0 },
    klasse: { zaehlt_als: "vermoegen" },
    staende: staende.map((s, i) => ({ id: i + 1, position_id: id, datum: "2026-11-03", stueckzahl: null, kurs: null, betrag: null, umrechnungskurs: null, ...s })),
    buchungen: buchungen.map((b, i) => ({ id: i + 1, position_id: id, datum: "2026-01-01", art: "einzahlung", stueckzahl: null, betrag: 0, im_papierkorb: false, ...b })),
  };
}

const eingabe = (x: Partial<KartenEingabe>): KartenEingabe => ({ ...LEERE_KARTE, ...x });

/** ETF im einfachen Weg: 10 Stück, Kaufwert 900 €, zuletzt Kurs 95. */
const etf = (p: Partial<Position> = {}) =>
  anlage("stueck_kurs", p, [{ stueckzahl: "10", kurs: "95" }], [{ art: "einzahlung", betrag: 90000 }]);

describe("Welche Karte (KAN-44, KAN-46, KAN-47)", () => {
  it("Wertpapiere, Betrags-Arten, Festgeld nur fällig", () => {
    expect(kartenArt(anlage("stueck_kurs"), HEUTE)).toBe("wertpapier");
    expect(kartenArt(anlage("nennwert_kurs_prozent"), HEUTE)).toBe("wertpapier");
    expect(kartenArt(anlage("nur_betrag"), HEUTE)).toBe("betrag");
    expect(kartenArt(anlage("betrag_zins"), HEUTE)).toBe("betrag");
    expect(kartenArt(anlage("betrag_zins_laufzeit", { faellig_am: "2027-06-01" }), HEUTE)).toBeNull();
    expect(kartenArt(anlage("betrag_zins_laufzeit", { faellig_am: HEUTE }), HEUTE)).toBe("festgeld");
    // ohne Fälligkeit: wie Tagesgeld nach dem Betrag fragen
    expect(kartenArt(anlage("betrag_zins_laufzeit"), HEUTE)).toBe("betrag");
    expect(kartenArt(anlage("nur_betrag", { beendet_am: "2026-10-01" }), HEUTE)).toBeNull();
  });

  it("erledigt ist, was nach dem Start einen Wertstand bekam; erledigte bleiben in der Liste", () => {
    const lauf = { begonnen: HEUTE, wertstand_ab: 1 };
    const offen = anlage("nur_betrag", {}, [{}]);
    const fertig = anlage("betrag_zins_laufzeit", { faellig_am: "2027-12-08" }, [{}, { datum: HEUTE }]);
    const laeuft = anlage("betrag_zins_laufzeit", { faellig_am: "2027-12-08" }, [{}]);
    expect(erledigt(offen, lauf)).toBe(false);
    expect(erledigt(fertig, lauf)).toBe(true);
    expect(kartenDesLaufs([offen, fertig, laeuft], lauf, HEUTE)).toEqual([offen, fertig]);
  });
});

describe("Wertpapier-Karte (KAN-45)", () => {
  it("nur neuer Kurs: neuer Wertstand mit heutigem Datum, keine Buchung", () => {
    const a = etf();
    expect(vorbelegen(a, "wertpapier", HEUTE)).toMatchObject({ stueck: "10", kurs: "" });
    const r = karteAuswerten(a, "wertpapier", eingabe({ kurs: "98,40", stueck: "10" }), HEUTE);
    expect(r).toMatchObject({
      ok: true,
      warnung: null,
      ergebnis: { wertstand: { datum: HEUTE, stueckzahl: "10", kurs: "98.4", betrag: null }, buchungen: [], position: null },
    });
  });

  it("fehlender Kurs ist ein Fehler, ein 10-mal höherer Kurs eine Warnung", () => {
    expect(karteAuswerten(etf(), "wertpapier", eingabe({ stueck: "10" }), HEUTE)).toEqual({ ok: false, fehler: { kurs: "Bitte gib den Kurs vom Auszug ein." } });
    const r = karteAuswerten(etf(), "wertpapier", eingabe({ kurs: "950", stueck: "10" }), HEUTE);
    expect(r.ok && r.warnung).toBe("Der Kurs ist 10-mal höher als zuletzt. Tippfehler?");
  });

  it("einfacher Weg, Nachkauf: Vorschlag alter Kaufwert + zusätzliche Stück × Kurs, Differenz als Einzahlung", () => {
    const a = etf();
    const e = eingabe({ kurs: "100", stueck: "12" });
    expect(kaufwertVorschlag(a, e, HEUTE)).toBe(110000);
    const ohne = karteAuswerten(a, "wertpapier", e, HEUTE);
    expect(ohne).toMatchObject({ ok: false, fehler: { kaufwert: expect.any(String) } });
    const r = karteAuswerten(a, "wertpapier", { ...e, kaufwert: "1.100,00" }, HEUTE);
    if (!r.ok) throw new Error("erwartet ok");
    expect(r.ergebnis.buchungen).toEqual([{ datum: HEUTE, art: "einzahlung", stueckzahl: null, betrag: 20000 }]);
    // Nachkauf zählt nie als Gewinn: Einstand 1.100 €, Wert 12 × 100 € = 1.200 € → +100 € wie vorher
    const nachher = einstandAm([...a.buchungen, ...r.ergebnis.buchungen], HEUTE);
    expect(nachher.ok && nachher.einstand.toString()).toBe("1100");
  });

  it("einfacher Weg, Teilverkauf: Kaufwert anteilig gesenkt, Differenz als Auszahlung", () => {
    const a = etf();
    const e = eingabe({ kurs: "100", stueck: "5" });
    expect(kaufwertVorschlag(a, e, HEUTE)).toBe(45000);
    const r = karteAuswerten(a, "wertpapier", { ...e, kaufwert: "450" }, HEUTE);
    expect(r.ok && r.ergebnis.buchungen).toEqual([{ datum: HEUTE, art: "auszahlung", stueckzahl: null, betrag: 45000 }]);
  });

  it("genauer Weg: Kauf bzw. Verkauf mit Stückzahl und Betrag laut Abrechnung", () => {
    const a = anlage("stueck_kurs", { erfassung: "genau" }, [{ stueckzahl: "10", kurs: "95" }], [{ art: "kauf", stueckzahl: "10", betrag: 90000 }]);
    expect(kaufwertVorschlag(a, eingabe({ kurs: "100", stueck: "12" }), HEUTE)).toBeNull();
    const kauf = karteAuswerten(a, "wertpapier", eingabe({ kurs: "100", stueck: "12,5", abrechnung: "251,90" }), HEUTE);
    expect(kauf.ok && kauf.ergebnis.buchungen).toEqual([{ datum: HEUTE, art: "kauf", stueckzahl: "2.5", betrag: 25190 }]);
    const verkauf = karteAuswerten(a, "wertpapier", eingabe({ kurs: "100", stueck: "4", abrechnung: "" }), HEUTE);
    expect(verkauf).toMatchObject({ ok: false, fehler: { abrechnung: expect.stringContaining("Verkauf") } });
    const v = karteAuswerten(a, "wertpapier", eingabe({ kurs: "100", stueck: "4", abrechnung: "600" }), HEUTE);
    expect(v.ok && v.ergebnis.buchungen).toEqual([{ datum: HEUTE, art: "verkauf", stueckzahl: "6", betrag: 60000 }]);
  });

  it("Anleihe: Nennwert und Kurs in %; Vorschlag rechnet den Kurs in Prozent", () => {
    const a = anlage("nennwert_kurs_prozent", {}, [{ stueckzahl: "10000", kurs: "98" }], [{ art: "einzahlung", betrag: 980000 }]);
    expect(kaufwertVorschlag(a, eingabe({ kurs: "99", stueck: "15.000" }), HEUTE)).toBe(980000 + 495000);
  });
});

describe("Tagesgeld- und Betrags-Karte (KAN-46)", () => {
  const tagesgeld = () => anlage("betrag_zins", {}, [{ betrag: 1000000 }], [{ art: "einzahlung", betrag: 1000000 }]);

  it("voreingestellt keine Ein-/Auszahlung: Differenz ist Zinsen, keine Buchung", () => {
    const r = karteAuswerten(tagesgeld(), "betrag", eingabe({ betrag: "10.025,00" }), HEUTE);
    if (!r.ok) throw new Error("erwartet ok");
    expect(r.ergebnis.wertstand).toMatchObject({ datum: HEUTE, betrag: 1002500 });
    expect(r.ergebnis.buchungen).toEqual([]);
  });

  it("eingezahlt bzw. abgehoben wird zur Buchung, die Veränderung bleibt die Zinsen", () => {
    const a = tagesgeld();
    const r = karteAuswerten(a, "betrag", eingabe({ betrag: "12.025", bewegung: "ein", bewegungBetrag: "2.000" }), HEUTE);
    if (!r.ok) throw new Error("erwartet ok");
    expect(r.ergebnis.buchungen).toEqual([{ datum: HEUTE, art: "einzahlung", stueckzahl: null, betrag: 200000 }]);
    const v = seitLetzterPflege(
      { art: "betrag_zins", waehrung: "EUR", staende: [...a.staende, r.ergebnis.wertstand], buchungen: [...a.buchungen, ...r.ergebnis.buchungen] },
      HEUTE,
    );
    expect(v?.toString()).toBe("25");
    const aus = karteAuswerten(a, "betrag", eingabe({ betrag: "9.000", bewegung: "aus", bewegungBetrag: "" }), HEUTE);
    expect(aus).toMatchObject({ ok: false, fehler: { bewegungBetrag: "Wie viel hast du abgehoben?" } });
  });
});

describe("Festgeld-Karte (KAN-46)", () => {
  const festgeld = () =>
    anlage(
      "betrag_zins_laufzeit",
      { zinssatz: "3", beginn: "2025-12-01", faellig_am: "2026-12-01" },
      [{ datum: "2025-12-01", betrag: 1000000 }],
      [{ datum: "2025-12-01", art: "einzahlung", betrag: 1000000 }],
    );

  it("Vorschlag: Betrag plus Zinsen bis zur Fälligkeit", () => {
    expect(festgeldEndbetragCent(festgeld(), HEUTE)).toBe(1030000);
    expect(vorbelegen(festgeld(), "festgeld", HEUTE)).toMatchObject({ betrag: "10300,00", zinssatz: "3" });
  });

  it("ausgezahlt: Auszahlung, Wert 0, Anlage endet; die Zinsen sind Gewinn, keine Ertrag-Zeile", () => {
    const r = karteAuswerten(festgeld(), "festgeld", eingabe({ festgeld: "ausgezahlt", betrag: "10.300" }), HEUTE);
    if (!r.ok) throw new Error("erwartet ok");
    expect(r.ergebnis).toMatchObject({
      wertstand: { betrag: 0 },
      buchungen: [{ datum: HEUTE, art: "auszahlung", stueckzahl: null, betrag: 1030000 }],
      position: { beendet_am: HEUTE },
      ziel: null,
    });
    const e = einstandAm([...festgeld().buchungen, ...r.ergebnis.buchungen], HEUTE);
    // Einstand −300 € bei Wert 0: seit Kauf +300 € Gewinn
    expect(e.ok && e.einstand.toString()).toBe("-300");
  });

  it("verlängert: neue Laufzeit ab der alten Fälligkeit, neuer Betrag ohne Buchung", () => {
    const r = karteAuswerten(festgeld(), "festgeld", eingabe({ festgeld: "verlaengert", betrag: "10.300", zinssatz: "2,5", faellig: "01.12.2027" }), HEUTE);
    expect(r).toMatchObject({
      ok: true,
      ergebnis: { wertstand: { betrag: 1030000 }, buchungen: [], position: { beginn: "2026-12-01", faellig_am: "2027-12-01", zinssatz: "2.5" } },
    });
    const ohne = karteAuswerten(festgeld(), "festgeld", eingabe({ festgeld: "verlaengert", betrag: "10.300", faellig: "01.12.2026" }), HEUTE);
    expect(ohne).toMatchObject({ ok: false, fehler: { faellig: "Die neue Fälligkeit muss in der Zukunft liegen." } });
  });

  it("umgebucht: Auszahlung hier, Einzahlung in der Zielanlage; Ziele sind laufende Betrags-Arten in Euro", () => {
    const f = festgeld();
    const tg = anlage("betrag_zins", { id: 900 });
    expect(umbuchungsZiele([f, tg, etf(), anlage("nur_betrag", { beendet_am: "2026-01-01" })], f)).toEqual([tg]);
    expect(karteAuswerten(f, "festgeld", eingabe({ festgeld: "umgebucht", betrag: "10.300" }), HEUTE)).toMatchObject({
      ok: false,
      fehler: { ziel: expect.any(String) },
    });
    const r = karteAuswerten(f, "festgeld", eingabe({ festgeld: "umgebucht", betrag: "10.300", ziel: 900 }), HEUTE);
    expect(r.ok && r.ergebnis.ziel).toEqual({ position_id: 900, buchung: { datum: HEUTE, art: "einzahlung", stueckzahl: null, betrag: 1030000 } });
  });

  it("umgebucht, die Einzahlung steht im Ziel schon: keine zweite Einzahlung; verlängert braucht mehr als 0 € (KAN-297)", () => {
    const f = festgeld();
    const r = karteAuswerten(f, "festgeld", eingabe({ festgeld: "umgebucht", betrag: "10.300", ziel: 900, zielSchonGebucht: true }), HEUTE);
    expect(r.ok && r.ergebnis).toMatchObject({ buchungen: [{ art: "auszahlung", betrag: 1030000 }], ziel: null });
    expect(karteAuswerten(f, "festgeld", eingabe({ festgeld: "verlaengert", betrag: "0", faellig: "01.12.2027" }), HEUTE)).toMatchObject({
      ok: false,
      fehler: { betrag: "Der Betrag muss größer als 0 sein." },
    });
    const schuld = { ...anlage("nur_betrag"), klasse: { zaehlt_als: "schuld" as const } };
    expect(umbuchungsZiele([f, schuld], f)).toEqual([]);
  });

  it("Fremdwährung ausgezahlt: Wert 0 mit Umrechnungskurs, Auszahlung in Euro (KAN-297)", () => {
    const f = anlage("betrag_zins_laufzeit", { waehrung: "USD", faellig_am: "2026-12-01" }, [{ betrag: 1000000, umrechnungskurs: "0.9" }]);
    const r = karteAuswerten(f, "festgeld", eingabe({ festgeld: "ausgezahlt", betrag: "10.000", umrechnung: "0,92" }), HEUTE);
    expect(r.ok && r.ergebnis).toMatchObject({
      wertstand: { betrag: 0, umrechnungskurs: "0.92" },
      buchungen: [{ art: "auszahlung", betrag: 920000 }],
    });
    const nachher = { ...f, staende: [...f.staende, { ...(r.ok ? r.ergebnis.wertstand : f.staende[0]), id: 99, position_id: f.position.id }] };
    expect(zusammenfassen([nachher], null, HEUTE).ohneWert).toBe(0);
  });

  it("ohne Auswahl ein Fehler", () => {
    expect(karteAuswerten(festgeld(), "festgeld", eingabe({}), HEUTE)).toMatchObject({ ok: false, fehler: { festgeld: expect.any(String) } });
  });
});

describe("Fremdwährung (KAN-47)", () => {
  it("fragt den Umrechnungskurs (vorbelegt) und speichert ihn im Wertstand", () => {
    const a = anlage("stueck_kurs", { waehrung: "USD" }, [{ stueckzahl: "10", kurs: "100", umrechnungskurs: "0.9" }], [{ betrag: 90000 }]);
    expect(vorbelegen(a, "wertpapier", HEUTE).umrechnung).toBe("0,9");
    expect(karteAuswerten(a, "wertpapier", eingabe({ kurs: "110", stueck: "10" }), HEUTE)).toMatchObject({
      ok: false,
      fehler: { umrechnung: "Bitte gib den Umrechnungskurs ein." },
    });
    const r = karteAuswerten(a, "wertpapier", eingabe({ kurs: "110", stueck: "10", umrechnung: "0,92" }), HEUTE);
    expect(r.ok && r.ergebnis.wertstand.umrechnungskurs).toBe("0.92");
    // Kaufwert-Vorschlag in Euro: 900 € + 2 × 110 USD × 0,92
    expect(kaufwertVorschlag(a, eingabe({ kurs: "110", stueck: "12", umrechnung: "0,92" }), HEUTE)).toBe(90000 + 20240);
  });
});

describe("Zusammenfassung (KAN-48)", () => {
  it("Veränderung ohne Ein- und Auszahlungen, Schulden negativ", () => {
    const tg = anlage("betrag_zins", {}, [{ datum: "2026-11-03", betrag: 1000000 }, { datum: HEUTE, betrag: 1202500 }], [
      { datum: "2026-01-01", art: "einzahlung", betrag: 1000000 },
      { datum: HEUTE, art: "einzahlung", betrag: 200000 },
    ]);
    const kredit = { ...anlage("nur_betrag", {}, [{ datum: "2026-11-03", betrag: 300000 }]), klasse: { zaehlt_als: "schuld" as const } };
    const z = zusammenfassen([tg, kredit], "2026-11-03", HEUTE);
    expect(z).toEqual({ gesamtCent: 1202500 - 300000, veraenderungCent: 2500, zuflussCent: 200000, ohneWert: 0 });
    expect(zusammenfassungText(z, "2026-11-03").map(ohneNbsp)).toEqual([
      "Dein Vermögen ist seit dem 03.11.2026 um 25,00 € gestiegen.",
      "Dazu hast du 2.000,00 € neu angelegt; das zählt nicht als Gewinn.",
      "Du hast jetzt insgesamt 9.025,00 €.",
    ]);
  });

  it("beim ersten Mal nur der Gesamtwert", () => {
    const z = zusammenfassen([etf()], null, HEUTE);
    expect(zusammenfassungText(z, null).map(ohneNbsp)).toEqual(["Du hast jetzt insgesamt 950,00 €."]);
  });
});

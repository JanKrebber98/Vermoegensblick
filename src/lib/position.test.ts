import { describe, expect, it } from "vitest";
import { angabenPruefen, type AngabenEingabe, buchungenUmrechnen, heutePruefen, kaeufeAusVerlauf, staendeUmrechnen, wechselArt } from "./position";
import { einstandAm, type Buchung } from "./rechnen/einstand";
import { wertVonStand, type Wertstand } from "./rechnen/wert";
import { veraenderungImZeitraum, wertZum } from "./rechnen/veraenderung";

const HEUTE = "2026-12-09";
const stand = (datum: string, stueckzahl: string | null, kurs: string | null, betrag: number | null = null): Wertstand => ({
  datum,
  stueckzahl,
  kurs,
  betrag,
  umrechnungskurs: null,
});
const ein = (datum: string, betrag: number): Buchung => ({ datum, art: "einzahlung", stueckzahl: null, betrag });
const aus = (datum: string, betrag: number): Buchung => ({ datum, art: "auszahlung", stueckzahl: null, betrag });

const ALT = { name: "MSCI World", isin: null, zinssatz: null, beginn: null, faellig_am: null, notiz: null };
const eingabe = (x: Partial<AngabenEingabe> = {}): AngabenEingabe => ({ name: "MSCI World", isin: "", zinssatz: "", beginn: "", faellig: "", notiz: "", felder: {}, ...x });

describe("Angaben prüfen (KAN-148)", () => {
  it("nur Geändertes kommt zurück", () => {
    expect(angabenPruefen(eingabe({ isin: " ie00b4l5y983 " }), ALT, {}, "stueck_kurs", [], HEUTE)).toEqual({
      ok: true,
      position: { isin: "IE00B4L5Y983" },
      feldwerte: [],
    });
    expect(angabenPruefen(eingabe(), ALT, {}, "stueck_kurs", [], HEUTE)).toEqual({ ok: true, position: {}, feldwerte: [] });
  });

  it("Name ist Pflicht; Zins und Laufzeit wie beim Anlegen", () => {
    const r = angabenPruefen(eingabe({ name: " ", zinssatz: "300", beginn: "01.12.2026", faellig: "01.11.2026" }), ALT, {}, "betrag_zins_laufzeit", [], HEUTE);
    expect(r).toEqual({
      ok: false,
      fehler: {
        name: "Bitte gib der Anlage einen Namen.",
        zinssatz: "Bitte gib den Zinssatz in Prozent an, z. B. 3,25.",
        faellig: "Die Fälligkeit muss nach dem Beginn liegen.",
      },
    });
  });

  it("Festgeld: Zins und Laufzeit ändern, Notiz leeren", () => {
    const alt = { ...ALT, name: "Festgeld", zinssatz: "3", beginn: "2025-12-01", faellig_am: "2026-12-01", notiz: "alt" };
    const r = angabenPruefen(eingabe({ name: "Festgeld", zinssatz: "2,5", beginn: "01.12.2026", faellig: "01.12.2027" }), alt, {}, "betrag_zins_laufzeit", [], HEUTE);
    expect(r).toEqual({ ok: true, position: { zinssatz: "2.5", beginn: "2026-12-01", faellig_am: "2027-12-01", notiz: null }, feldwerte: [] });
  });

  it("Feldwerte: geändert, geleert, ungültig", () => {
    const felder = [
      { id: 1, feldart: "prozent" as const, auswahlwerte: null },
      { id: 2, feldart: "text" as const, auswahlwerte: null },
      { id: 3, feldart: "ja_nein" as const, auswahlwerte: null },
    ];
    expect(angabenPruefen(eingabe({ felder: { 1: "0,2", 2: "", 3: "" } }), ALT, { 1: "0.2", 2: "alt", 3: null }, "stueck_kurs", felder, HEUTE)).toEqual({
      ok: true,
      position: {},
      feldwerte: [{ feld_id: 2, wert: null }],
    });
    const r = angabenPruefen(eingabe({ felder: { 1: "abc" } }), ALT, {}, "stueck_kurs", felder, HEUTE);
    expect(r.ok === false && r.fehler.feld1).toBeDefined();
  });
});

describe("Einfach → genau: Verlauf treu übernehmen (KAN-151)", () => {
  // Angelegt 01.01. mit 10 Stück für 1.000 €, Nachkauf 01.03. (15 Stück, Kaufwert +520 €),
  // Teilverkauf 01.06. (12 Stück, Kaufwert anteilig −304 €), dazwischen nur Kurse
  const staende = [
    stand("2026-01-01", "10", "100"),
    stand("2026-02-01", "10", "105"),
    stand("2026-03-01", "15", "104"),
    stand("2026-06-01", "12", "110"),
  ];
  const buchungen = [ein("2026-01-01", 100000), ein("2026-03-01", 52000), aus("2026-06-01", 30400)];

  it("jede Stückzahl-Änderung wird ein Kauf oder Verkauf am selben Tag", () => {
    expect(kaeufeAusVerlauf(staende, buchungen)).toEqual([
      { datum: "2026-01-01", art: "kauf", stueckzahl: "10", betrag: 100000 },
      { datum: "2026-03-01", art: "kauf", stueckzahl: "5", betrag: 52000 },
      { datum: "2026-06-01", art: "verkauf", stueckzahl: "3", betrag: 30400 },
    ]);
  });

  it("Einstand, Stückzahl und Verlauf bleiben gleich, kein realisierter Gewinn", () => {
    const k = kaeufeAusVerlauf(staende, buchungen);
    const e = einstandAm(k, HEUTE);
    expect(e.ok && [e.einstand.toString(), e.stueck.toString(), e.realisiert.toString()]).toEqual(["1216", "12", "0"]);
    const genau = { art: "stueck_kurs" as const, waehrung: "EUR", staende, buchungen: k, genau: true };
    const einfach = { ...genau, buchungen, genau: false };
    for (const tag of ["2026-01-15", "2026-02-15", "2026-03-15", "2026-07-01"]) {
      expect(wertZum(genau, tag)).toEqual(wertZum(einfach, tag));
    }
    expect(veraenderungImZeitraum(genau, "2026-01-31", "2026-06-30")?.toString()).toBe(veraenderungImZeitraum(einfach, "2026-01-31", "2026-06-30")?.toString());
  });

  it("Kaufwert-Korrektur ohne Stückzahl-Änderung kommt zum Kauf", () => {
    expect(kaeufeAusVerlauf([stand("2026-01-05", "10", "100")], [ein("2026-01-01", 90000), ein("2026-02-01", 5000)])).toEqual([
      { datum: "2026-01-05", art: "kauf", stueckzahl: "10", betrag: 95000 },
    ]);
  });
});

describe("Anderer Typ (KAN-150)", () => {
  it("welche Umrechnung", () => {
    expect(wechselArt("stueck_kurs", "stueck_kurs")).toEqual({ art: "gleich" });
    expect(wechselArt("stueck_kurs", "nennwert_kurs_prozent")).toEqual({ art: "wertpapier", faktor: "mal100" });
    expect(wechselArt("nennwert_kurs_prozent", "stueck_kurs")).toEqual({ art: "wertpapier", faktor: "durch100" });
    expect(wechselArt("stueck_kurs", "nur_betrag")).toEqual({ art: "zu_betrag" });
    expect(wechselArt("betrag_zins", "stueck_kurs")).toEqual({ art: "zu_wertpapier" });
    expect(wechselArt("betrag_zins", "betrag_zins_laufzeit")).toEqual({ art: "betrag" });
  });

  it("Nennwert → Stück: Mengen ÷ 100, der Wert bleibt", () => {
    const s = stand("2026-01-01", "10000", "98");
    const [neu] = staendeUmrechnen([s], "nennwert_kurs_prozent", wechselArt("nennwert_kurs_prozent", "stueck_kurs"));
    expect(neu!.stueckzahl).toBe("100");
    expect(wertVonStand("stueck_kurs", "EUR", neu!)!.toString()).toBe(wertVonStand("nennwert_kurs_prozent", "EUR", s)!.toString());
  });

  it("Wertpapier → Betrag: Wert jedes Stands als Betrag; Käufe/Verkäufe werden Ein-/Auszahlungen", () => {
    const w = wechselArt("stueck_kurs", "nur_betrag");
    expect(staendeUmrechnen([stand("2026-01-01", "10", "100.5")], "stueck_kurs", w)[0]!.betrag).toBe(100500);
    const b: Buchung[] = [
      { datum: "2026-01-01", art: "kauf", stueckzahl: "10", betrag: 100000 },
      { datum: "2026-02-01", art: "verkauf", stueckzahl: "5", betrag: 70000 },
    ];
    expect(buchungenUmrechnen(b, w)).toEqual([ein("2026-01-01", 100000), aus("2026-02-01", 50000)]);
  });

  it("Betrag → Wertpapier: alte Stände bleiben über ihren Betrag rechenbar", () => {
    const w = wechselArt("nur_betrag", "stueck_kurs");
    expect(staendeUmrechnen([stand("2026-01-01", null, null, 5000)], "nur_betrag", w)).toEqual([null]);
    expect(wertVonStand("stueck_kurs", "EUR", stand("2026-01-01", null, null, 5000))!.toString()).toBe("50");
  });

  it("Stückzahl und Kurs für heute prüfen", () => {
    expect(heutePruefen("stueck_kurs", { stueck: "", kurs: "x" })).toEqual({
      ok: false,
      fehler: { stueck: "Bitte gib die Stückzahl ein.", kurs: expect.any(String) },
    });
    expect(heutePruefen("nennwert_kurs_prozent", { stueck: "10.000", kurs: "98,5" })).toEqual({ ok: true, stueckzahl: "10000", kurs: "98.5" });
  });
});

// Käufe und Verkäufe im genauen Weg (KAN-30): Eingaben prüfen, den Bestand nachrechnen, Texte für die Liste.
// Ohne Datenbank und ohne Oberfläche, damit es testbar ist.
//
// Regeln:
// - Eine Buchung hat Datum (nicht in der Zukunft), Art Kauf oder Verkauf, Stückzahl größer als 0 und den
//   Betrag laut Abrechnung in Euro (0 € erlaubt, z. B. geschenkte Anteile).
// - Nach jeder Änderung (neu, ändern, entfernen, zurückholen) darf an keinem Tag mehr verkauft sein, als
//   bis dahin gekauft war (KAN-155). Gerechnet wird wie im Rechenkern: nach Datum, am selben Tag nach id.
// - Stückzahl, Einstand und realisierter Gewinn werden immer aus den Buchungen berechnet, nie gespeichert.
import { leseNennwert } from "./anlegen";
import { zeigeBetrag, zeigeDatum, zeigeZahl } from "./rechnen/anzeige";
import { Big, type Dezimal } from "./rechnen/dezimal";
import { type Buchung, einstandAm } from "./rechnen/einstand";
import { type Eingabe, leseBetragCent, leseDatum, leseStueckzahl } from "./rechnen/eingabe";
import type { Eingabeart } from "./rechnen/wert";

export type Handelsart = "kauf" | "verkauf";

/** Was der Nutzer im Dialog eintippt. */
export interface BuchungEingabe {
  art: Handelsart;
  datum: string;
  stueck: string;
  betrag: string;
}

export type BuchungFeld = keyof BuchungEingabe;
export type BuchungFehler = Partial<Record<BuchungFeld, string>>;

/** Eine Buchung mit ihrer id (neue Buchungen haben noch keine). */
export interface BuchungMitId extends Buchung {
  id: number;
}

export type Pruefung = { ok: true; buchung: Buchung & { art: Handelsart } } | { ok: false; fehler: BuchungFehler };

/** Anleihen haben einen Nennwert in Euro statt einer Stückzahl. */
export const stueckWort = (art: Eingabeart) => (art === "nennwert_kurs_prozent" ? "Nennwert" : "Stück");

/** Stückzahl bzw. Nennwert als Zahl, so wie es in der Liste steht („10,5“ bzw. „10.000,00 €“). */
export function zeigeStueck(art: Eingabeart, stueck: Dezimal | string): string {
  return art === "nennwert_kurs_prozent" ? zeigeBetrag(Big(stueck).times(100).round(0).toNumber()) : zeigeZahl(stueck, { max: 6 });
}

/** Menge im Satz: „10,5 Stück“ bzw. „Nennwert 10.000,00 €“. */
export function zeigeMenge(art: Eingabeart, stueck: Dezimal | string): string {
  return art === "nennwert_kurs_prozent" ? `Nennwert ${zeigeStueck(art, stueck)}` : `${zeigeStueck(art, stueck)} Stück`;
}

/**
 * Erster Tag, an dem mehr verkauft ist als vorhanden; `null`, wenn alles aufgeht.
 * Die Reihenfolge ist die des Rechenkerns: nach Datum, am selben Tag in Listenreihenfolge.
 */
export interface Bestandsfehler {
  datum: string;
  vorhanden: string;
  verkauft: string;
  /** Am selben Tag steht ein Kauf erst nach dem Verkauf (zuletzt eingetragen) */
  kaufDanachAmTag: boolean;
}

export function bestandsfehler(buchungen: readonly Buchung[]): Bestandsfehler | null {
  const geordnet = buchungen
    .map((b, i) => ({ b, i }))
    .sort((x, y) => (x.b.datum < y.b.datum ? -1 : x.b.datum > y.b.datum ? 1 : x.i - y.i))
    .map(({ b }) => b);
  let stueck = Big(0);
  for (const [i, b] of geordnet.entries()) {
    if (b.stueckzahl === null) continue;
    if (b.art === "kauf") stueck = stueck.plus(b.stueckzahl);
    else if (b.art === "verkauf") {
      if (Big(b.stueckzahl).gt(stueck)) {
        const kaufDanachAmTag = geordnet.slice(i + 1).some((x) => x.datum === b.datum && x.art === "kauf");
        return { datum: b.datum, vorhanden: stueck.toString(), verkauft: b.stueckzahl, kaufDanachAmTag };
      }
      stueck = stueck.minus(b.stueckzahl);
    }
  }
  return null;
}

/** Meldung für den Nutzer, wenn mehr verkauft würde als vorhanden (Du-Form). */
export function bestandsMeldung(art: Eingabeart, f: Bestandsfehler): string {
  const satz = `Am ${zeigeDatum(f.datum)} würdest du ${zeigeMenge(art, f.verkauft)} verkaufen, hattest aber nur ${zeigeMenge(art, f.vorhanden)}. `;
  if (f.kaufDanachAmTag) {
    return (
      satz +
      "Käufe und Verkäufe am selben Tag zählen in der Reihenfolge, in der du sie eingetragen hast. Trag den Kauf zuerst ein, dann den Verkauf."
    );
  }
  return satz + "Prüf bitte Datum und Menge der Käufe und Verkäufe.";
}

/**
 * Buchungen in Listenreihenfolge (nach id) mit einer Änderung: die Buchung `id` bekommt die Angaben
 * `neu` (`neu = null`: sie fällt weg; fehlt sie in `alle`, kommt sie an ihrer Stelle hinzu, z. B. beim
 * Zurückholen). Ohne `id` kommt `neu` als jüngste Buchung hinzu.
 */
export function mitAenderung(alle: readonly BuchungMitId[], id: number | null, neu: Buchung | null): Buchung[] {
  const liste: BuchungMitId[] = alle.filter((b) => b.id !== id);
  if (neu) liste.push({ ...neu, id: id ?? Number.POSITIVE_INFINITY });
  return liste.sort((x, y) => x.id - y.id).map(({ datum, art, stueckzahl, betrag }) => ({ datum, art, stueckzahl, betrag }));
}

/** Bestand nach einer Änderung; `null`, wenn er aufgeht, sonst die Meldung für den Nutzer. */
export function aenderungPruefen(art: Eingabeart, alle: readonly BuchungMitId[], id: number | null, neu: Buchung | null): string | null {
  const f = bestandsfehler(mitAenderung(alle, id, neu));
  return f ? bestandsMeldung(art, f) : null;
}

/**
 * Prüft die Eingaben einer Buchung. `andere` sind die übrigen Buchungen der Anlage, `id` die der
 * geänderten Buchung (bei einer neuen `null`). Alle Fehler kommen auf einmal zurück.
 */
export function buchungPruefen(
  e: BuchungEingabe,
  art: Eingabeart,
  andere: readonly BuchungMitId[],
  id: number | null,
  heute: string,
): Pruefung {
  const fehler: BuchungFehler = {};
  const anleihe = art === "nennwert_kurs_prozent";

  let datum: string | null = null;
  if (!e.datum.trim()) fehler.datum = "Bitte gib das Datum laut Abrechnung ein.";
  else {
    const d = leseDatum(e.datum, heute);
    if (!d.ok) fehler.datum = d.fehler;
    else if (d.wert > heute) fehler.datum = "Das Datum kann nicht in der Zukunft liegen.";
    else datum = d.wert;
  }

  let stueck: string | null = null;
  const s: Eingabe<string> = anleihe ? leseNennwert(e.stueck) : leseStueckzahl(e.stueck);
  if (!e.stueck.trim()) fehler.stueck = anleihe ? "Bitte gib den Nennwert ein." : "Bitte gib die Stückzahl ein.";
  else if (!s.ok) fehler.stueck = s.fehler;
  else if (Big(s.wert).eq(0)) fehler.stueck = anleihe ? "Der Nennwert muss größer als 0 sein." : "Die Stückzahl muss größer als 0 sein.";
  else stueck = s.wert;

  let betrag: number | null = null;
  if (!e.betrag.trim()) fehler.betrag = e.art === "kauf" ? "Bitte gib ein, was der Kauf laut Abrechnung gekostet hat." : "Bitte gib ein, was der Verkauf laut Abrechnung gebracht hat.";
  else {
    const b = leseBetragCent(e.betrag);
    if (!b.ok) fehler.betrag = b.fehler;
    else if (b.wert < 0) fehler.betrag = "Der Betrag kann nicht negativ sein.";
    else betrag = b.wert;
  }

  if (datum === null || stueck === null || betrag === null) return { ok: false, fehler };

  const buchung = { datum, art: e.art, stueckzahl: stueck, betrag };
  const bestand = aenderungPruefen(art, andere, id, buchung);
  if (bestand) return { ok: false, fehler: { stueck: bestand } };
  return { ok: true, buchung };
}

/** Eingabefelder für eine vorhandene Buchung (Ändern): Komma statt Punkt, deutsches Datum. */
export function eingabeAus(b: Buchung & { art: Handelsart }): BuchungEingabe {
  return {
    art: b.art,
    datum: zeigeDatum(b.datum),
    stueck: Big(b.stueckzahl ?? "0").toString().replace(".", ","),
    betrag: Big(b.betrag).div(100).toFixed(2).replace(".", ","),
  };
}

export interface Zusammenfassung {
  stueck: Dezimal;
  einstand: Dezimal;
  /** Einstand ÷ Stückzahl; ohne Stücke `null` */
  kaufkurs: Dezimal | null;
  realisiert: Dezimal;
  /** Gab es schon einen Verkauf? Dann zeigt die Liste den realisierten Gewinn. */
  mitVerkauf: boolean;
}

/** Was die Buchungen bis heute ergeben; `null`, wenn sie nicht aufgehen (sollte nie vorkommen). */
export function zusammenfassen(buchungen: readonly Buchung[], heute: string): Zusammenfassung | null {
  const e = einstandAm(buchungen, heute);
  if (!e.ok) return null;
  return {
    stueck: e.stueck,
    einstand: e.einstand,
    kaufkurs: e.stueck.eq(0) ? null : e.einstand.div(e.stueck),
    realisiert: e.realisiert,
    mitVerkauf: buchungen.some((b) => b.art === "verkauf" && b.datum <= heute),
  };
}

/** Preis je Stück laut Abrechnung (bei Anleihen in % vom Nennwert); ohne Stücke `null`. */
export function preisJeStueck(art: Eingabeart, b: Buchung): Dezimal | null {
  if (b.stueckzahl === null || Big(b.stueckzahl).eq(0)) return null;
  const preis = Big(b.betrag).div(100).div(b.stueckzahl);
  return art === "nennwert_kurs_prozent" ? preis.times(100) : preis;
}

/** Kurz für „Rückgängig“ und Papierkorb, z. B. „Kauf vom 15.03.2024 (10 Stück, 900,00 €)“. */
export function buchungText(art: Eingabeart, b: Buchung): string {
  const was = b.art === "kauf" ? "Kauf" : b.art === "verkauf" ? "Verkauf" : b.art === "einzahlung" ? "Einzahlung" : "Auszahlung";
  const menge = b.stueckzahl === null ? "" : `${zeigeMenge(art, b.stueckzahl)}, `;
  return `${was} vom ${zeigeDatum(b.datum)} (${menge}${zeigeBetrag(b.betrag)})`;
}

/** Gilt laut Buchungen eine andere Stückzahl als beim letzten Aktualisieren? Dann ein Hinweis. */
export function weichtAb(zusammen: Zusammenfassung | null, letzteStueck: string | null): boolean {
  return zusammen !== null && letzteStueck !== null && !zusammen.stueck.eq(letzteStueck);
}

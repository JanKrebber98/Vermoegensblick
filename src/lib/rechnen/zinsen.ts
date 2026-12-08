// Zinsen für Fest- und Tagesgeld und der Hinweis „Stand vom …“ bei Lücken.
// Zinssatz als Prozent-Dezimaltext wie in `position.zinssatz` („3“ = 3 %).
import { centZuEuro, type Dezimal } from "./dezimal";
import type { Wert } from "./wert";

const MS_PRO_TAG = 86_400_000;

function utc(iso: string): number {
  const [j, m, t] = iso.split("-").map(Number);
  return Date.UTC(j, m - 1, t);
}

/** Kalendertage von `von` bis `bis` (ISO-Datum); in UTC, damit die Sommerzeit nicht stört. */
export function tageZwischen(von: string, bis: string): number {
  return Math.round((utc(bis) - utc(von)) / MS_PRO_TAG);
}

/** Betrag × Zinssatz × Tage ÷ 365 (Zinssatz in Prozent). */
export function zinsen(betrag: Dezimal, zinssatz: string, tage: number): Dezimal {
  return betrag.times(zinssatz).div(100).times(tage).div(365);
}

/** Tagesgeld: Zinsen pro Jahr = Betrag × Zinssatz. */
export function zinsenProJahr(betrag: Dezimal, zinssatz: string): Dezimal {
  return zinsen(betrag, zinssatz, 365);
}

/**
 * Festgeld: der Wert bleibt der angelegte Betrag; Zinsen bis zum Stichtag (höchstens bis zur
 * Fälligkeit) und bis zur Fälligkeit werden getrennt ausgerechnet. Fehlt eine Angabe oder liegt
 * die Fälligkeit vor dem Beginn: `null`.
 */
export function festgeldZinsen(
  f: { betrag: Dezimal; zinssatz: string | null; beginn: string | null; faelligAm: string | null },
  stichtag: string,
): { bisHeute: Dezimal; bisFaelligkeit: Dezimal } | null {
  if (f.zinssatz === null || f.beginn === null || f.faelligAm === null) return null;
  if (f.faelligAm < f.beginn) return null;
  const ende = stichtag < f.faelligAm ? stichtag : f.faelligAm;
  const tageBisHeute = Math.max(0, tageZwischen(f.beginn, ende));
  return {
    bisHeute: zinsen(f.betrag, f.zinssatz, tageBisHeute),
    bisFaelligkeit: zinsen(f.betrag, f.zinssatz, tageZwischen(f.beginn, f.faelligAm)),
  };
}

/** Bei Fälligkeit: ausgezahlter Betrag (Cent) − Einstand = Zinsertrag. */
export function zinsertragBeiFaelligkeit(ausgezahltCent: number, einstand: Dezimal): Dezimal {
  return centZuEuro(ausgezahltCent).minus(einstand);
}

/**
 * Datum für den Hinweis „Stand vom …“: wenn der verwendete Wertstand vor dem Anfang des
 * angezeigten Zeitraums liegt, gilt der letzte bekannte Wert. Sonst `null` (kein Hinweis).
 */
export function standVom(wert: Wert, zeitraumAnfang: string): string | null {
  return wert.erfasst && wert.datum < zeitraumAnfang ? wert.datum : null;
}

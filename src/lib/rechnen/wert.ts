// Wert einer Position in Euro zu einem Stichtag, nach der Eingabeart ihres Typs.
// Ergebnis ist ungerundet; gerundet wird erst bei der Anzeige.
import { Big, centZuEuro, type Dezimal } from "./dezimal";

/** Rechenkern eines Typs, wie in der Spalte `typ.eingabeart`. */
export type Eingabeart = "stueck_kurs" | "nennwert_kurs_prozent" | "betrag_zins_laufzeit" | "betrag_zins" | "nur_betrag";

/** Eine Zeile aus `wertstand`: Stückzahl und Kurs als Dezimaltext, Betrag in Cent der Positionswährung. */
export interface Wertstand {
  /** ISO-Datum „2026-11-15“ */
  datum: string;
  /** Stückzahl bzw. Nennwert bei Anleihen */
  stueckzahl: string | null;
  /** Kurs je Stück bzw. in % bei Anleihen */
  kurs: string | null;
  betrag: number | null;
  /** 1 Einheit Fremdwährung in Euro; bei Euro ohne Bedeutung */
  umrechnungskurs: string | null;
}

export type Wert =
  | { erfasst: true; euro: Dezimal; /** Datum des verwendeten Wertstands („Stand vom …“) */ datum: string }
  | { erfasst: false; grund: "kein_wertstand" | "angabe_fehlt" };

/**
 * Neuester Wertstand bis einschließlich Stichtag (ISO-Datum). Bei mehreren am selben Tag gilt
 * der zuletzt in der Liste stehende, also der zuletzt erfasste, wenn die Liste nach id sortiert ist.
 */
export function massgeblicherStand(staende: readonly Wertstand[], stichtag: string): Wertstand | null {
  let bester: Wertstand | null = null;
  for (const s of staende) {
    if (s.datum <= stichtag && (bester === null || s.datum >= bester.datum)) bester = s;
  }
  return bester;
}

/** Wert in der Währung der Position, oder `null`, wenn eine nötige Angabe fehlt. */
function wertInWaehrung(art: Eingabeart, s: Wertstand): Dezimal | null {
  switch (art) {
    case "stueck_kurs":
      return s.stueckzahl === null || s.kurs === null ? null : Big(s.stueckzahl).times(s.kurs);
    case "nennwert_kurs_prozent":
      return s.stueckzahl === null || s.kurs === null ? null : Big(s.stueckzahl).times(s.kurs).div(100);
    case "betrag_zins_laufzeit":
    case "betrag_zins":
    case "nur_betrag":
      return s.betrag === null ? null : centZuEuro(s.betrag);
  }
}

export function wertAm(art: Eingabeart, waehrung: string, staende: readonly Wertstand[], stichtag: string): Wert {
  const s = massgeblicherStand(staende, stichtag);
  if (s === null) return { erfasst: false, grund: "kein_wertstand" };

  let wert = wertInWaehrung(art, s);
  if (wert === null) return { erfasst: false, grund: "angabe_fehlt" };

  if (waehrung !== "EUR") {
    if (s.umrechnungskurs === null) return { erfasst: false, grund: "angabe_fehlt" };
    wert = wert.times(s.umrechnungskurs);
  }
  return { erfasst: true, euro: wert, datum: s.datum };
}

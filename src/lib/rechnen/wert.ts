// Wert einer Position in Euro zu einem Stichtag, nach der Eingabeart ihres Typs.
// Ergebnis ist ungerundet; gerundet wird erst bei der Anzeige.
import { Big, centZuEuro, type Dezimal } from "./dezimal";

/** Rechenkern eines Typs, wie in der Spalte `typ.eingabeart`. */
export const EINGABEARTEN = ["stueck_kurs", "nennwert_kurs_prozent", "betrag_zins_laufzeit", "betrag_zins", "nur_betrag"] as const;
export type Eingabeart = (typeof EINGABEARTEN)[number];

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

/**
 * Wert in der Währung der Position, oder `null`, wenn eine nötige Angabe fehlt. Ein Wertstand nur mit
 * Betrag zählt auch bei Wertpapieren: so bleiben ältere Stände rechenbar, wenn eine Anlage aus einer
 * Betrags-Art in einen Wertpapier-Typ verschoben wurde (KAN-150).
 */
function wertInWaehrung(art: Eingabeart, s: Wertstand): Dezimal | null {
  switch (art) {
    case "stueck_kurs":
      if (s.stueckzahl === null || s.kurs === null) return s.betrag === null ? null : centZuEuro(s.betrag);
      return Big(s.stueckzahl).times(s.kurs);
    case "nennwert_kurs_prozent":
      if (s.stueckzahl === null || s.kurs === null) return s.betrag === null ? null : centZuEuro(s.betrag);
      return Big(s.stueckzahl).times(s.kurs).div(100);
    case "betrag_zins_laufzeit":
    case "betrag_zins":
    case "nur_betrag":
      return s.betrag === null ? null : centZuEuro(s.betrag);
  }
}

/** Wert eines einzelnen Wertstands in Euro; `null`, wenn eine nötige Angabe fehlt. */
export function wertVonStand(art: Eingabeart, waehrung: string, s: Wertstand): Dezimal | null {
  const wert = wertInWaehrung(art, s);
  if (wert === null) return null;
  if (waehrung === "EUR") return wert;
  return s.umrechnungskurs === null ? null : wert.times(s.umrechnungskurs);
}

export function wertAm(art: Eingabeart, waehrung: string, staende: readonly Wertstand[], stichtag: string): Wert {
  const s = massgeblicherStand(staende, stichtag);
  if (s === null) return { erfasst: false, grund: "kein_wertstand" };
  const euro = wertVonStand(art, waehrung, s);
  if (euro === null) return { erfasst: false, grund: "angabe_fehlt" };
  return { erfasst: true, euro, datum: s.datum };
}

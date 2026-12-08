// Veränderungen und Rendite. Grundsatz: Geld, das hinein- oder herausfließt (Kauf, Verkauf,
// Ein- und Auszahlung), ist nie Gewinn oder Verlust. Prozentwerte sind in Prozent (5 = 5 %).
// `null` heißt „nicht berechenbar“, z. B. bei Einstand 0 oder fehlenden Angaben.
import { Big, centZuEuro, type Dezimal } from "./dezimal";
import type { Buchung } from "./einstand";
import { type Eingabeart, massgeblicherStand, wertVonStand, type Wertstand } from "./wert";

/** Was der Rechenkern über eine Position wissen muss. */
export interface PositionDaten {
  art: Eingabeart;
  waehrung: string;
  staende: readonly Wertstand[];
  buchungen: readonly Buchung[];
}

/** Anteil in Prozent; bei Basis ≤ 0 nicht berechenbar. */
function prozentVon(teil: Dezimal, basis: Dezimal): Dezimal | null {
  return basis.lte(0) ? null : teil.div(basis).times(100);
}

/** Veränderung seit Kauf: Wert − Einstand, in € und in % vom Einstand. */
export function seitKauf(wert: Dezimal, einstand: Dezimal): { euro: Dezimal; prozent: Dezimal | null } {
  const euro = wert.minus(einstand);
  return { euro, prozent: prozentVon(euro, einstand) };
}

/** Zufluss (Kauf, Einzahlung) minus Abfluss (Verkauf, Auszahlung) mit Datum in (anfang, ende]. */
function nettoZufluss(buchungen: readonly Buchung[], anfang: string, ende: string): Dezimal {
  let netto = Big(0);
  for (const b of buchungen) {
    if (b.datum <= anfang || b.datum > ende) continue;
    const betrag = centZuEuro(b.betrag);
    netto = b.art === "kauf" || b.art === "einzahlung" ? netto.plus(betrag) : netto.minus(betrag);
  }
  return netto;
}

/**
 * Veränderung im Zeitraum (anfang, ende]: Wert am Ende − Wert am Anfang − (Zuflüsse − Abflüsse).
 * Als Werte gelten die maßgeblichen Wertstände an den Grenzen, die älter sein können. Gezählt
 * werden daher die Buchungen zwischen diesen beiden Wertständen, nicht zwischen den Grenzen:
 * Buchungen am Tag des Anfangs-Wertstands stecken schon in seinem Wert, Buchungen nach dem
 * End-Wertstand noch nicht. Ohne Anfangs-Wertstand (Position neu) ist der Anfangswert 0 und alle
 * Buchungen bis zum End-Wertstand zählen.
 */
export function veraenderungImZeitraum(p: PositionDaten, anfang: string, ende: string): Dezimal | null {
  const endStand = massgeblicherStand(p.staende, ende);
  if (endStand === null) return null;
  const endwert = wertVonStand(p.art, p.waehrung, endStand);
  if (endwert === null) return null;

  const anfangsStand = massgeblicherStand(p.staende, anfang);
  let anfangswert = Big(0);
  let fensterAnfang = ""; // vor jedem ISO-Datum
  if (anfangsStand !== null) {
    const w = wertVonStand(p.art, p.waehrung, anfangsStand);
    if (w === null) return null;
    anfangswert = w;
    fensterAnfang = anfangsStand.datum;
  }
  return endwert.minus(anfangswert).minus(nettoZufluss(p.buchungen, fensterAnfang, endStand.datum));
}

/**
 * Veränderung seit der letzten Pflege: Wert beim maßgeblichen Wertstand − Wert beim Wertstand davor,
 * ohne Käufe und Einzahlungen dazwischen (sonst sähe ein Nachkauf wie Gewinn aus).
 */
export function seitLetzterPflege(p: PositionDaten, stichtag: string): Dezimal | null {
  const geordnet = p.staende
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.datum <= stichtag)
    .sort((x, y) => (x.s.datum < y.s.datum ? -1 : x.s.datum > y.s.datum ? 1 : x.i - y.i))
    .map(({ s }) => s);
  if (geordnet.length < 2) return null;
  const jetzt = geordnet[geordnet.length - 1];
  const vorher = geordnet[geordnet.length - 2];
  const wJetzt = wertVonStand(p.art, p.waehrung, jetzt);
  const wVorher = wertVonStand(p.art, p.waehrung, vorher);
  if (wJetzt === null || wVorher === null) return null;
  return wJetzt.minus(wVorher).minus(nettoZufluss(p.buchungen, vorher.datum, jetzt.datum));
}

/** Gesamtrendite in Prozent: (Wert − Einstand + realisierte Gewinne + Erträge) ÷ Einstand. */
export function gesamtrendite(g: {
  wert: Dezimal;
  einstand: Dezimal;
  realisiert: Dezimal;
  ertraege: Dezimal;
}): Dezimal | null {
  return prozentVon(g.wert.minus(g.einstand).plus(g.realisiert).plus(g.ertraege), g.einstand);
}

/** Summe der Erträge (brutto, Cent aus `ertrag.betrag`) bis einschließlich Stichtag, in Euro. */
export function ertraegeBis(ertraege: readonly { datum: string; betrag: number }[], stichtag: string): Dezimal {
  return ertraege.filter((e) => e.datum <= stichtag).reduce((summe, e) => summe.plus(centZuEuro(e.betrag)), Big(0));
}

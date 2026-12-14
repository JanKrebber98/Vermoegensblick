// Veränderungen und Rendite. Grundsatz: Geld, das hinein- oder herausfließt (Kauf, Verkauf,
// Ein- und Auszahlung), ist nie Gewinn oder Verlust. Prozentwerte sind in Prozent (5 = 5 %).
// `null` heißt „nicht berechenbar“, z. B. bei Einstand 0 oder fehlenden Angaben.
import { Big, centZuEuro, type Dezimal } from "./dezimal";
import { type Buchung, einstandAm } from "./einstand";
import { type Eingabeart, massgeblicherStand, type Wert, wertVonStand, type Wertstand } from "./wert";

/** Was der Rechenkern über eine Position wissen muss. */
export interface PositionDaten {
  art: Eingabeart;
  waehrung: string;
  staende: readonly Wertstand[];
  buchungen: readonly Buchung[];
  /**
   * Genauer Weg (KAN-299, Entscheidung Jan 09.12.2026): die Stückzahl kommt aus den Käufen und
   * Verkäufen bis zum Stichtag, nur Kurs und Umrechnungskurs aus dem maßgeblichen Wertstand.
   */
  genau?: boolean;
}

/** Wertstand für den Stichtag: im genauen Weg mit der Stückzahl laut Buchungen (gehen sie nicht auf, die des Wertstands). */
function standAm(p: PositionDaten, stichtag: string): Wertstand | null {
  const s = massgeblicherStand(p.staende, stichtag);
  if (s === null || !p.genau) return s;
  const e = einstandAm(p.buchungen, stichtag);
  return e.ok ? { ...s, stueckzahl: e.stueck.toString() } : s;
}

/** Wert in Euro am Stichtag, mit „Stand vom …“ (Datum des Wertstands mit dem Kurs). */
export function wertZum(p: PositionDaten, stichtag: string): Wert {
  const s = standAm(p, stichtag);
  if (s === null) return { erfasst: false, grund: "kein_wertstand" };
  const euro = wertVonStand(p.art, p.waehrung, s);
  if (euro === null) return { erfasst: false, grund: "angabe_fehlt" };
  return { erfasst: true, euro, datum: s.datum };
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
  if (p.genau) return veraenderungGenau(p, anfang, ende);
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
 * Veränderung im Zeitraum (anfang, ende] mit ihrer Basis für die Prozentangabe (KAN-57): Basis ist
 * der Wert am Anfang (0, wenn es noch keinen Wertstand gab) plus Käufe und Einzahlungen im Zeitraum.
 * So zählt Geld, das erst im Zeitraum dazukam, mit, aber nie als Gewinn. `null` = nicht berechenbar.
 */
export function veraenderungMitBasis(p: PositionDaten, anfang: string, ende: string): { euro: Dezimal; basis: Dezimal; prozent: Dezimal | null } | null {
  const euro = veraenderungImZeitraum(p, anfang, ende);
  if (euro === null) return null;
  const start = wertZum(p, anfang);
  if (!start.erfasst && start.grund === "angabe_fehlt") return null;
  const zufluss = p.buchungen
    .filter((b) => b.datum > anfang && b.datum <= ende && (b.art === "kauf" || b.art === "einzahlung"))
    .reduce((s, b) => s.plus(centZuEuro(b.betrag)), Big(0));
  const basis = (start.erfasst ? start.euro : Big(0)).plus(zufluss);
  return { euro, basis, prozent: prozentVon(euro, basis) };
}

/**
 * Genauer Weg: Die Stückzahl stimmt an jeder Grenze (aus den Buchungen), nur der Kurs kann älter sein.
 * Deshalb zählen genau die Buchungen zwischen den Grenzen: Ein Nachkauf erhöht den Wert um
 * Stück × letzten Kurs und den Zufluss um den bezahlten Betrag; Gewinn ist nur der Unterschied.
 */
function veraenderungGenau(p: PositionDaten, anfang: string, ende: string): Dezimal | null {
  const end = wertZum(p, ende);
  if (!end.erfasst) return null;
  const start = wertZum(p, anfang);
  // Ohne Wertstand am Anfang (Position neu): Anfangswert 0, alle Buchungen bis zum Ende zählen
  if (!start.erfasst && start.grund === "angabe_fehlt") return null;
  const anfangswert = start.erfasst ? start.euro : Big(0);
  // "" liegt vor jedem ISO-Datum: dann zählen alle Buchungen
  const fensterAnfang = start.erfasst ? anfang : "";
  return end.euro.minus(anfangswert).minus(nettoZufluss(p.buchungen, fensterAnfang, ende));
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
  // Genauer Weg: Stückzahl laut Buchungen am Tag des jeweiligen Wertstands
  const mitStueck = (s: Wertstand): Wertstand => {
    if (!p.genau) return s;
    const e = einstandAm(p.buchungen, s.datum);
    return e.ok ? { ...s, stueckzahl: e.stueck.toString() } : s;
  };
  const wJetzt = wertVonStand(p.art, p.waehrung, mitStueck(jetzt));
  const wVorher = wertVonStand(p.art, p.waehrung, mitStueck(vorher));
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

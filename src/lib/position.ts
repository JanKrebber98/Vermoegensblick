// Anlagen bearbeiten (KAN-28): Angaben prüfen, von einfach auf genau umstellen, in einen anderen Typ
// verschieben. Ohne Datenbank und ohne Oberfläche, damit es testbar ist.
//
// Regeln:
// - Name ist Pflicht; ISIN nur bei Wertpapieren; Zins und Laufzeit wie beim Anlegen freiwillig.
// - Einfach → genau (KAN-151, Entscheidung Jan 09.12.2026): Der Verlauf wird treu übernommen. Jede
//   Änderung der Stückzahl in den Wertständen wird ein Kauf oder Verkauf am selben Tag; der Betrag ist
//   die Änderung des Kaufwerts an diesem Tag (Ein- minus Auszahlungen). Verkäufe bekommen so den
//   anteiligen Kaufwert als Erlös, also 0 € realisierten Gewinn: der einfache Weg kennt keinen Erlös.
// - Anderer Typ (KAN-150): gleiche Eingabeart → nur der Typ ändert sich. Sonst werden die Wertstände
//   (und im genauen Weg die Buchungen) umgerechnet, damit der Verlauf gleich bleibt; fehlt etwas für
//   die neue Art (Stückzahl und Kurs), fragt das Programm danach.
import { istWertpapier, leseNennwert, leseZinsUndLaufzeit } from "./anlegen";
import { feldWertLesen } from "./feldwerte";
import type { FeldDefinition, Position } from "./daten/tabellen";
import { Big, euroZuCent } from "./rechnen/dezimal";
import { type Buchung, einstandAm } from "./rechnen/einstand";
import { type Eingabe, leseKurs, leseStueckzahl } from "./rechnen/eingabe";
import { type Eingabeart, type Wertstand, wertVonStand } from "./rechnen/wert";

// ---------------------------------------------------------------- Angaben

export interface AngabenEingabe {
  name: string;
  isin: string;
  zinssatz: string;
  beginn: string;
  faellig: string;
  notiz: string;
  /** feld_id → eingetippter Text */
  felder: Record<number, string>;
}

export type AngabenFeld = "name" | "isin" | "zinssatz" | "beginn" | "faellig" | `feld${number}`;
export type AngabenFehler = Partial<Record<AngabenFeld, string>>;

export type GeaenderteAngaben = Partial<Pick<Position, "name" | "isin" | "zinssatz" | "beginn" | "faellig_am" | "notiz">>;

/** Prüft die Angaben; zurück kommt nur, was sich gegenüber `alt` ändert (Feldwerte: null = leeren). */
export function angabenPruefen(
  e: AngabenEingabe,
  alt: Pick<Position, "name" | "isin" | "zinssatz" | "beginn" | "faellig_am" | "notiz">,
  altFelder: Readonly<Record<number, string | null>>,
  art: Eingabeart,
  felder: readonly Pick<FeldDefinition, "id" | "feldart" | "auswahlwerte">[],
  heute: string,
): { ok: true; position: GeaenderteAngaben; feldwerte: { feld_id: number; wert: string | null }[] } | { ok: false; fehler: AngabenFehler } {
  const fehler: AngabenFehler = {};
  const name = e.name.trim();
  if (!name) fehler.name = "Bitte gib der Anlage einen Namen.";
  const { zinssatz, beginn, faellig } = leseZinsUndLaufzeit(art, e, heute, fehler);
  const feldwerte: { feld_id: number; wert: string | null }[] = [];
  for (const f of felder) {
    const roh = e.felder[f.id] ?? "";
    // Ein leeres Ja/Nein-Feld bleibt leer, statt still „Nein“ zu speichern.
    const w = f.feldart === "ja_nein" && roh === "" ? ({ ok: true, wert: null } as const) : feldWertLesen(f.feldart, roh, f.auswahlwerte, heute);
    if (!w.ok) fehler[`feld${f.id}`] = w.fehler;
    else if (w.wert !== (altFelder[f.id] ?? null)) feldwerte.push({ feld_id: f.id, wert: w.wert });
  }
  if (Object.keys(fehler).length) return { ok: false, fehler };

  const neu: Required<GeaenderteAngaben> = {
    name,
    isin: istWertpapier(art) && e.isin.trim() ? e.isin.trim().toUpperCase() : istWertpapier(art) ? null : alt.isin,
    zinssatz: art === "betrag_zins" || art === "betrag_zins_laufzeit" ? zinssatz : alt.zinssatz,
    beginn: art === "betrag_zins_laufzeit" ? beginn : alt.beginn,
    faellig_am: art === "betrag_zins_laufzeit" ? faellig : alt.faellig_am,
    notiz: e.notiz.trim() || null,
  };
  const position: GeaenderteAngaben = {};
  for (const k of Object.keys(neu) as (keyof GeaenderteAngaben)[]) {
    if (neu[k] !== alt[k]) Object.assign(position, { [k]: neu[k] });
  }
  return { ok: true, position, feldwerte };
}

// ---------------------------------------------------------------- Einfach → genau

/** Nach Datum, am selben Tag in Listenreihenfolge (die Listen kommen nach id sortiert). */
function geordnet<T extends { datum: string }>(liste: readonly T[]): T[] {
  return liste
    .map((x, i) => ({ x, i }))
    .sort((a, b) => (a.x.datum < b.x.datum ? -1 : a.x.datum > b.x.datum ? 1 : a.i - b.i))
    .map(({ x }) => x);
}

/**
 * Käufe und Verkäufe aus dem Verlauf im einfachen Weg. `buchungen` sind die Ein- und Auszahlungen
 * (Kaufwert); Kaufwert-Änderungen an Tagen ohne Stückzahl-Änderung kommen zum nächsten Kauf (danach
 * zum letzten), damit der Einstand stimmt.
 */
export function kaeufeAusVerlauf(staende: readonly Wertstand[], buchungen: readonly Buchung[]): Buchung[] {
  const netto = new Map<string, number>();
  for (const b of buchungen) {
    const v = b.art === "einzahlung" ? b.betrag : b.art === "auszahlung" ? -b.betrag : 0;
    netto.set(b.datum, (netto.get(b.datum) ?? 0) + v);
  }
  const ergebnis: Buchung[] = [];
  let stueck = Big(0);
  let offen = 0; // Kaufwert-Änderungen ohne Stückzahl-Änderung, noch nicht verbucht
  const tage = new Set<string>();
  for (const s of geordnet(staende)) {
    if (s.stueckzahl === null) continue;
    const diff = Big(s.stueckzahl).minus(stueck);
    if (diff.eq(0)) continue;
    // Kaufwert-Änderungen bis zu diesem Tag, die noch keinem Kauf/Verkauf gehören
    for (const [datum, v] of netto) {
      if (datum <= s.datum && !tage.has(datum)) {
        tage.add(datum);
        offen += v;
      }
    }
    if (diff.gt(0)) {
      ergebnis.push({ datum: s.datum, art: "kauf", stueckzahl: diff.toString(), betrag: Math.max(offen, 0) });
      offen = Math.min(offen, 0);
    } else {
      // Erlös = anteiliger Kaufwert (Durchschnittskosten), damit nichts als Gewinn erscheint
      const e = einstandAm(ergebnis, s.datum);
      const anteil = e.ok && !e.stueck.eq(0) ? euroZuCent(e.einstand.times(diff.abs()).div(e.stueck)) ?? 0 : 0;
      ergebnis.push({ datum: s.datum, art: "verkauf", stueckzahl: diff.abs().toString(), betrag: anteil });
      offen += anteil;
    }
    stueck = Big(s.stueckzahl);
  }
  // Was übrig ist (z. B. Kaufwert nach dem letzten Stand korrigiert), kommt zum letzten Kauf.
  for (const [datum, v] of netto) if (!tage.has(datum)) offen += v;
  if (offen !== 0) {
    const letzter = [...ergebnis].reverse().find((b) => b.art === "kauf");
    if (letzter) letzter.betrag = Math.max(letzter.betrag + offen, 0);
  }
  return ergebnis;
}

// ---------------------------------------------------------------- Anderer Typ

export type Wechsel =
  | { art: "gleich" }
  /** Stück ↔ Nennwert: Mengen × bzw. ÷ 100, Kurse bleiben (Stück zu je 100 € Nennwert) */
  | { art: "wertpapier"; faktor: "mal100" | "durch100" }
  /** Wertpapier → Betrags-Art: Wert jedes Stands als Betrag; Käufe/Verkäufe werden Ein-/Auszahlungen */
  | { art: "zu_betrag" }
  /** Betrags-Art → Wertpapier: alte Stände behalten ihren Betrag; heute Stückzahl und Kurs nötig */
  | { art: "zu_wertpapier" }
  /** Betrags-Art → Betrags-Art: nichts umzurechnen */
  | { art: "betrag" };

export function wechselArt(von: Eingabeart, nach: Eingabeart): Wechsel {
  if (von === nach) return { art: "gleich" };
  const wv = istWertpapier(von);
  const wn = istWertpapier(nach);
  if (wv && wn) return { art: "wertpapier", faktor: nach === "nennwert_kurs_prozent" ? "mal100" : "durch100" };
  if (wv) return { art: "zu_betrag" };
  if (wn) return { art: "zu_wertpapier" };
  return { art: "betrag" };
}

/** Wertstände für die neue Eingabeart; `null` an einer Stelle heißt: dieser Stand bleibt, wie er ist. */
export function staendeUmrechnen(staende: readonly Wertstand[], von: Eingabeart, w: Wechsel): (Wertstand | null)[] {
  return staende.map((s) => {
    if (w.art === "wertpapier") {
      if (s.stueckzahl === null) return null;
      const st = Big(s.stueckzahl);
      return { ...s, stueckzahl: (w.faktor === "mal100" ? st.times(100) : st.div(100)).toString() };
    }
    if (w.art === "zu_betrag") {
      if (s.betrag !== null && (s.stueckzahl === null || s.kurs === null)) return null;
      // Wert in der Währung der Anlage (ohne Umrechnungskurs, der bleibt im Stand)
      const wert = wertVonStand(von, "EUR", { ...s, umrechnungskurs: null });
      return wert === null ? null : { ...s, betrag: euroZuCent(wert) ?? null };
    }
    return null;
  });
}

/**
 * Buchungen für die neue Eingabeart. Wertpapier ↔ Wertpapier: Mengen umrechnen. Genauer Weg → Betrags-Art:
 * jede Änderung des Einstands wird eine Ein- oder Auszahlung am selben Tag (realisierte Gewinne entfallen).
 */
export function buchungenUmrechnen(buchungen: readonly Buchung[], w: Wechsel): (Buchung | null)[] {
  if (w.art === "wertpapier") {
    return buchungen.map((b) => {
      if (b.stueckzahl === null) return null;
      const st = Big(b.stueckzahl);
      return { ...b, stueckzahl: (w.faktor === "mal100" ? st.times(100) : st.div(100)).toString() };
    });
  }
  if (w.art !== "zu_betrag") return buchungen.map(() => null);
  let vorher = 0;
  return buchungen.map((b, i) => {
    if (b.art !== "kauf" && b.art !== "verkauf") return null;
    // Einstand nach dieser Buchung (in Listenreihenfolge, wie der Rechenkern)
    const e = einstandAm(buchungen.slice(0, i + 1), "9999-12-31");
    const nachher = e.ok ? (euroZuCent(e.einstand) ?? 0) : vorher;
    const diff = nachher - vorher;
    vorher = nachher;
    return { datum: b.datum, art: diff >= 0 ? "einzahlung" : "auszahlung", stueckzahl: null, betrag: Math.abs(diff) };
  });
}

/** Stückzahl (bzw. Nennwert) und Kurs heute, wenn eine Betrags-Art zum Wertpapier wird. */
export function heutePruefen(
  nach: Eingabeart,
  e: { stueck: string; kurs: string },
): { ok: true; stueckzahl: string; kurs: string } | { ok: false; fehler: { stueck?: string; kurs?: string } } {
  const fehler: { stueck?: string; kurs?: string } = {};
  const nennwert = nach === "nennwert_kurs_prozent";
  const s: Eingabe<string> = nennwert ? leseNennwert(e.stueck) : leseStueckzahl(e.stueck);
  if (!e.stueck.trim()) fehler.stueck = nennwert ? "Bitte gib den Nennwert ein." : "Bitte gib die Stückzahl ein.";
  else if (!s.ok) fehler.stueck = s.fehler;
  else if (Big(s.wert).eq(0)) fehler.stueck = "Die Stückzahl muss größer als 0 sein.";
  const k = leseKurs(e.kurs);
  if (!e.kurs.trim()) fehler.kurs = "Bitte gib den aktuellen Kurs ein.";
  else if (!k.ok) fehler.kurs = k.fehler;
  if (fehler.stueck || fehler.kurs || !s.ok || !k.ok) return { ok: false, fehler };
  return { ok: true, stueckzahl: s.wert, kurs: k.wert };
}

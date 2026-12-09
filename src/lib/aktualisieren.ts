// Werte-Assistent „Werte aktualisieren“ (KAN-29): welche Anlage welche Karte bekommt, was die Karte
// vorschlägt und was aus den Eingaben gespeichert wird. Ohne Datenbank und ohne Oberfläche, damit es
// testbar ist.
//
// Regeln (Plan, Abschnitt „Der Aktualisierungs-Assistent“):
// - Konto für Konto in der Reihenfolge der Auszüge, je Anlage eine Karte. Jede Karte legt einen neuen
//   Wertstand mit heutigem Datum an, statt den alten zu überschreiben.
// - Wertpapiere: neuer Kurs, Stückzahl vorausgefüllt. Ändert sie sich, fragt der einfache Weg nach dem
//   neuen Kaufwert (Differenz als Ein-/Auszahlung), der genaue Weg nach dem Betrag laut Abrechnung
//   (Kauf/Verkauf). So zählt ein Nachkauf nie als Gewinn.
// - Betrags-Arten (Tagesgeld, Konto, eigene): neuer Betrag; Ein- und Auszahlungen werden zu Buchungen,
//   der Rest der Differenz sind Zinsen bzw. Wertänderung.
// - Festgeld: übersprungen, solange es läuft. Fällig: ausgezahlt (Anlage endet), verlängert (neue
//   Laufzeit) oder umgebucht (Auszahlung hier, Einzahlung in der Zielanlage). Die Zinsen erscheinen als
//   Gewinn der Anlage, nicht als eigene Zeile in `ertrag` (Entscheidung Jan 08.12.2026).
// - Fremdwährung: zusätzlich der Umrechnungskurs (im Wertstand). Buchungen sind immer in Euro.
import { Big, centZuEuro, type Dezimal, euroZuCent, nachkommastellen } from "./rechnen/dezimal";
import { type Buchung, einstandAm, kaufwertBuchung, vorgeschlagenerKaufwert } from "./rechnen/einstand";
import { type Eingabe, leseBetragCent, leseDatum, leseDezimal, leseKurs, leseStueckzahl } from "./rechnen/eingabe";
import { auffaelligerSprung } from "./rechnen/sprung";
import { type PositionDaten, veraenderungImZeitraum, wertZum } from "./rechnen/veraenderung";
import { massgeblicherStand, type Wertstand } from "./rechnen/wert";
import { festgeldZinsen } from "./rechnen/zinsen";
import { zeigeBetrag, zeigeDatum, zeigeZahl } from "./rechnen/anzeige";
import { istWertpapier, leseNennwert } from "./anlegen";
import type { BuchungZeile, Klasse, Konto, Position, Typ, WertstandZeile } from "./daten/tabellen";

/** Alles, was eine Karte über ihre Anlage wissen muss. Stände und Buchungen nach Datum, dann id. */
export interface AnlageDaten {
  position: Position;
  typ: Pick<Typ, "id" | "name" | "eingabeart">;
  konto: Pick<Konto, "id" | "bank" | "name" | "reihenfolge">;
  /** Schulden zählen in der Zusammenfassung negativ; ohne Klasse wie Vermögen. */
  klasse: Pick<Klasse, "zaehlt_als"> | null;
  staende: WertstandZeile[];
  buchungen: BuchungZeile[];
}

export type KartenArt = "wertpapier" | "betrag" | "festgeld";

/** Welche Karte eine Anlage bekommt; `null` heißt überspringen (beendet, Festgeld läuft noch). */
export function kartenArt(a: AnlageDaten, heute: string): KartenArt | null {
  if (a.position.beendet_am !== null) return null;
  const art = a.typ.eingabeart;
  if (istWertpapier(art)) return "wertpapier";
  // Ohne Fälligkeit weiß das Programm nicht, wann es fällig ist: dann wie Tagesgeld nach dem Betrag fragen.
  if (art === "betrag_zins_laufzeit" && a.position.faellig_am !== null) return a.position.faellig_am <= heute ? "festgeld" : null;
  return "betrag";
}

/** Der Lauf ist ein Durchgang des Assistenten; was danach gespeichert wurde, gehört zu ihm. */
export interface Lauf {
  /** ISO-Datum des Starts */
  begonnen: string;
  /** Größte Wertstand-id beim Start: jede Anlage mit einem neueren Wertstand ist in diesem Lauf erledigt. */
  wertstand_ab: number;
}

export function erledigt(a: AnlageDaten, lauf: Lauf): boolean {
  return a.staende.some((s) => s.id > lauf.wertstand_ab);
}

/** Die Karten des Laufs: erledigte bleiben an ihrem Platz, auch wenn sie jetzt übersprungen würden. */
export function kartenDesLaufs(anlagen: readonly AnlageDaten[], lauf: Lauf, heute: string): AnlageDaten[] {
  return anlagen.filter((a) => erledigt(a, lauf) || kartenArt(a, heute) !== null);
}

// ---------------------------------------------------------------- Eingaben und Vorschläge

/** Was der Nutzer auf einer Karte eintippt, so wie es in den Feldern steht. */
export interface KartenEingabe {
  /** Wertpapier: neuer Kurs je Stück bzw. in % */
  kurs: string;
  /** Wertpapier: Stückzahl bzw. Nennwert, vorausgefüllt */
  stueck: string;
  /** Fremdwährung: 1 Einheit in Euro, vorausgefüllt */
  umrechnung: string;
  /** Einfacher Weg, Stückzahl geändert: Kaufwert gesamt in Euro (Vorschlag) */
  kaufwert: string;
  /** Genauer Weg, Stückzahl geändert: Euro laut Abrechnung */
  abrechnung: string;
  /** Betrags-Arten: neuer Betrag; Festgeld: ausgezahlter bzw. neuer Betrag */
  betrag: string;
  bewegung: "nein" | "ein" | "aus";
  bewegungBetrag: string;
  festgeld: "ausgezahlt" | "verlaengert" | "umgebucht" | null;
  zinssatz: string;
  faellig: string;
  /** Umgebucht: Zielanlage */
  ziel: number | null;
  /** Umgebucht: die Einzahlung steht in der Zielanlage schon (dort heute angegeben) */
  zielSchonGebucht: boolean;
}

export const LEERE_KARTE: KartenEingabe = {
  kurs: "",
  stueck: "",
  umrechnung: "",
  kaufwert: "",
  abrechnung: "",
  betrag: "",
  bewegung: "nein",
  bewegungBetrag: "",
  festgeld: null,
  zinssatz: "",
  faellig: "",
  ziel: null,
  zielSchonGebucht: false,
};

/** Dezimaltext so, wie man ihn eintippt: Komma, keine Tausenderpunkte („1234,5“). Die Eingabeprüfung liest es wieder. */
export function alsEingabe(d: Dezimal | string): string {
  return Big(d).toString().replace(".", ",");
}

/** Betrag in Cent als Eingabetext mit zwei Stellen („1234,50“). */
export function centAlsEingabe(cent: number): string {
  return centZuEuro(cent).toFixed(2).replace(".", ",");
}

/** Was der Rechenkern über die Anlage wissen muss; im genauen Weg zählt die Stückzahl laut Buchungen (KAN-299). */
export function positionDaten(a: AnlageDaten): PositionDaten {
  return { art: a.typ.eingabeart, waehrung: a.position.waehrung, staende: a.staende, buchungen: a.buchungen, genau: a.position.erfassung === "genau" };
}

export function letzterStand(a: AnlageDaten, heute: string): Wertstand | null {
  return massgeblicherStand(a.staende, heute);
}

/** Stückzahl vor dieser Karte: genauer Weg aus den Buchungen, einfacher Weg aus dem letzten Wertstand. */
export function bisherigeStueck(a: AnlageDaten, heute: string): string {
  if (a.position.erfassung === "genau") {
    const e = einstandAm(a.buchungen, heute);
    if (e.ok) return e.stueck.toString();
  }
  return letzterStand(a, heute)?.stueckzahl ?? "0";
}

/** Kaufwert (Einstand) bis heute in Cent; bei kaputten Buchungen 0. */
export function bisherigerKaufwertCent(a: AnlageDaten, heute: string): number {
  const e = einstandAm(a.buchungen, heute);
  return e.ok ? (euroZuCent(e.einstand) ?? 0) : 0;
}

/** Festgeld fällig: angelegter Betrag + Zinsen bis zur Fälligkeit, wenn sich das ausrechnen lässt. */
export function festgeldEndbetragCent(a: AnlageDaten, heute: string): number | null {
  const s = letzterStand(a, heute);
  if (s?.betrag == null) return null;
  const p = a.position;
  const z = festgeldZinsen({ betrag: centZuEuro(s.betrag), zinssatz: p.zinssatz, beginn: p.beginn, faelligAm: p.faellig_am }, heute);
  return z === null ? s.betrag : euroZuCent(centZuEuro(s.betrag).plus(z.bisFaelligkeit));
}

/** Vorbelegung einer neuen Karte. Kurs und Betrag bleiben leer: sie sollen vom Auszug kommen. */
export function vorbelegen(a: AnlageDaten, art: KartenArt, heute: string): KartenEingabe {
  const s = letzterStand(a, heute);
  const e: KartenEingabe = { ...LEERE_KARTE };
  if (a.position.waehrung !== "EUR" && s?.umrechnungskurs) e.umrechnung = alsEingabe(s.umrechnungskurs);
  if (art === "wertpapier") e.stueck = alsEingabe(bisherigeStueck(a, heute));
  if (art === "festgeld") {
    const end = festgeldEndbetragCent(a, heute);
    if (end !== null) e.betrag = centAlsEingabe(end);
    if (a.position.zinssatz !== null) e.zinssatz = alsEingabe(a.position.zinssatz);
  }
  return e;
}

/** Einzahlungen dieser Anlage mit Datum heute, in Cent; z. B. ein schon angegebenes umgebuchtes Festgeld. */
export function heuteEingezahltCent(a: AnlageDaten, heute: string): number {
  return a.buchungen.filter((b) => b.datum === heute && b.art === "einzahlung").reduce((s, b) => s + b.betrag, 0);
}

/** Anlagen, auf die ein fälliges Festgeld umgebucht werden kann: Betrags-Arten in Euro, die noch laufen, keine Schulden. */
export function umbuchungsZiele(anlagen: readonly AnlageDaten[], quelle: AnlageDaten): AnlageDaten[] {
  return anlagen.filter(
    (a) =>
      a.position.id !== quelle.position.id &&
      a.position.beendet_am === null &&
      a.klasse?.zaehlt_als !== "schuld" &&
      a.position.waehrung === "EUR" &&
      (a.typ.eingabeart === "nur_betrag" || a.typ.eingabeart === "betrag_zins"),
  );
}

// ---------------------------------------------------------------- Auswerten

export type KartenFeld = Exclude<keyof KartenEingabe, "bewegung" | "zielSchonGebucht">;
export type KartenFehler = Partial<Record<KartenFeld, string>>;

export interface KartenErgebnis {
  wertstand: Wertstand;
  /** Buchungen dieser Anlage, in Euro */
  buchungen: Buchung[];
  /** Geänderte Angaben der Anlage (Festgeld verlängert oder beendet) */
  position: Partial<Pick<Position, "beginn" | "faellig_am" | "zinssatz" | "beendet_am">> | null;
  /** Umgebucht: Einzahlung in der Zielanlage */
  ziel: { position_id: number; buchung: Buchung } | null;
  /** Kurz, was gespeichert wird, z. B. „Kurs 98,40 €“ */
  text: string;
}

export type Auswertung =
  | { ok: true; ergebnis: KartenErgebnis; /** Hinweis bei auffälligem Sprung: nachfragen, nicht verbieten */ warnung: string | null }
  | { ok: false; fehler: KartenFehler };

function leseUmrechnung(roh: string): Eingabe<string> {
  const e = leseDezimal(roh);
  if (!e.ok) return { ok: false, fehler: roh.trim() ? e.fehler : "Bitte gib den Umrechnungskurs ein." };
  if (e.wert.lte(0)) return { ok: false, fehler: "Der Umrechnungskurs muss größer als 0 sein." };
  if (nachkommastellen(e.wert) > 8) return { ok: false, fehler: "Höchstens 8 Stellen nach dem Komma." };
  return { ok: true, wert: e.wert.toString() };
}

/** Pflichtbetrag in Cent, nicht negativ; `positiv`: größer als 0. */
function leseBetrag(roh: string, leer: string, positiv = false): Eingabe<number> {
  if (!roh.trim()) return { ok: false, fehler: leer };
  const b = leseBetragCent(roh);
  if (!b.ok) return b;
  if (b.wert < 0) return { ok: false, fehler: "Der Betrag kann nicht negativ sein." };
  if (positiv && b.wert === 0) return { ok: false, fehler: "Der Betrag muss größer als 0 sein." };
  return b;
}

/** Betrag in der Währung der Anlage → Euro-Cent; ohne Umrechnungskurs bei Euro unverändert. */
function inEuroCent(cent: number, umrechnung: string | null): number | null {
  return umrechnung === null ? cent : euroZuCent(centZuEuro(cent).times(umrechnung));
}

/** Kurs in Euro je Stück (bei Anleihen je Euro Nennwert), für den Kaufwert-Vorschlag. */
function euroJeStueck(a: AnlageDaten, kurs: string, umrechnung: string | null): string {
  let k = Big(kurs);
  if (a.typ.eingabeart === "nennwert_kurs_prozent") k = k.div(100);
  if (umrechnung !== null) k = k.times(umrechnung);
  return k.toString();
}

/**
 * Vorschlag für den neuen Kaufwert im einfachen Weg (Cent), sobald Kurs und Stückzahl lesbar sind und
 * sich die Stückzahl geändert hat; sonst `null`.
 */
export function kaufwertVorschlag(a: AnlageDaten, e: KartenEingabe, heute: string): number | null {
  if (a.position.erfassung !== "einfach") return null;
  const k = leseKurs(e.kurs);
  const s = a.typ.eingabeart === "nennwert_kurs_prozent" ? leseNennwert(e.stueck) : leseStueckzahl(e.stueck);
  if (!k.ok || !s.ok) return null;
  let umrechnung: string | null = null;
  if (a.position.waehrung !== "EUR") {
    const u = leseUmrechnung(e.umrechnung);
    if (!u.ok) return null;
    umrechnung = u.wert;
  }
  const alt = bisherigeStueck(a, heute);
  if (Big(alt).eq(s.wert)) return null;
  return vorgeschlagenerKaufwert(bisherigerKaufwertCent(a, heute), alt, s.wert, euroJeStueck(a, k.wert, umrechnung));
}

/** Prüft die Eingaben einer Karte. Bei Fehlern kommen alle auf einmal zurück, je Feld eine Meldung (Du-Form). */
export function karteAuswerten(a: AnlageDaten, art: KartenArt, e: KartenEingabe, heute: string): Auswertung {
  const fehler: KartenFehler = {};
  const alt = letzterStand(a, heute);

  // Fremdwährung: der Kurs rechnet den Wert und ausgezahlte Beträge in Euro um.
  let umrechnung: string | null = null;
  if (a.position.waehrung !== "EUR") {
    const u = leseUmrechnung(e.umrechnung);
    if (!u.ok) fehler.umrechnung = u.fehler;
    else umrechnung = u.wert;
  }

  if (art === "wertpapier") return wertpapier(a, e, heute, alt, umrechnung, fehler);
  if (art === "betrag") return betrag(a, e, heute, alt, umrechnung, fehler);
  return festgeld(a, e, heute, umrechnung, fehler);
}

function wertpapier(a: AnlageDaten, e: KartenEingabe, heute: string, alt: Wertstand | null, umrechnung: string | null, fehler: KartenFehler): Auswertung {
  const anleihe = a.typ.eingabeart === "nennwert_kurs_prozent";
  const k = leseKurs(e.kurs);
  if (!k.ok) fehler.kurs = e.kurs.trim() ? k.fehler : "Bitte gib den Kurs vom Auszug ein.";
  const s = anleihe ? leseNennwert(e.stueck) : leseStueckzahl(e.stueck);
  if (!s.ok) fehler.stueck = e.stueck.trim() ? s.fehler : anleihe ? "Bitte gib den Nennwert ein." : "Bitte gib die Stückzahl ein.";
  if (!k.ok || !s.ok || (a.position.waehrung !== "EUR" && umrechnung === null)) return { ok: false, fehler };

  const altStueck = bisherigeStueck(a, heute);
  const diff = Big(s.wert).minus(altStueck);
  const buchungen: Buchung[] = [];
  let text = `Kurs ${zeigeZahl(k.wert, { min: 2, max: 4 })}${anleihe ? " %" : a.position.waehrung === "EUR" ? " €" : ` ${a.position.waehrung}`}`;

  if (!diff.eq(0)) {
    if (a.position.erfassung === "einfach") {
      const kw = leseBetrag(e.kaufwert, "Bitte gib an, was du jetzt insgesamt dafür bezahlt hast.");
      if (!kw.ok) fehler.kaufwert = kw.fehler;
      else {
        const b = kaufwertBuchung(bisherigerKaufwertCent(a, heute), kw.wert, heute);
        if (b) buchungen.push(b);
      }
    } else {
      const ab = leseBetrag(e.abrechnung, diff.gt(0) ? "Bitte gib ein, was der Kauf laut Abrechnung gekostet hat." : "Bitte gib ein, was der Verkauf laut Abrechnung gebracht hat.");
      if (!ab.ok) fehler.abrechnung = ab.fehler;
      else buchungen.push({ datum: heute, art: diff.gt(0) ? "kauf" : "verkauf", stueckzahl: diff.abs().toString(), betrag: ab.wert });
    }
    const was = anleihe ? "Nennwert" : "Stück";
    text += `, ${was} ${zeigeZahl(altStueck, { max: 6 })} → ${zeigeZahl(s.wert, { max: 6 })}`;
  }
  if (Object.keys(fehler).length) return { ok: false, fehler };

  const warnung = auffaelligerSprung("Der Kurs ist", alt?.kurs ?? null, k.wert);
  return {
    ok: true,
    warnung,
    ergebnis: {
      wertstand: { datum: heute, stueckzahl: s.wert, kurs: k.wert, betrag: null, umrechnungskurs: umrechnung },
      buchungen,
      position: null,
      ziel: null,
      text,
    },
  };
}

function waehrungsText(a: AnlageDaten, cent: number): string {
  return a.position.waehrung === "EUR" ? zeigeBetrag(cent) : `${zeigeBetrag(cent).replace("€", a.position.waehrung)}`;
}

function betrag(a: AnlageDaten, e: KartenEingabe, heute: string, alt: Wertstand | null, umrechnung: string | null, fehler: KartenFehler): Auswertung {
  const b = leseBetrag(e.betrag, "Bitte gib den Betrag vom Auszug ein.");
  if (!b.ok) fehler.betrag = b.fehler;
  const buchungen: Buchung[] = [];
  if (e.bewegung !== "nein") {
    // Ein- und Auszahlungen in Euro, wie alle Buchungen
    const bw = leseBetrag(e.bewegungBetrag, e.bewegung === "ein" ? "Wie viel hast du eingezahlt?" : "Wie viel hast du abgehoben?", true);
    if (!bw.ok) fehler.bewegungBetrag = bw.fehler;
    else buchungen.push({ datum: heute, art: e.bewegung === "ein" ? "einzahlung" : "auszahlung", stueckzahl: null, betrag: bw.wert });
  }
  if (!b.ok || Object.keys(fehler).length) return { ok: false, fehler };

  const warnung = auffaelligerSprung("Der Betrag ist", alt?.betrag == null ? null : centZuEuro(alt.betrag), centZuEuro(b.wert));
  return {
    ok: true,
    warnung,
    ergebnis: {
      wertstand: { datum: heute, stueckzahl: null, kurs: null, betrag: b.wert, umrechnungskurs: umrechnung },
      buchungen,
      position: null,
      ziel: null,
      text: `Betrag ${waehrungsText(a, b.wert)}${buchungen.length ? `, ${buchungen[0].art === "einzahlung" ? "eingezahlt" : "abgehoben"} ${zeigeBetrag(buchungen[0].betrag)}` : ""}`,
    },
  };
}

function festgeld(a: AnlageDaten, e: KartenEingabe, heute: string, umrechnung: string | null, fehler: KartenFehler): Auswertung {
  if (e.festgeld === null) {
    fehler.festgeld = "Bitte wähle aus, was mit dem Geld passiert ist.";
    return { ok: false, fehler };
  }
  const leer: Record<NonNullable<KartenEingabe["festgeld"]>, string> = {
    ausgezahlt: "Wie viel wurde ausgezahlt?",
    verlaengert: "Wie viel liegt jetzt dort (mit den Zinsen)?",
    umgebucht: "Wie viel wurde umgebucht?",
  };
  const b = leseBetrag(e.betrag, leer[e.festgeld], true);
  if (!b.ok) fehler.betrag = b.fehler;

  if (e.festgeld === "verlaengert") {
    // Leer heißt: kein Zinssatz bekannt (freiwillig, wie beim Anlegen)
    let zinssatz: string | null = null;
    if (e.zinssatz.trim()) {
      const z = leseDezimal(e.zinssatz);
      if (!z.ok) fehler.zinssatz = z.fehler;
      else if (z.wert.abs().gte(100)) fehler.zinssatz = "Bitte gib den Zinssatz in Prozent an, z. B. 3,25.";
      else if (nachkommastellen(z.wert) > 4) fehler.zinssatz = "Höchstens 4 Stellen nach dem Komma.";
      else zinssatz = z.wert.toString();
    }
    let faellig: string | null = null;
    if (!e.faellig.trim()) fehler.faellig = "Bis wann ist es jetzt angelegt?";
    else {
      const d = leseDatum(e.faellig, heute);
      if (!d.ok) fehler.faellig = d.fehler;
      else if (d.wert <= heute) fehler.faellig = "Die neue Fälligkeit muss in der Zukunft liegen.";
      else faellig = d.wert;
    }
    if (!b.ok || Object.keys(fehler).length || faellig === null) return { ok: false, fehler };
    return {
      ok: true,
      warnung: null,
      ergebnis: {
        wertstand: { datum: heute, stueckzahl: null, kurs: null, betrag: b.wert, umrechnungskurs: umrechnung },
        buchungen: [],
        // Die neue Laufzeit beginnt mit der alten Fälligkeit.
        position: { beginn: a.position.faellig_am, faellig_am: faellig, zinssatz },
        ziel: null,
        text: `Verlängert bis ${zeigeDatum(faellig)}, ${waehrungsText(a, b.wert)}`,
      },
    };
  }

  let ziel: number | null = null;
  if (e.festgeld === "umgebucht") {
    if (e.ziel === null) fehler.ziel = "Bitte wähle, wohin das Geld gegangen ist.";
    else ziel = e.ziel;
  }
  if (!b.ok || Object.keys(fehler).length) return { ok: false, fehler };

  // Ausgezahlt in der Währung der Anlage; die Buchung ist in Euro.
  const euro = inEuroCent(b.wert, umrechnung);
  if (euro === null) return { ok: false, fehler: { betrag: "Dieser Betrag ist zu groß." } };
  const auszahlung: Buchung = { datum: heute, art: "auszahlung", stueckzahl: null, betrag: euro };
  return {
    ok: true,
    warnung: null,
    ergebnis: {
      // Auch bei Wert 0 mit Umrechnungskurs: sonst gälte der Wert bei Fremdwährung als „Angabe fehlt“ (KAN-297)
      wertstand: { datum: heute, stueckzahl: null, kurs: null, betrag: 0, umrechnungskurs: umrechnung },
      buchungen: [auszahlung],
      position: { beendet_am: heute },
      // Schon in der Zielanlage angegeben: nicht noch einmal einzahlen (KAN-297)
      ziel: ziel === null || e.zielSchonGebucht ? null : { position_id: ziel, buchung: { ...auszahlung, art: "einzahlung" } },
      text: `${e.festgeld === "ausgezahlt" ? "Ausgezahlt" : "Umgebucht"}: ${zeigeBetrag(euro)}`,
    },
  };
}

/** Gleiche Eingaben wie beim letzten Speichern? Dann muss „Weiter“ nichts speichern. */
export function gleicheEingabe(x: KartenEingabe, y: KartenEingabe): boolean {
  return (Object.keys(LEERE_KARTE) as (keyof KartenEingabe)[]).every((k) => x[k] === y[k]);
}

// ---------------------------------------------------------------- Zusammenfassung (KAN-48)

export interface Zusammenfassung {
  /** Vermögen heute (Schulden abgezogen), Cent */
  gesamtCent: number;
  /** Seit der letzten Aktualisierung: Veränderung ohne Ein- und Auszahlungen; `null` beim ersten Mal */
  veraenderungCent: number | null;
  /** Seit der letzten Aktualisierung: eingezahlt − ausgezahlt, Cent; `null` beim ersten Mal */
  zuflussCent: number | null;
  /** Anlagen ohne berechenbaren Wert (z. B. Umrechnungskurs fehlt) */
  ohneWert: number;
}

/** Zufluss minus Abfluss mit Datum in (anfang, ende], in Euro. */
function netto(buchungen: readonly Buchung[], anfang: string, ende: string): Dezimal {
  return buchungen
    .filter((b) => b.datum > anfang && b.datum <= ende)
    .reduce((s, b) => (b.art === "kauf" || b.art === "einzahlung" ? s.plus(centZuEuro(b.betrag)) : s.minus(centZuEuro(b.betrag))), Big(0));
}

/** `anlagen`: alle Anlagen, auch beendete (ein ausgezahltes Festgeld gehört in die Bilanz des Zeitraums). */
export function zusammenfassen(anlagen: readonly AnlageDaten[], seit: string | null, heute: string): Zusammenfassung {
  let gesamt = Big(0);
  let veraenderung = Big(0);
  let zufluss = Big(0);
  let ohneWert = 0;
  for (const a of anlagen) {
    const vz = a.klasse?.zaehlt_als === "schuld" ? -1 : 1;
    const w = wertZum(positionDaten(a), heute);
    if (!w.erfasst) {
      if (w.grund === "angabe_fehlt") ohneWert++;
      continue;
    }
    gesamt = gesamt.plus(w.euro.times(vz));
    if (seit !== null) {
      const v = veraenderungImZeitraum(positionDaten(a), seit, heute);
      if (v !== null) veraenderung = veraenderung.plus(v.times(vz));
      zufluss = zufluss.plus(netto(a.buchungen, seit, heute).times(vz));
    }
  }
  return {
    gesamtCent: euroZuCent(gesamt) ?? 0,
    veraenderungCent: seit === null ? null : (euroZuCent(veraenderung) ?? 0),
    zuflussCent: seit === null ? null : (euroZuCent(zufluss) ?? 0),
    ohneWert,
  };
}

/** Sätze für den Abschluss, z. B. „Dein Vermögen ist seit dem 03.11.2026 um 1.240,00 € gestiegen.“ */
export function zusammenfassungText(z: Zusammenfassung, seit: string | null): string[] {
  const saetze: string[] = [];
  if (seit !== null && z.veraenderungCent !== null) {
    const seitText = `seit dem ${zeigeDatum(seit)}`;
    if (z.veraenderungCent > 0) saetze.push(`Dein Vermögen ist ${seitText} um ${zeigeBetrag(z.veraenderungCent)} gestiegen.`);
    else if (z.veraenderungCent < 0) saetze.push(`Dein Vermögen ist ${seitText} um ${zeigeBetrag(-z.veraenderungCent)} gesunken.`);
    else saetze.push(`Dein Vermögen ist ${seitText} gleich geblieben.`);
    if (z.zuflussCent && z.zuflussCent > 0) saetze.push(`Dazu hast du ${zeigeBetrag(z.zuflussCent)} neu angelegt; das zählt nicht als Gewinn.`);
    if (z.zuflussCent && z.zuflussCent < 0) saetze.push(`Außerdem hast du ${zeigeBetrag(-z.zuflussCent)} entnommen; das zählt nicht als Verlust.`);
  }
  saetze.push(`Du hast jetzt insgesamt ${zeigeBetrag(z.gesamtCent)}.`);
  if (z.ohneWert > 0) saetze.push(`${z.ohneWert === 1 ? "Eine Anlage fehlt" : `${z.ohneWert} Anlagen fehlen`} darin, weil eine Angabe fehlt.`);
  return saetze;
}

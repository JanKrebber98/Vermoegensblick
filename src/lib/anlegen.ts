// Neue Anlage anlegen (KAN-27): Eingaben des Assistenten prüfen und in Position, ersten Wertstand,
// erste Buchung und Feldwerte übersetzen. Ohne Datenbank und ohne Oberfläche, damit es testbar ist.
//
// Regeln:
// - Pflicht sind nur Typ, Konto, Name und der aktuelle Wert (Stück und Kurs, Nennwert und Kurs in %
//   oder Betrag). Alles andere ist freiwillig.
// - Der Einstand steht in den Buchungen: bei Wertpapieren im genauen Weg ein „Kauf“ mit Stückzahl,
//   sonst eine „Einzahlung“ (einfacher Weg und Betrags-Arten, Entscheidung Jan 08.12.2026).
// - Ohne Kaufwert zählt der heutige Wert als Kaufwert: lieber kein Gewinn als ein erfundener.
import { Big, euroZuCent, nachkommastellen } from "./rechnen/dezimal";
import type { Buchung } from "./rechnen/einstand";
import { type Eingabe, leseBetragCent, leseDatum, leseDezimal, leseKurs, leseStueckzahl } from "./rechnen/eingabe";
import { type Eingabeart, wertVonStand } from "./rechnen/wert";
import { feldWertLesen } from "./feldwerte";
import type { FeldDefinition, Position, Typ } from "./daten/tabellen";

/** Nennwert einer Anleihe: ein Euro-Betrag, „10.000“ heißt zehntausend. */
export function leseNennwert(roh: string): Eingabe<string> {
  const e = leseDezimal(roh);
  if (!e.ok) return e;
  if (e.wert.lt(0)) return { ok: false, fehler: "Der Nennwert kann nicht negativ sein." };
  if (nachkommastellen(e.wert) > 2) return { ok: false, fehler: "Höchstens 2 Stellen nach dem Komma." };
  return { ok: true, wert: e.wert.toString() };
}

/** Wertpapiere: Stück bzw. Nennwert mal Kurs. Nur sie haben den einfachen und den genauen Weg. */
export const istWertpapier = (art: Eingabeart) => art === "stueck_kurs" || art === "nennwert_kurs_prozent";
export const mitZins = (art: Eingabeart) => art === "betrag_zins" || art === "betrag_zins_laufzeit";

/**
 * Zinssatz (Betrags-Arten mit Zins) sowie Beginn und Fälligkeit (Festgeld): freiwillig, aber wenn
 * angegeben, dann gültig. Fehler landen in `fehler` (auch beim Bearbeiten, KAN-28).
 */
export function leseZinsUndLaufzeit(
  art: Eingabeart,
  e: { zinssatz: string; beginn: string; faellig: string },
  heute: string,
  fehler: Partial<Record<"zinssatz" | "beginn" | "faellig", string>>,
): { zinssatz: string | null; beginn: string | null; faellig: string | null } {
  let zinssatz: string | null = null;
  let beginn: string | null = null;
  let faellig: string | null = null;
  if (mitZins(art) && e.zinssatz.trim()) {
    const z = leseDezimal(e.zinssatz);
    if (!z.ok) fehler.zinssatz = z.fehler;
    else if (z.wert.abs().gte(100)) fehler.zinssatz = "Bitte gib den Zinssatz in Prozent an, z. B. 3,25.";
    else if (nachkommastellen(z.wert) > 4) fehler.zinssatz = "Höchstens 4 Stellen nach dem Komma.";
    else zinssatz = z.wert.toString();
  }
  if (art === "betrag_zins_laufzeit") {
    if (e.beginn.trim()) {
      const d = leseDatum(e.beginn, heute);
      if (!d.ok) fehler.beginn = d.fehler;
      else beginn = d.wert;
    }
    if (e.faellig.trim()) {
      const d = leseDatum(e.faellig, heute);
      if (!d.ok) fehler.faellig = d.fehler;
      else if (beginn && d.wert <= beginn) fehler.faellig = "Die Fälligkeit muss nach dem Beginn liegen.";
      else faellig = d.wert;
    }
  }
  return { zinssatz, beginn, faellig };
}

/** Was der Nutzer eintippt, so wie es in den Feldern steht. */
export interface AnlageEingabe {
  typ: Pick<Typ, "id" | "eingabeart"> | null;
  konto_id: number | null;
  name: string;
  isin: string;
  /** Stückzahl bzw. Nennwert */
  stueck: string;
  /** aktueller Kurs je Stück bzw. in % */
  kurs: string;
  betrag: string;
  zinssatz: string;
  beginn: string;
  faellig: string;
  /** Kaufwert gesamt oder Kaufkurs je Stück (bzw. in %) */
  kaufArt: "wert" | "kurs";
  kauf: string;
  erfassung: Position["erfassung"];
  kaufdatum: string;
  /** feld_id → eingetippter Text */
  felder: Record<number, string>;
}

export const LEERE_EINGABE: AnlageEingabe = {
  typ: null,
  konto_id: null,
  name: "",
  isin: "",
  stueck: "",
  kurs: "",
  betrag: "",
  zinssatz: "",
  beginn: "",
  faellig: "",
  kaufArt: "wert",
  kauf: "",
  erfassung: "einfach",
  kaufdatum: "",
  felder: {},
};

export interface NeueAnlage {
  position: Pick<Position, "konto_id" | "typ_id" | "name" | "isin" | "erfassung" | "zinssatz" | "beginn" | "faellig_am">;
  wertstand: { datum: string; stueckzahl: string | null; kurs: string | null; betrag: number | null };
  /** fehlt, wenn der Kaufwert 0 ist */
  buchung: (Buchung & { art: "kauf" | "einzahlung" }) | null;
  feldwerte: { feld_id: number; wert: string }[];
}

export type Feldname =
  | "typ"
  | "konto"
  | "name"
  | "stueck"
  | "kurs"
  | "betrag"
  | "zinssatz"
  | "beginn"
  | "faellig"
  | "kauf"
  | "kaufdatum"
  | `feld${number}`;
export type Fehler = Partial<Record<Feldname, string>>;

/** Prüft alle Eingaben. Bei Fehlern kommen alle auf einmal zurück, je Feld eine Meldung (Du-Form). */
export function anlagePruefen(
  e: AnlageEingabe,
  felder: readonly Pick<FeldDefinition, "id" | "feldart" | "auswahlwerte">[],
  heute: string,
): { ok: true; anlage: NeueAnlage } | { ok: false; fehler: Fehler } {
  const fehler: Fehler = {};
  if (!e.typ) fehler.typ = "Bitte wähle aus, was für eine Anlage es ist.";
  if (e.konto_id === null) fehler.konto = "Bitte wähle die Bank, bei der die Anlage liegt.";
  const name = e.name.trim();
  if (!name) fehler.name = "Bitte gib der Anlage einen Namen.";
  if (!e.typ) return { ok: false, fehler };

  const art = e.typ.eingabeart;
  const wertpapier = istWertpapier(art);
  let stueckzahl: string | null = null;
  let kurs: string | null = null;
  let betrag: number | null = null;

  if (wertpapier) {
    // Ein Nennwert ist ein Euro-Betrag: „10.000“ heißt zehntausend. Bei der Stückzahl ist „3.452“ unklar.
    const s = art === "nennwert_kurs_prozent" ? leseNennwert(e.stueck) : leseStueckzahl(e.stueck);
    if (!s.ok) fehler.stueck = e.stueck.trim() ? s.fehler : art === "stueck_kurs" ? "Bitte gib die Stückzahl ein." : "Bitte gib den Nennwert ein.";
    else if (Big(s.wert).eq(0)) fehler.stueck = "Die Stückzahl muss größer als 0 sein.";
    else stueckzahl = s.wert;
    const k = leseKurs(e.kurs);
    if (!k.ok) fehler.kurs = e.kurs.trim() ? k.fehler : "Bitte gib den aktuellen Kurs ein.";
    else kurs = k.wert;
  } else {
    const b = leseBetragCent(e.betrag);
    if (!b.ok) fehler.betrag = e.betrag.trim() ? b.fehler : "Bitte gib den aktuellen Betrag ein.";
    else if (b.wert < 0) fehler.betrag = "Der Betrag kann nicht negativ sein. Schulden legst du in einer Klasse „Schulden“ an.";
    else betrag = b.wert;
  }

  // Zins und Laufzeit: freiwillig, aber wenn angegeben, dann gültig
  const { zinssatz, beginn, faellig } = leseZinsUndLaufzeit(art, e, heute, fehler);

  // Aktueller Wert in Cent: Vorschlag für den Kaufwert
  const stand = { datum: heute, stueckzahl, kurs, betrag, umrechnungskurs: null };
  const aktuell = stueckzahl !== null && kurs !== null ? wertVonStand(art, "EUR", stand) : betrag !== null ? Big(betrag).div(100) : null;
  const aktuellCent = aktuell === null ? null : euroZuCent(aktuell);
  if (aktuell !== null && aktuellCent === null) fehler[wertpapier ? "kurs" : "betrag"] = "Dieser Wert ist zu groß.";

  // Kaufwert (nur Wertpapiere fragen danach; bei Betrags-Arten ist der Betrag selbst eingezahlt)
  let kaufCent: number | null = aktuellCent;
  if (wertpapier && e.kauf.trim()) {
    if (e.kaufArt === "wert") {
      const k = leseBetragCent(e.kauf);
      if (!k.ok) fehler.kauf = k.fehler;
      else if (k.wert < 0) fehler.kauf = "Der Kaufwert kann nicht negativ sein.";
      else kaufCent = k.wert;
    } else {
      const k = leseKurs(e.kauf);
      if (!k.ok) fehler.kauf = k.fehler;
      else if (stueckzahl !== null) {
        const wert = Big(stueckzahl).times(k.wert);
        kaufCent = euroZuCent(art === "nennwert_kurs_prozent" ? wert.div(100) : wert);
        if (kaufCent === null) fehler.kauf = "Dieser Betrag ist zu groß.";
      }
    }
  }

  // Datum der Buchung: Kaufdatum (genauer Weg), Beginn (Festgeld) oder heute; nie in der Zukunft,
  // sonst zählte der Einstand heute noch nicht.
  let buchungsdatum = heute;
  const genau = wertpapier && e.erfassung === "genau";
  if (genau && e.kaufdatum.trim()) {
    const d = leseDatum(e.kaufdatum, heute);
    if (!d.ok) fehler.kaufdatum = d.fehler;
    else if (d.wert > heute) fehler.kaufdatum = "Das Kaufdatum kann nicht in der Zukunft liegen.";
    else buchungsdatum = d.wert;
  } else if (beginn && beginn <= heute) {
    buchungsdatum = beginn;
  }

  // Freiwillige Felder der Vorlage und eigene Felder
  const feldwerte: { feld_id: number; wert: string }[] = [];
  for (const f of felder) {
    // Ein nicht beantwortetes Ja/Nein-Feld bleibt leer, statt still „Nein“ zu speichern.
    if (!(f.id in e.felder)) continue;
    const roh = e.felder[f.id];
    const w = feldWertLesen(f.feldart, roh, f.auswahlwerte, heute);
    if (!w.ok) fehler[`feld${f.id}`] = w.fehler;
    else if (w.wert !== null) feldwerte.push({ feld_id: f.id, wert: w.wert });
  }

  if (Object.keys(fehler).length || e.konto_id === null) return { ok: false, fehler };

  // Im genauen Weg stehen die Stücke in den Buchungen: der Kauf kommt immer, auch für 0 € (Geschenk,
  // KAN-296). Eine Einzahlung über 0 € wäre dagegen nichtssagend.
  const buchung: NeueAnlage["buchung"] = genau
    ? { datum: buchungsdatum, art: "kauf", stueckzahl, betrag: kaufCent ?? 0 }
    : kaufCent === null || kaufCent === 0
      ? null
      : { datum: buchungsdatum, art: "einzahlung", stueckzahl: null, betrag: kaufCent };

  return {
    ok: true,
    anlage: {
      position: {
        konto_id: e.konto_id,
        typ_id: e.typ.id,
        name,
        isin: wertpapier && e.isin.trim() ? e.isin.trim().toUpperCase() : null,
        erfassung: genau ? "genau" : "einfach",
        zinssatz,
        beginn,
        faellig_am: faellig,
      },
      wertstand: { datum: heute, stueckzahl, kurs, betrag },
      buchung,
      feldwerte,
    },
  };
}

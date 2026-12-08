// Mitgelieferte Vorlagen (KAN-43): fertige Felder für gängige Anlageformen. Beim Anlegen eines Typs
// lassen sich einzelne Felder abwählen. Felder mit festem `schluessel` fließen in Auswertungen ein.
// ISIN/WKN ist keine Vorlage-Feld, sondern die Spalte `position.isin`.
//
// Die Startvorschläge (Migration 0002) verweisen schon auf diese Vorlagen; ihre Felder legt
// Migration 0003 an. Beides muss übereinstimmen: geprüft in vorlagen.test.ts.
import type { Eingabeart } from "./rechnen/wert";
import type { Feldart } from "./daten/tabellen";

export interface FeldVorlage {
  schluessel: string;
  name: string;
  feldart: Feldart;
  auswahlwerte?: string[];
  in_tabelle_zeigen: boolean;
}

export interface Vorlage {
  id: string;
  name: string;
  /** Passende Eingabeart; beim Wählen der Vorlage vorgeschlagen */
  eingabeart: Eingabeart;
  felder: FeldVorlage[];
}

export const VORLAGEN: readonly Vorlage[] = [
  {
    id: "etf_fonds",
    name: "ETF, Fonds",
    eingabeart: "stueck_kurs",
    felder: [
      { schluessel: "ausschuettung", name: "Ausschüttung", feldart: "auswahl", auswahlwerte: ["ausschüttend", "thesaurierend"], in_tabelle_zeigen: true },
      { schluessel: "ter", name: "TER (laufende Kosten)", feldart: "prozent", in_tabelle_zeigen: true },
      { schluessel: "sparplan_rate", name: "Sparplanrate", feldart: "betrag", in_tabelle_zeigen: false },
      {
        schluessel: "sparplan_rhythmus",
        name: "Sparplan-Rhythmus",
        feldart: "auswahl",
        auswahlwerte: ["monatlich", "alle 2 Monate", "vierteljährlich", "halbjährlich", "jährlich"],
        in_tabelle_zeigen: false,
      },
    ],
  },
  {
    id: "aktie",
    name: "Aktie",
    eingabeart: "stueck_kurs",
    felder: [
      { schluessel: "land", name: "Land", feldart: "text", in_tabelle_zeigen: true },
      { schluessel: "branche", name: "Branche", feldart: "text", in_tabelle_zeigen: true },
    ],
  },
  {
    id: "festgeld",
    name: "Festgeld, Sparbrief",
    eingabeart: "betrag_zins_laufzeit",
    felder: [
      { schluessel: "zinsauszahlung", name: "Zinsauszahlung", feldart: "auswahl", auswahlwerte: ["jährlich", "am Ende"], in_tabelle_zeigen: false },
      { schluessel: "verlaengerung", name: "Verlängert sich automatisch", feldart: "ja_nein", in_tabelle_zeigen: false },
    ],
  },
  {
    id: "tagesgeld",
    name: "Tagesgeld, Sparbuch, Girokonto",
    eingabeart: "betrag_zins",
    felder: [{ schluessel: "zinsgarantie_bis", name: "Zinsgarantie bis", feldart: "datum", in_tabelle_zeigen: true }],
  },
];

export function vorlageZu(id: string | null): Vorlage | undefined {
  return id === null ? undefined : VORLAGEN.find((v) => v.id === id);
}

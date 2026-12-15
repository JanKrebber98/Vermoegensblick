// Export aller Anlagen als CSV für Excel (KAN-70). Eine Zeile je Anlage mit Klasse, Art, Bank, Konto,
// den Werten wie in „Meine Anlagen“ (heute, Veränderung seit Jahresbeginn) und allen eigenen Feldern.
// Dabei sind dieselben Anlagen wie in „Meine Anlagen“: ohne Art, Klasse oder Konto im Papierkorb; beendete
// stehen am Ende. Schulden stehen als positiver Betrag mit „Zählt als: Schulden“.
// Deutsches Excel: Semikolon als Trenner, Komma als Dezimalzeichen, keine Tausenderpunkte und kein „€“
// in Zahlen (sonst wird es Text), Datum TT.MM.JJJJ. BOM und Zeilenenden setzt Rust beim Speichern.
import type { AnlageDaten } from "./aktualisieren";
import type { FeldDefinition } from "./daten/tabellen";
import { blattBerechnen, type BlattEingabe, feldSpalten, type Zeile } from "./meineAnlagen";
import { zeigeDatum } from "./rechnen/anzeige";
import { Big, centZuEuro, type Dezimal } from "./rechnen/dezimal";
import { grenzen } from "./zeitraum";

export type ExportDaten = Omit<BlattEingabe, "heute" | "zeitraum" | "felder"> & {
  /** Alle eigenen Felder außerhalb des Papierkorbs, nicht nur die mit „in Tabelle zeigen“ */
  felder: readonly Pick<FeldDefinition, "id" | "typ_id" | "name" | "feldart" | "reihenfolge" | "in_tabelle_zeigen">[];
};

/** Eine Zelle: mit Anführungszeichen, wenn Trenner, Anführungszeichen oder Zeilenumbruch darin stehen. */
export function zelle(text: string): string {
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Länge, bis zu der Excel einen Text in einer Formel `="…"` annimmt. */
const MAX_FORMELTEXT = 255;

/**
 * Freier Text (Namen, Notizen, eigene Felder). Excel würde sonst
 * - Text, der wie eine Formel beginnt (`=`, `+`, `-`, `@`), ausrechnen,
 * - Text, der wie eine Zahl oder ein Datum aussieht, umwandeln: „0012345“ verliert die Nullen, eine
 *   16-stellige Kontonummer die letzte Ziffer, „1-2“ wird ein Datum.
 * Solcher Text wird als `="…"` geschrieben: Excel zeigt genau den Text, ohne etwas auszurechnen. Nur sehr
 * langer Text (über 255 Zeichen, mehr nimmt Excel in einer Formel nicht) bekommt stattdessen ein `'` davor.
 */
export function textZelle(text: string | null): string {
  if (text === null) return "";
  const formel = /^[=+\-@\t\r]/.test(text);
  const zahlAehnlich = /^[\d\s.,/:+\-]+$/.test(text) && /\d/.test(text);
  if (!formel && !zahlAehnlich) return zelle(text);
  if (text.length <= MAX_FORMELTEXT && !/[\r\n]/.test(text)) return zelle(`="${text.replace(/"/g, '""')}"`);
  return zelle(formel ? `'${text}` : text);
}

/** Zahl deutsch ohne Tausenderpunkte: „-1234,5“. */
export function zahlZelle(wert: Dezimal | string | null, stellen?: number): string {
  if (wert === null) return "";
  const b = Big(typeof wert === "string" ? wert.replace(",", ".") : wert);
  return (stellen === undefined ? b.toFixed() : b.toFixed(stellen)).replace(".", ",");
}

export const betragZelle = (cent: number | null) => (cent === null ? "" : zahlZelle(centZuEuro(cent), 2));
const datumZelle = (iso: string | null) => (iso ? zeigeDatum(iso) : "");

function feldZelle(feldart: FeldDefinition["feldart"], wert: string | null | undefined): string {
  if (wert === null || wert === undefined || wert === "") return "";
  switch (feldart) {
    case "text":
    case "auswahl":
      return textZelle(wert);
    case "zahl":
    case "prozent":
      return zahlZelle(wert);
    case "betrag":
      return betragZelle(Number(wert));
    case "datum":
      return datumZelle(wert);
    case "ja_nein":
      return wert === "1" ? "Ja" : "Nein";
  }
}

const KOPF = [
  "Klasse",
  "Zählt als",
  "Art",
  "Bank",
  "Konto",
  "Anlage",
  "ISIN",
  "Währung",
  "Wert (€)",
  "Stand vom",
  "Eingezahlt (€)",
  "Seit letzter Aktualisierung (€)",
  "Seit Kauf (€)",
  "Seit Kauf (%)",
  "Seit Jahresbeginn (€)",
  "Seit Jahresbeginn (%)",
  "Erträge seit Jahresbeginn (€)",
  "Anteil (%)",
  "Stückzahl bzw. Nennwert",
  "Kaufkurs (€, Anleihen in %)",
  "Kurs (Währung der Anlage, Anleihen in %)",
  "Zinssatz (%)",
  "Beginn",
  "Fällig am",
  "Zinsen bis heute (€)",
  "Zinsen bis Fälligkeit (€)",
  "Endbetrag (€)",
  "Zinsen pro Jahr (€)",
  "Beendet am",
  "Notiz",
];

/** Die ganze Datei als Text, Zeilen mit `\n` getrennt. */
export function exportCsv(daten: ExportDaten, heute: string): string {
  const g = grenzen({ raster: "jahr", jahr: Number(heute.slice(0, 4)), monat: 1 }, heute);
  const blatt = blattBerechnen({ ...daten, heute, zeitraum: { vortag: g.vortag, stichtag: g.stichtag } });
  // Wie in „Meine Anlagen“: in der Reihenfolge der Arten; gleicher Name (ohne Groß/klein) und Feldart teilen eine Spalte
  const typen = [...daten.typen].sort((x, y) => x.reihenfolge - y.reihenfolge || x.id - y.id);
  const spalten = feldSpalten(daten.felder, typen).map((s) => {
    const einheit = s.feldart === "prozent" ? " (%)" : s.feldart === "betrag" ? " (€)" : "";
    // Heißt ein eigenes Feld wie eine feste Spalte (z. B. „Notiz“), wird es unterscheidbar
    const titel = KOPF.includes(`${s.name}${einheit}`) || KOPF.includes(s.name) ? `${s.name} (eigenes Feld)${einheit}` : `${s.name}${einheit}`;
    return { ...s, titel };
  });
  const werte = new Map(daten.feldWerte.map((w) => [`${w.position_id}:${w.feld_id}`, w.wert]));
  const klasseVonTyp = new Map(daten.typen.map((t) => [t.id, daten.klassen.find((k) => k.id === t.klasse_id)]));

  const zeile = (a: AnlageDaten, z: Zeile | null): string => {
    const p = a.position;
    const klasse = klasseVonTyp.get(p.typ_id);
    const felder = spalten.map((s) => {
      const feldId = s.feldJeTyp.get(p.typ_id);
      return feldId === undefined ? "" : feldZelle(s.feldart, werte.get(`${p.id}:${feldId}`));
    });
    return [
      textZelle(klasse?.name ?? ""),
      klasse?.zaehlt_als === "schuld" ? "Schulden" : "Vermögen",
      textZelle(a.typ.name),
      textZelle(a.konto.bank),
      textZelle(a.konto.name),
      textZelle(p.name),
      textZelle(p.isin),
      textZelle(p.waehrung),
      betragZelle(z?.wertCent ?? null),
      datumZelle(z?.standVom ?? null),
      betragZelle(z?.einstandCent ?? null),
      betragZelle(z?.seitPflegeCent ?? null),
      betragZelle(z?.veraenderung?.cent ?? null),
      zahlZelle(z?.veraenderung?.prozent ?? null, 2),
      betragZelle(z?.zeitraum?.cent ?? null),
      zahlZelle(z?.zeitraum?.prozent ?? null, 2),
      z ? betragZelle(z.ertraegeCent) : "",
      zahlZelle(z?.anteil ?? null, 2),
      zahlZelle(z?.stueck ?? null),
      zahlZelle(z?.kaufkurs ?? null, 4),
      zahlZelle(z?.kurs ?? null),
      zahlZelle(p.zinssatz),
      datumZelle(p.beginn),
      datumZelle(p.faellig_am),
      betragZelle(z?.zinsenBisherCent ?? null),
      betragZelle(z?.zinsenBisFaelligkeitCent ?? null),
      betragZelle(z?.endbetragCent ?? null),
      betragZelle(z?.zinsenProJahrCent ?? null),
      datumZelle(p.beendet_am),
      textZelle(p.notiz),
      ...felder,
    ].join(";");
  };

  const zeilen = [...blatt.bloecke, ...blatt.schulden].flatMap((b) => b.tabellen.flatMap((t) => t.gruppen.flatMap((g) => g.zeilen)));
  return [
    [...KOPF.map(zelle), ...spalten.map((s) => textZelle(s.titel))].join(";"),
    ...zeilen.map((z) => zeile(z.anlage, z)),
    ...blatt.beendet.map((a) => zeile(a, null)),
  ].join("\n");
}

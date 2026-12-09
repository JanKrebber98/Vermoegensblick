// Käufe und Verkäufe einer Anlage im genauen Weg speichern (KAN-30). Jede Funktion liefert eine Änderung
// für `aendern(…)`. Den Bestand prüft sie erst in der Warteschlange gegen die Buchungen, die dann in der
// Datenbank stehen: so kann auch eine zweite, gleichzeitige Änderung nie mehr verkaufen als vorhanden.
import { aenderungPruefen, buchungText, type Handelsart } from "../buchungen";
import type { Buchung } from "../rechnen/einstand";
import type { Eingabeart } from "../rechnen/wert";
import { type Aenderung, neuAnlegen, papierkorb } from "./aenderungen";
import { type BuchungZeile, buchungen, positionen, typen } from "./tabellen";

type Anlage = { id: number; name: string; eingabeart: Eingabeart };
type Handel = Buchung & { art: Handelsart };

/** Buchungen einer Anlage ohne Papierkorb, nach Datum, am selben Tag nach id. */
export const buchungenDerAnlage = (positionId: number) => buchungen.alle({ wo: { position_id: positionId } });

async function pruefen(a: Anlage, id: number | null, neu: Buchung | null) {
  const meldung = aenderungPruefen(a.eingabeart, await buchungenDerAnlage(a.id), id, neu);
  if (meldung) throw new Error(meldung);
}

/** Neuer Kauf oder Verkauf; Rückgängig entfernt ihn wieder. */
export function buchungAnlegen(a: Anlage, b: Handel): () => Promise<Aenderung> {
  return async () => {
    await pruefen(a, null, b);
    return neuAnlegen(buchungen, { ...b, position_id: a.id }, `${buchungText(a.eingabeart, b)} bei „${a.name}“ eingetragen`);
  };
}

/** Kauf oder Verkauf ändern; Rückgängig stellt die alten Angaben wieder her. */
export function buchungAendern(a: Anlage, id: number, b: Handel): () => Promise<Aenderung> {
  return async () => {
    const alt = await buchungen.nachId(id);
    if (!alt || alt.im_papierkorb || alt.position_id !== a.id) throw new Error("Diese Buchung gibt es nicht mehr. Bitte schau in die Liste.");
    await pruefen(a, id, b);
    const vorher = { datum: alt.datum, art: alt.art, stueckzahl: alt.stueckzahl, betrag: alt.betrag };
    return {
      beschreibung: `${buchungText(a.eingabeart, alt)} bei „${a.name}“ geändert`,
      befehle: [buchungen.aendern(id, b)],
      rueckgaengig: [buchungen.aendern(id, vorher)],
    };
  };
}

/** In den Papierkorb; abgelehnt, wenn danach ein Verkauf nicht mehr gedeckt wäre (z. B. ohne seinen Kauf). */
export function buchungEntfernen(a: Anlage, b: BuchungZeile): () => Promise<Aenderung> {
  return async () => {
    await pruefen(a, b.id, null);
    return papierkorb(buchungen, b.id, true, `${buchungText(a.eingabeart, b)} bei „${a.name}“ entfernt`);
  };
}

/** Aus dem Papierkorb zurückholen; abgelehnt, wenn sonst mehr verkauft wäre als vorhanden. */
export function buchungZurueckholen(id: number): () => Promise<Aenderung> {
  return async () => {
    const b = await buchungen.nachId(id);
    if (!b) throw new Error("Diese Buchung gibt es nicht mehr.");
    const p = await positionen.nachId(b.position_id);
    const t = p && (await typen.nachId(p.typ_id));
    if (!p || !t) throw new Error("Die Anlage zu dieser Buchung gibt es nicht mehr.");
    const a = { id: p.id, name: p.name, eingabeart: t.eingabeart };
    await pruefen(a, b.id, b);
    return papierkorb(buchungen, b.id, false, `${buchungText(a.eingabeart, b)} bei „${a.name}“ zurückgeholt`);
  };
}

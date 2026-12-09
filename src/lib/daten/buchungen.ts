// Käufe und Verkäufe einer Anlage im genauen Weg speichern (KAN-30). Jede Funktion liefert eine Änderung
// für `aendern(…)`. Den Bestand prüft sie erst in der Warteschlange gegen die Buchungen, die dann in der
// Datenbank stehen: so kann auch eine zweite, gleichzeitige Änderung nie mehr verkaufen als vorhanden.
//
// Buchungen, die der Werte-Assistent im laufenden Lauf geschrieben hat, ändert nur der Assistent selbst
// (mit „Zurück“): sonst passt sein Gedächtnis nicht mehr zu den Zeilen (KAN-298).
import { aenderungPruefen, buchungText, type Handelsart } from "../buchungen";
import type { Buchung } from "../rechnen/einstand";
import type { Eingabeart } from "../rechnen/wert";
import { type Aenderung, neuAnlegen, papierkorb } from "./aenderungen";
import { vomAssistenten } from "./aktualisieren";
import { type BuchungZeile, buchungen, positionen, typen } from "./tabellen";

type Anlage = { id: number; name: string; eingabeart: Eingabeart };
type Handel = Buchung & { art: Handelsart };

export const VOM_ASSISTENTEN =
  "Diesen Eintrag hat „Werte aktualisieren“ gerade angelegt. Ändern kannst du ihn dort: geh mit „Zurück“ auf die Karte dieser Anlage.";

/** Buchungen einer Anlage ohne Papierkorb, nach Datum, am selben Tag nach id. */
export const buchungenDerAnlage = (positionId: number) => buchungen.alle({ wo: { position_id: positionId } });

/** Die Anlage muss zu sehen sein, und danach muss der Bestand an jedem Tag aufgehen. */
async function pruefen(a: Anlage, id: number | null, neu: Buchung | null) {
  const p = await positionen.nachId(a.id);
  if (!p || p.im_papierkorb) throw new Error(`Die Anlage „${a.name}“ liegt im Papierkorb. Hol sie zuerst zurück.`);
  const meldung = aenderungPruefen(a.eingabeart, await buchungenDerAnlage(a.id), id, neu);
  if (meldung) throw new Error(meldung);
}

/** Die Buchung, wie sie jetzt in der Datenbank steht; abgelehnt, wenn sie fehlt, im Papierkorb liegt oder vom Assistenten ist. */
async function aktuelle(a: Anlage, id: number): Promise<BuchungZeile> {
  const b = await buchungen.nachId(id);
  if (!b || b.im_papierkorb || b.position_id !== a.id) throw new Error("Diesen Eintrag gibt es nicht mehr. Bitte schau in die Liste.");
  if (vomAssistenten(id)) throw new Error(VOM_ASSISTENTEN);
  return b;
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
    const alt = await aktuelle(a, id);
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
export function buchungEntfernen(a: Anlage, id: number): () => Promise<Aenderung> {
  return async () => {
    const b = await aktuelle(a, id);
    await pruefen(a, id, null);
    return papierkorb(buchungen, id, true, `${buchungText(a.eingabeart, b)} bei „${a.name}“ entfernt`);
  };
}

/** Aus dem Papierkorb zurückholen; abgelehnt, wenn die Anlage im Papierkorb liegt oder sonst mehr verkauft wäre als vorhanden. */
export function buchungZurueckholen(id: number): () => Promise<Aenderung> {
  return async () => {
    const b = await buchungen.nachId(id);
    if (!b || !b.im_papierkorb) throw new Error("Dieser Eintrag liegt nicht mehr im Papierkorb.");
    const p = await positionen.nachId(b.position_id);
    const t = p && (await typen.nachId(p.typ_id));
    if (!p || !t) throw new Error("Die Anlage zu diesem Eintrag gibt es nicht mehr.");
    const a = { id: p.id, name: p.name, eingabeart: t.eingabeart };
    await pruefen(a, b.id, b);
    return papierkorb(buchungen, b.id, false, `${buchungText(a.eingabeart, b)} bei „${a.name}“ zurückgeholt`);
  };
}

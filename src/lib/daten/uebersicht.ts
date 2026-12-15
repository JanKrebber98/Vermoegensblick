// Daten für den Reiter „Übersicht“ (KAN-54). Gerechnet wird in `../uebersicht.ts`.
import { anlagenLaden, letzteAktualisierung } from "./aktualisieren";
import { klassen, typen } from "./tabellen";
import { db, type Quelle } from "../db";
import { einstellungLesen, USB_SICHERUNG_AM } from "../einstellungen";
import { type UebersichtAnlage, uebersichtBerechnen } from "../uebersicht";

/** Anlagen mit ihrer Klasse; ohne Klasse (Art oder Klasse im Papierkorb) fehlen sie, wie in „Meine Anlagen“. */
async function anlagenMitKlasse(quelle: Quelle): Promise<UebersichtAnlage[]> {
  const [alle, t, k] = await Promise.all([anlagenLaden(quelle), typen.alle({}, quelle), klassen.alle({}, quelle)]);
  const klasseVonTyp = new Map(t.map((typ) => [typ.id, k.find((kl) => kl.id === typ.klasse_id)]));
  const anlagen: UebersichtAnlage[] = [];
  for (const daten of alle) {
    const klasse = klasseVonTyp.get(daten.position.typ_id);
    if (klasse) anlagen.push({ daten, klasse });
  }
  return anlagen;
}

/**
 * Alle Anlagen wie in „Meine Anlagen“ sichtbar: Konto, Art und Klasse nicht im Papierkorb (KAN-298),
 * auch beendete (ein ausgezahltes Festgeld gehört in die Veränderung des Zeitraums).
 * `letzteUsbSicherung`: Tag der letzten USB-Sicherung, `null` = noch nie (KAN-68).
 */
export async function uebersichtLaden(): Promise<{ anlagen: UebersichtAnlage[]; letzteAktualisierung: string | null; letzteUsbSicherung: string | null }> {
  const [anlagen, letzte, usb] = await Promise.all([anlagenMitKlasse(db.abfrage), letzteAktualisierung(), einstellungLesen(USB_SICHERUNG_AM)]);
  return { anlagen, letzteAktualisierung: letzte, letzteUsbSicherung: usb };
}

/**
 * Gesamtvermögen (Vermögen minus Schulden, Cent) in einer Sicherung zu ihrem Tag (KAN-69), mit denselben
 * Regeln wie die Übersicht.
 */
export async function gesamtvermoegenIn(quelle: Quelle, tag: string): Promise<number> {
  return uebersichtBerechnen(await anlagenMitKlasse(quelle), tag, null).gesamtCent;
}

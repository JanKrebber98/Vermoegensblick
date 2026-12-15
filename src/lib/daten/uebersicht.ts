// Daten für den Reiter „Übersicht“ (KAN-54). Gerechnet wird in `../uebersicht.ts`.
import { anlagenLaden, letzteAktualisierung } from "./aktualisieren";
import { klassen, typen } from "./tabellen";
import { einstellungLesen, USB_SICHERUNG_AM } from "../einstellungen";
import type { UebersichtAnlage } from "../uebersicht";

/**
 * Alle Anlagen wie in „Meine Anlagen“ sichtbar: Konto, Art und Klasse nicht im Papierkorb (KAN-298),
 * auch beendete (ein ausgezahltes Festgeld gehört in die Veränderung des Zeitraums).
 * `letzteUsbSicherung`: Tag der letzten USB-Sicherung, `null` = noch nie (KAN-68).
 */
export async function uebersichtLaden(): Promise<{ anlagen: UebersichtAnlage[]; letzteAktualisierung: string | null; letzteUsbSicherung: string | null }> {
  const [alle, t, k, letzte, usb] = await Promise.all([anlagenLaden(), typen.alle(), klassen.alle(), letzteAktualisierung(), einstellungLesen(USB_SICHERUNG_AM)]);
  const klasseVonTyp = new Map(t.map((typ) => [typ.id, k.find((kl) => kl.id === typ.klasse_id)]));
  const anlagen: UebersichtAnlage[] = [];
  for (const daten of alle) {
    const klasse = klasseVonTyp.get(daten.position.typ_id);
    if (klasse) anlagen.push({ daten, klasse });
  }
  return { anlagen, letzteAktualisierung: letzte, letzteUsbSicherung: usb };
}

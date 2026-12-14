// Daten für den Reiter „Übersicht“ (KAN-54). Gerechnet wird in `../uebersicht.ts`.
import { anlagenLaden, letzteAktualisierung } from "./aktualisieren";
import { klassen, typen } from "./tabellen";
import type { UebersichtAnlage } from "../uebersicht";

/**
 * Alle Anlagen wie in „Meine Anlagen“ sichtbar: Konto, Art und Klasse nicht im Papierkorb (KAN-298),
 * auch beendete (ein ausgezahltes Festgeld gehört in die Veränderung des Zeitraums).
 */
export async function uebersichtLaden(): Promise<{ anlagen: UebersichtAnlage[]; letzteAktualisierung: string | null }> {
  const [alle, t, k, letzte] = await Promise.all([anlagenLaden(), typen.alle(), klassen.alle(), letzteAktualisierung()]);
  const klasseVonTyp = new Map(t.map((typ) => [typ.id, k.find((kl) => kl.id === typ.klasse_id)]));
  const anlagen: UebersichtAnlage[] = [];
  for (const daten of alle) {
    const klasse = klasseVonTyp.get(daten.position.typ_id);
    if (klasse) anlagen.push({ daten, klasse });
  }
  return { anlagen, letzteAktualisierung: letzte };
}

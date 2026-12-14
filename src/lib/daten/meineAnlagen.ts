// Daten für den Reiter „Meine Anlagen“ (KAN-55). Gerechnet wird in `../meineAnlagen.ts`.
import { einstellungLesen, einstellungSchreiben } from "../einstellungen";
import { blattBerechnen, type MeineAnlagenBlatt } from "../meineAnlagen";
import { anlagenLaden } from "./aktualisieren";
import { feldDefinitionen, feldWerte, klassen, typen } from "./tabellen";

/** Alles für das Blatt; Konto, Art und Klasse im Papierkorb blendet es aus (KAN-298). */
export async function blattLaden(heute: string): Promise<MeineAnlagenBlatt> {
  const [anlagen, t, k, felder, werte] = await Promise.all([anlagenLaden(), typen.alle(), klassen.alle(), feldDefinitionen.alle(), feldWerte.alle()]);
  return blattBerechnen({ anlagen, klassen: k, typen: t, felder: felder.filter((f) => f.in_tabelle_zeigen), feldWerte: werte, heute });
}

/** Umschalter „nach Art“ / „nach Bank“: die letzte Wahl bleibt (KAN-63). */
export type Gliederung = "art" | "bank";
const GLIEDERUNG = "meine_anlagen_gliederung";

export async function gliederungLesen(): Promise<Gliederung> {
  return (await einstellungLesen(GLIEDERUNG)) === "bank" ? "bank" : "art";
}

export const gliederungMerken = (g: Gliederung) => einstellungSchreiben(GLIEDERUNG, g);

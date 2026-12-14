// Daten für den Reiter „Meine Anlagen“ (KAN-55). Gerechnet wird in `../meineAnlagen.ts`.
import { einstellungLesen, einstellungSchreiben } from "../einstellungen";
import type { BlattEingabe } from "../meineAnlagen";
import { anlagenLaden } from "./aktualisieren";
import { ertraege, feldDefinitionen, feldWerte, klassen, typen } from "./tabellen";

export type BlattDaten = Omit<BlattEingabe, "heute" | "zeitraum">;

/** Alles für das Blatt; Konto, Art und Klasse im Papierkorb blendet die Rechnung aus (KAN-298). */
export async function blattDatenLaden(): Promise<BlattDaten> {
  const [anlagen, t, k, felder, werte, ertr] = await Promise.all([
    anlagenLaden(),
    typen.alle(),
    klassen.alle(),
    feldDefinitionen.alle(),
    feldWerte.alle(),
    ertraege.alle(),
  ]);
  return { anlagen, klassen: k, typen: t, felder: felder.filter((f) => f.in_tabelle_zeigen), feldWerte: werte, ertraege: ertr };
}

/** Umschalter „nach Art“ / „nach Bank“: die letzte Wahl bleibt (KAN-63). */
export type Gliederung = "art" | "bank";
const GLIEDERUNG = "meine_anlagen_gliederung";

export async function gliederungLesen(): Promise<Gliederung> {
  return (await einstellungLesen(GLIEDERUNG)) === "bank" ? "bank" : "art";
}

export const gliederungMerken = (g: Gliederung) => einstellungSchreiben(GLIEDERUNG, g);

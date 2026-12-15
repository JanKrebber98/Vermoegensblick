// Daten für den Vermögensbericht (KAN-71): einmal laden, gerechnet wird in `../bericht.ts`.
import type { BerichtDaten } from "../bericht";
import { blattDatenLaden } from "./meineAnlagen";
import { klassen, toepfe } from "./tabellen";

export async function berichtDatenLaden(): Promise<BerichtDaten> {
  const [blatt, k, t] = await Promise.all([blattDatenLaden(), klassen.alle(), toepfe.alle()]);
  // `blattDatenLaden` liest dieselben Klassen; hier mit Topf für das Rebalancing
  return { ...blatt, klassen: k, toepfe: t };
}

// Jahr oder Monat für alle Auswertungen (KAN-57): die letzte Wahl bleibt in `auswertung_zeitraum`.
import { einstellungLesen, einstellungSchreiben } from "../einstellungen";
import type { Raster } from "../zeitraum";

const ZEITRAUM = "auswertung_zeitraum";

export async function rasterLesen(): Promise<Raster> {
  return (await einstellungLesen(ZEITRAUM)) === "monat" ? "monat" : "jahr";
}

/** Nur eine Vorliebe: scheitert das Speichern, gilt die Wahl bis zum Neustart. */
export const rasterMerken = (r: Raster) => einstellungSchreiben(ZEITRAUM, r).catch(() => {});

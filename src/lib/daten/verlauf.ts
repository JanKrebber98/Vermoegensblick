// Daten für den Reiter „Verlauf“ (KAN-56). Gerechnet wird in `../verlauf.ts`.
import { einstellungLesen, einstellungSchreiben } from "../einstellungen";
import type { Raster, VerlaufAnlage } from "../verlauf";
import { uebersichtLaden } from "./uebersicht";

/** Dieselben Anlagen wie in Übersicht und „Meine Anlagen“, auch beendete (ihr Verlauf bleibt sichtbar). */
export async function verlaufLaden(): Promise<VerlaufAnlage[]> {
  const { anlagen } = await uebersichtLaden();
  return anlagen.map(({ daten, klasse }) => ({ daten, schuld: klasse.zaehlt_als === "schuld" }));
}

/** Jahr oder Monat; dieselbe Einstellung nutzt später der Zeitraum-Umschalter aller Auswertungen (KAN-57). */
const ZEITRAUM = "auswertung_zeitraum";

export async function rasterLesen(): Promise<Raster> {
  return (await einstellungLesen(ZEITRAUM)) === "monat" ? "monat" : "jahr";
}

export const rasterMerken = (r: Raster) => einstellungSchreiben(ZEITRAUM, r);

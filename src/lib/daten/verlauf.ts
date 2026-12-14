// Daten für den Reiter „Verlauf“ (KAN-56). Gerechnet wird in `../verlauf.ts`.
import type { VerlaufAnlage } from "../verlauf";
import { uebersichtLaden } from "./uebersicht";

/** Dieselben Anlagen wie in Übersicht und „Meine Anlagen“, auch beendete (ihr Verlauf bleibt sichtbar). */
export async function verlaufLaden(): Promise<VerlaufAnlage[]> {
  const { anlagen } = await uebersichtLaden();
  return anlagen.map(({ daten, klasse }) => ({ daten, schuld: klasse.zaehlt_als === "schuld" }));
}

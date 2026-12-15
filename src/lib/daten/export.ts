// Daten für den CSV-Export (KAN-70): wie „Meine Anlagen“, aber mit allen eigenen Feldern.
import type { ExportDaten } from "../export";
import { anlagenLaden } from "./aktualisieren";
import { ertraege, feldDefinitionen, feldWerte, klassen, typen } from "./tabellen";

export async function exportDatenLaden(): Promise<ExportDaten> {
  const [anlagen, t, k, felder, werte, ertr] = await Promise.all([
    anlagenLaden(),
    typen.alle(),
    klassen.alle(),
    feldDefinitionen.alle(),
    feldWerte.alle(),
    ertraege.alle(),
  ]);
  return { anlagen, klassen: k, typen: t, felder, feldWerte: werte, ertraege: ertr };
}

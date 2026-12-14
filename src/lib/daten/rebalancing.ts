// Daten für den Reiter „Rebalancing“ (KAN-65). Gerechnet wird in `../rebalancing.ts`.
import { anlagenLaden } from "./aktualisieren";
import { klassen, type Topf, toepfe, typen } from "./tabellen";
import type { RebalancingAnlage } from "../rebalancing";

/** Anlagen wie in „Meine Anlagen“ sichtbar (Konto, Art und Klasse nicht im Papierkorb) und alle Töpfe. */
export async function rebalancingLaden(): Promise<{ anlagen: RebalancingAnlage[]; toepfe: Topf[] }> {
  const [alle, t, k, tp] = await Promise.all([anlagenLaden(), typen.alle(), klassen.alle(), toepfe.alle()]);
  const klasseVonTyp = new Map(t.map((typ) => [typ.id, k.find((kl) => kl.id === typ.klasse_id)]));
  const anlagen: RebalancingAnlage[] = [];
  for (const daten of alle) {
    const klasse = klasseVonTyp.get(daten.position.typ_id);
    if (klasse) anlagen.push({ daten, klasse });
  }
  return { anlagen, toepfe: tp };
}

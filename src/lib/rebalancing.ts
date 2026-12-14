// Reiter „Rebalancing“ (KAN-65): Ist und Ziel je Topf mit Umschichtbetrag.
// Reine Rechnung ohne Datenbank; geladen wird in `daten/rebalancing.ts`.
//
// Ein Topf fasst Klassen zusammen (Plan, Rebalancing). Gezählt wird der Wert heute aller laufenden
// Anlagen, deren Klasse einem Topf zugeordnet ist. Klassen, die als Schuld zählen, und Klassen ohne
// Topf zählen nicht mit. Das Tool nennt nur Beträge je Topf, keine Empfehlung für einzelne Papiere.
import { type AnlageDaten, positionDaten } from "./aktualisieren";
import type { Klasse, Topf } from "./daten/tabellen";
import { Big, type Dezimal, euroZuCent } from "./rechnen/dezimal";
import { wertZum } from "./rechnen/veraenderung";

export interface RebalancingAnlage {
  daten: AnlageDaten;
  klasse: Pick<Klasse, "id" | "zaehlt_als" | "topf_id">;
}

export interface TopfZeile {
  topf: Topf;
  istCent: number;
  /** Anteil an der Summe aller Töpfe; `null`, wenn die Summe ≤ 0 ist */
  istProzent: Dezimal | null;
  zielProzent: Dezimal;
  zielCent: number;
  /** Ziel − Ist: positiv = dazulegen, negativ = herausnehmen */
  differenzCent: number;
  toleranz: Dezimal;
  /** Weicht der Anteil um mehr als die Toleranz (Prozentpunkte) vom Ziel ab? */
  ausserhalb: boolean;
}

export interface Rebalancing {
  zeilen: TopfZeile[];
  /** Summe aller Töpfe, Cent */
  gesamtCent: number;
  /** Summe der Zielquoten in Prozent (sollte 100 sein) */
  zielSumme: Dezimal;
  /** Vermögen in Klassen ohne Topf, Cent (zählt nicht mit, wird nur genannt) */
  ohneTopfCent: number;
  /** Laufende Anlagen in einem Topf ohne berechenbaren Wert (fehlen in den Summen) */
  ohneWert: number;
}

/** Prozent als Dezimaltext → Zahl; Unlesbares zählt als 0. */
function prozent(text: string): Dezimal {
  try {
    return Big(text.replace(",", "."));
  } catch {
    return Big(0);
  }
}

/**
 * Verteilt `gesamtCent` nach den Anteilen `quoten` (Summe beliebig) auf ganze Cent, so dass die Teile
 * zusammen genau `gesamtCent · Summe/100` ergeben (Verfahren der größten Reste).
 */
export function nachQuotenVerteilen(gesamtCent: number, quoten: readonly Dezimal[]): number[] {
  const exakt = quoten.map((q) => Big(gesamtCent).times(q).div(100));
  const summe = exakt.reduce((s, x) => s.plus(x), Big(0)).round(0, Big.roundHalfUp);
  const teile = exakt.map((x) => x.round(0, Big.roundDown));
  let rest = Number(summe.minus(teile.reduce((s, x) => s.plus(x), Big(0))).toFixed(0));
  const schritt = rest >= 0 ? 1 : -1;
  // Die Teile mit dem größten Abstand zum exakten Wert bekommen zuerst einen Cent
  const reihenfolge = exakt
    .map((x, i) => ({ i, rest: x.minus(teile[i]).abs() }))
    .sort((a, b) => b.rest.cmp(a.rest) || a.i - b.i);
  for (let k = 0; rest !== 0 && reihenfolge.length; k = (k + 1) % reihenfolge.length) {
    const i = reihenfolge[k].i;
    teile[i] = teile[i].plus(schritt);
    rest -= schritt;
  }
  return teile.map((t) => Number(t.toFixed(0)));
}

/** Ist und Ziel je Topf am Tag `heute`, in der Reihenfolge der Töpfe. */
export function rebalancingBerechnen(anlagen: readonly RebalancingAnlage[], toepfe: readonly Topf[], heute: string): Rebalancing {
  const ist = new Map<number, Dezimal>(toepfe.map((t) => [t.id, Big(0)]));
  let ohneTopf = Big(0);
  let ohneWert = 0;

  for (const { daten: a, klasse } of anlagen) {
    if (klasse.zaehlt_als === "schuld") continue;
    if (a.position.beendet_am !== null && a.position.beendet_am <= heute) continue;
    const w = wertZum(positionDaten(a), heute);
    const imTopf = klasse.topf_id !== null && ist.has(klasse.topf_id);
    if (!w.erfasst) {
      if (imTopf && w.grund === "angabe_fehlt") ohneWert++;
      continue;
    }
    if (imTopf) ist.set(klasse.topf_id!, ist.get(klasse.topf_id!)!.plus(w.euro));
    else ohneTopf = ohneTopf.plus(w.euro);
  }

  const sortiert = [...toepfe].sort((x, y) => x.reihenfolge - y.reihenfolge || x.id - y.id);
  const istCent = sortiert.map((t) => euroZuCent(ist.get(t.id)!) ?? 0);
  const gesamtCent = istCent.reduce((s, c) => s + c, 0);
  const ziele = sortiert.map((t) => prozent(t.ziel_prozent));
  const zielCent = nachQuotenVerteilen(gesamtCent, ziele);

  const zeilen = sortiert.map((topf, i): TopfZeile => {
    const istProzent = gesamtCent <= 0 ? null : Big(istCent[i]).div(gesamtCent).times(100);
    const toleranz = prozent(topf.toleranz_prozent);
    return {
      topf,
      istCent: istCent[i],
      istProzent,
      zielProzent: ziele[i],
      zielCent: zielCent[i],
      differenzCent: zielCent[i] - istCent[i],
      toleranz,
      ausserhalb: istProzent !== null && istProzent.minus(ziele[i]).abs().gt(toleranz),
    };
  });

  return {
    zeilen,
    gesamtCent,
    zielSumme: ziele.reduce((s, z) => s.plus(z), Big(0)),
    ohneTopfCent: euroZuCent(ohneTopf) ?? 0,
    ohneWert,
  };
}

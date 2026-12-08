// Summen, Anteile, Schulden und Nettovermögen. Gruppiert wird nach dem, was gerade angelegt ist
// (Typ, Klasse, Konto, Topf …): die Aufrufer geben nur an, wonach. Nichts ist fest einprogrammiert.
import { Big, type Dezimal } from "./dezimal";

/** Wert einer Position zum Stichtag; `null` = nicht erfasst. `schuld` aus `klasse.zaehlt_als`. */
export interface Posten {
  wert: Dezimal | null;
  schuld: boolean;
}

export interface Bilanz {
  /** Gesamtvermögen ohne Schulden */
  vermoegen: Dezimal;
  schulden: Dezimal;
  /** Vermögen − Schulden */
  netto: Dezimal;
  /** Anzahl Positionen ohne Wert; die Anzeige weist darauf hin */
  nichtErfasst: number;
}

export interface Gruppe extends Bilanz {
  /** Vermögen der Gruppe ÷ Gesamtvermögen × 100; `null`, wenn Gruppe oder Gesamt ≤ 0 */
  anteil: Dezimal | null;
}

export function bilanz(posten: readonly Posten[]): Bilanz {
  let vermoegen = Big(0);
  let schulden = Big(0);
  let nichtErfasst = 0;
  for (const p of posten) {
    if (p.wert === null) nichtErfasst++;
    else if (p.schuld) schulden = schulden.plus(p.wert);
    else vermoegen = vermoegen.plus(p.wert);
  }
  return { vermoegen, schulden, netto: vermoegen.minus(schulden), nichtErfasst };
}

/** Summen je Gruppe in der Reihenfolge, in der die Gruppen zuerst vorkommen. */
export function nachGruppe<T extends Posten, K>(posten: readonly T[], gruppe: (p: T) => K): Map<K, Gruppe> {
  const gesamt = bilanz(posten).vermoegen;
  const listen = new Map<K, T[]>();
  for (const p of posten) {
    const k = gruppe(p);
    const liste = listen.get(k);
    if (liste) liste.push(p);
    else listen.set(k, [p]);
  }
  const ergebnis = new Map<K, Gruppe>();
  for (const [k, liste] of listen) {
    const b = bilanz(liste);
    // Bei Gesamt oder Gruppe ≤ 0 (z. B. überzogenes Konto ohne Schuld-Klasse) ergibt ein Anteil keinen Sinn
    const anteil = gesamt.lte(0) || b.vermoegen.lte(0) ? null : b.vermoegen.div(gesamt).times(100);
    ergebnis.set(k, { ...b, anteil });
  }
  return ergebnis;
}

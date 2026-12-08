// Einziger Einstiegspunkt für big.js im Rechenkern.
// Alle Rechnungen mit Stückzahl, Kurs und Beträgen laufen über dieses Big, nie über
// JavaScript-Kommazahlen. Gerundet wird erst bei der Anzeige oder beim Speichern in Cent.
import BigBasis from "big.js";

export const Big = BigBasis();

/** Nachkommastellen bei Divisionen (z. B. Kaufkurs = Einstand ÷ Stück). */
Big.DP = 20;
/** Kaufmännisch runden: ab 5 aufrunden, auch bei negativen Zahlen vom Nullpunkt weg. */
Big.RM = Big.roundHalfUp;

export type Dezimal = InstanceType<typeof Big>;

/** Anzahl der Nachkommastellen ohne Nullen am Ende („1.50“ → 1). */
export function nachkommastellen(d: Dezimal): number {
  return Math.max(0, d.c.length - d.e - 1);
}

/** Cent (Ganzzahl aus der Datenbank) → Euro zum Weiterrechnen. */
export function centZuEuro(cent: number): Dezimal {
  if (!Number.isSafeInteger(cent)) throw new Error(`Betrag ${cent} ist keine ganze Cent-Zahl`);
  return Big(cent).div(100);
}

/** Euro → ganze Cent, kaufmännisch gerundet; `null`, wenn der Betrag zu groß zum Speichern ist. */
export function euroZuCent(euro: Dezimal): number | null {
  const cent = euro.times(100).round(0);
  if (cent.abs().gt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(cent.toFixed(0));
}

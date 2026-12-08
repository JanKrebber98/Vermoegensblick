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

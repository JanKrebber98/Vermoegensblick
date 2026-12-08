// Warnung bei auffälligen Sprüngen (KAN-24): „Kurs 10-mal höher als zuletzt. Tippfehler?“
// Fängt vergessene oder zu viele Stellen ab (z. B. 1.050 statt 10,50). Nur ein Hinweis, kein Verbot.
import { Big, type Dezimal } from "./dezimal";
import { zeigeZahl } from "./anzeige";

/** Ab diesem Verhältnis zum letzten Wert wird nachgefragt. */
export const SPRUNG_FAKTOR = 10;

/**
 * Hinweistext, wenn `neu` mindestens `faktor`-mal größer oder kleiner ist als `alt`, sonst null.
 * Ohne vorherigen Wert, bei 0 oder bei Vorzeichenwechsel gibt es keinen Vergleich.
 */
export function auffaelligerSprung(
  was: string,
  alt: Dezimal | string | null,
  neu: Dezimal | string,
  faktor = SPRUNG_FAKTOR,
): string | null {
  if (alt === null) return null;
  let a: Dezimal;
  let n: Dezimal;
  try {
    a = Big(alt);
    n = Big(neu);
  } catch {
    // Ungültige Eingabe meldet die Eingabeprüfung selbst; hier kein Vergleich (KAN-292).
    return null;
  }
  if (a.eq(0) || n.eq(0) || a.lt(0) !== n.lt(0)) return null;
  const verhaeltnis = n.div(a).abs();
  if (verhaeltnis.gte(faktor)) return `${was} ${zeigeZahl(verhaeltnis, { max: 0 })}-mal höher als zuletzt. Tippfehler?`;
  const umgekehrt = a.div(n).abs();
  if (umgekehrt.gte(faktor)) return `${was} ${zeigeZahl(umgekehrt, { max: 0 })}-mal niedriger als zuletzt. Tippfehler?`;
  return null;
}

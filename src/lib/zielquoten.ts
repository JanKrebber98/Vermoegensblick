// Zielquoten und Töpfe einstellen (KAN-66): Eingaben prüfen und die Summe verständlich erklären.
// Reine Rechnung ohne Datenbank; gespeichert wird in `daten/toepfe.ts`.
import { Big, type Dezimal } from "./rechnen/dezimal";
import { zeigeZahl } from "./rechnen/anzeige";

/** Höchste Toleranz in Prozentpunkten: mehr ergibt beim Rebalancing keinen Sinn. */
export const MAX_TOLERANZ = 50;

export type Pruefung = { ok: true; wert: string } | { ok: false; fehler: string };

/**
 * Prozentwert aus einem Eingabefeld („60“, „2,5“, „ 40 % “) → Dezimaltext für die Datenbank („60“, „2.5“).
 * Erlaubt sind 0 bis `max` mit höchstens zwei Nachkommastellen.
 */
export function prozentPruefen(eingabe: string | number, max: number, was: string): Pruefung {
  const text = String(eingabe).replace(/%/g, "").replace(/\s/g, "").replace(",", ".");
  if (text === "") return { ok: false, fehler: `Bitte gib ${was} ein, z. B. ${max === 100 ? "60" : "3"}.` };
  if (!/^\d+(\.\d+)?$/.test(text)) return { ok: false, fehler: `${was[0].toUpperCase()}${was.slice(1)} muss eine Zahl sein, z. B. ${max === 100 ? "60" : "3"}.` };
  const d = Big(text);
  if (d.gt(max)) return { ok: false, fehler: `${was[0].toUpperCase()}${was.slice(1)} darf höchstens ${max} % sein.` };
  if (!d.round(2).eq(d)) return { ok: false, fehler: `Bitte gib ${was} mit höchstens zwei Stellen nach dem Komma ein.` };
  return { ok: true, wert: d.toString() };
}

/** „60 %“, „2,5 %“ */
export const zeigeQuote = (d: Dezimal | string) => `${zeigeZahl(Big(d), { max: 2 })} %`;

export type SummenPruefung = { ok: true; text: string } | { ok: false; text: string };

/** Ergeben die Zielquoten zusammen 100 %? Sonst: wie viel fehlt oder ist zu viel. */
export function summePruefen(quoten: readonly (Dezimal | string)[]): SummenPruefung {
  const summe = quoten.reduce<Dezimal>((s, q) => s.plus(Big(q)), Big(0));
  if (summe.eq(100)) return { ok: true, text: "Zusammen 100 %. Das passt." };
  if (summe.lt(100)) return { ok: false, text: `Zusammen ${zeigeQuote(summe)}. Es fehlen noch ${zeigeQuote(Big(100).minus(summe))}.` };
  return { ok: false, text: `Zusammen ${zeigeQuote(summe)}. Das sind ${zeigeQuote(summe.minus(100))} zu viel.` };
}

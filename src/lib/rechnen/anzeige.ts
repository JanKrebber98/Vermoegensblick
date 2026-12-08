// Zahlen, Beträge und Datum für die Anzeige: deutsche Schreibweise, gerundet erst hier.
import { Big, type Dezimal } from "./dezimal";

/** Geschütztes Leerzeichen vor „€“ und „%“, damit das Zeichen nie allein umbricht. */
const NB = " ";
/** Echtes Minuszeichen, gleich breit wie „+“. */
const MINUS = "−";

function tausenderpunkte(ziffern: string): string {
  return ziffern.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function vorzeichenText(negativ: boolean, null_: boolean, mitPlus: boolean): string {
  if (null_) return "";
  if (negativ) return MINUS;
  return mitPlus ? "+" : "";
}

export interface ZahlOptionen {
  /** Mindestens so viele Nachkommastellen (mit Nullen aufgefüllt). */
  min?: number;
  /** Höchstens so viele Nachkommastellen (kaufmännisch gerundet). */
  max: number;
  /** „+“ vor positiven Werten, z. B. bei Gewinnen. */
  vorzeichen?: boolean;
}

/** Dezimalzahl (Big oder Dezimaltext) deutsch: „1.234,5678“. */
export function zeigeZahl(wert: Dezimal | string, { min = 0, max, vorzeichen = false }: ZahlOptionen): string {
  const gerundet = Big(wert).round(max);
  let text = gerundet.abs().toFixed(max);
  if (max > min) {
    // Nullen am Ende bis auf `min` Stellen entfernen
    const [ganz, bruch] = text.split(".");
    const gekuerzt = bruch.replace(/0+$/, "").padEnd(min, "0");
    text = gekuerzt ? `${ganz}.${gekuerzt}` : ganz;
  }
  const [ganz, bruch] = text.split(".");
  const zahl = tausenderpunkte(ganz) + (bruch ? `,${bruch}` : "");
  return vorzeichenText(gerundet.lt(0), gerundet.eq(0), vorzeichen) + zahl;
}

/** Betrag in Cent → „1.234,56 €“; mit `vorzeichen` „+5,00 €“ bzw. „−5,00 €“. */
export function zeigeBetrag(cent: number, { vorzeichen = false }: { vorzeichen?: boolean } = {}): string {
  if (!Number.isSafeInteger(cent)) throw new Error(`Betrag ${cent} ist keine ganze Cent-Zahl`);
  const betrag = Math.abs(cent);
  const euro = tausenderpunkte(String(Math.floor(betrag / 100)));
  const rest = String(betrag % 100).padStart(2, "0");
  return `${vorzeichenText(cent < 0, cent === 0, vorzeichen)}${euro},${rest}${NB}€`;
}

/** Prozentwert (5 = 5 %) → „5,0 %“; mit `vorzeichen` „+5,0 %“. */
export function zeigeProzent(
  wert: Dezimal | string,
  { stellen = 1, vorzeichen = false }: { stellen?: number; vorzeichen?: boolean } = {},
): string {
  return `${zeigeZahl(wert, { min: stellen, max: stellen, vorzeichen })}${NB}%`;
}

/** ISO-Datum „2027-03-15“ → „15.03.2027“. */
export function zeigeDatum(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error(`Kein ISO-Datum: ${iso}`);
  return `${m[3]}.${m[2]}.${m[1]}`;
}

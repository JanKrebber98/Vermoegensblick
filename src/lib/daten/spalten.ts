// Was in einer Spalte steht, und wie ein Wert zwischen Datenbankzeile und Objekt umgewandelt wird.
// Beim Lesen wird geprüft, dass die Datenbank liefert, was erwartet ist; beim Schreiben, dass nur
// gültige Werte hineinkommen: Beträge als ganze Cent, Stückzahl und Kurs als Dezimaltext, Datum
// als ISO-Text. Verstöße sind Programmierfehler (die Oberfläche prüft Eingaben vorher mit
// `rechnen/eingabe.ts`) und werfen deshalb einen Fehler mit Tabellen- und Spaltennamen.
import type { Param } from "../db";

export type Spalte =
  | { art: "id" }
  | { art: "ganzzahl"; leer?: boolean }
  | { art: "cent"; leer?: boolean; nichtNegativ?: boolean }
  | { art: "text"; leer?: boolean }
  | { art: "dezimal"; stellen: number; leer?: boolean; nichtNegativ?: boolean }
  | { art: "datum"; leer?: boolean }
  | { art: "ja_nein" }
  | { art: "auswahl"; werte: readonly string[] }
  | { art: "liste"; leer?: boolean };

export const spalte = {
  id: (): Spalte => ({ art: "id" }),
  ganzzahl: (leer = false): Spalte => ({ art: "ganzzahl", leer }),
  cent: (o: { leer?: boolean; nichtNegativ?: boolean } = {}): Spalte => ({ art: "cent", ...o }),
  text: (leer = false): Spalte => ({ art: "text", leer }),
  dezimal: (stellen: number, o: { leer?: boolean; nichtNegativ?: boolean } = {}): Spalte => ({ art: "dezimal", stellen, ...o }),
  datum: (leer = false): Spalte => ({ art: "datum", leer }),
  jaNein: (): Spalte => ({ art: "ja_nein" }),
  auswahl: (...werte: string[]): Spalte => ({ art: "auswahl", werte }),
  /** Liste von Texten, in der Datenbank als JSON-Text */
  liste: (leer = false): Spalte => ({ art: "liste", leer }),
};

const DEZIMAL = /^-?\d+(\.\d+)?$/;
const ISO_DATUM = /^(\d{4})-(\d{2})-(\d{2})$/;

function istIsoDatum(s: string): boolean {
  const m = ISO_DATUM.exec(s);
  if (!m) return false;
  const [j, mo, t] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && t >= 1 && t <= new Date(Date.UTC(j, mo, 0)).getUTCDate();
}

function fehler(ort: string, erwartet: string, wert: unknown): Error {
  return new Error(`${ort}: ${erwartet} erwartet, bekam ${JSON.stringify(wert)}`);
}

const darfLeer = (s: Spalte) => "leer" in s && s.leer === true;

/** Prüft einen Wert für eine Spalte; gemeinsam für Lesen und Schreiben. */
function pruefe(s: Spalte, wert: unknown, ort: string): void {
  switch (s.art) {
    case "id":
    case "ganzzahl":
      if (!Number.isSafeInteger(wert)) throw fehler(ort, "Ganzzahl", wert);
      return;
    case "cent":
      if (!Number.isSafeInteger(wert)) throw fehler(ort, "Betrag in ganzen Cent", wert);
      if (s.nichtNegativ && (wert as number) < 0) throw fehler(ort, "Betrag ≥ 0", wert);
      return;
    case "text":
      if (typeof wert !== "string") throw fehler(ort, "Text", wert);
      return;
    case "dezimal": {
      if (typeof wert !== "string" || !DEZIMAL.test(wert)) throw fehler(ort, "Dezimaltext wie 3.452118", wert);
      const nachkomma = wert.includes(".") ? wert.split(".")[1].length : 0;
      if (nachkomma > s.stellen) throw fehler(ort, `höchstens ${s.stellen} Nachkommastellen`, wert);
      if (s.nichtNegativ && wert.startsWith("-")) throw fehler(ort, "Wert ≥ 0", wert);
      return;
    }
    case "datum":
      if (typeof wert !== "string" || !istIsoDatum(wert)) throw fehler(ort, "ISO-Datum wie 2027-03-15", wert);
      return;
    case "ja_nein":
      return;
    case "auswahl":
      if (typeof wert !== "string" || !s.werte.includes(wert)) throw fehler(ort, `einer von ${s.werte.join(", ")}`, wert);
      return;
    case "liste":
      if (!Array.isArray(wert) || !wert.every((w) => typeof w === "string")) throw fehler(ort, "Liste von Texten", wert);
      return;
    default: {
      // Unbekannte Spaltenart: nie still durchlassen (KAN-290)
      const unbekannt: never = s;
      throw new Error(`${ort}: unbekannte Spaltenart ${JSON.stringify(unbekannt)}`);
    }
  }
}

/** Wert aus einer Datenbankzeile → Wert im Objekt. */
export function lies(s: Spalte, roh: unknown, ort: string): unknown {
  if (roh === null || roh === undefined) {
    if (darfLeer(s)) return null;
    throw fehler(ort, "ein Wert", roh);
  }
  if (s.art === "ja_nein") {
    if (roh !== 0 && roh !== 1) throw fehler(ort, "0 oder 1", roh);
    return roh === 1;
  }
  if (s.art === "liste") {
    let liste: unknown;
    try {
      liste = JSON.parse(String(roh));
    } catch {
      throw fehler(ort, "JSON-Liste", roh);
    }
    pruefe(s, liste, ort);
    return liste;
  }
  pruefe(s, roh, ort);
  return roh;
}

/** Wert im Objekt → SQL-Parameter. */
export function schreib(s: Spalte, wert: unknown, ort: string): Param {
  if (wert === null || wert === undefined) {
    if (darfLeer(s)) return null;
    throw fehler(ort, "ein Wert", wert);
  }
  if (s.art === "ja_nein") {
    if (typeof wert !== "boolean") throw fehler(ort, "true oder false", wert);
    return wert ? 1 : 0;
  }
  pruefe(s, wert, ort);
  if (s.art === "liste") return JSON.stringify(wert);
  return wert as Param;
}

// Zeitraum der Auswertungen (KAN-57): Jahr oder Monat, mit Pfeilen blätterbar. Standard ist der
// laufende Zeitraum; die Wahl Jahr/Monat steht in der Einstellung `auswertung_zeitraum`
// (`daten/zeitraum.ts`), der gewählte Zeitraum selbst wird nicht gespeichert.

export type Raster = "jahr" | "monat";

/** Ein Jahr oder ein Monat; `monat` 1–12, bei `jahr` ohne Bedeutung. */
export interface Periode {
  raster: Raster;
  jahr: number;
  monat: number;
}

export interface Grenzen {
  /** Tag vor dem Zeitraum: Wert an diesem Tag ist der Anfangswert (ISO) */
  vortag: string;
  /** Letzter Tag des Zeitraums, im laufenden Zeitraum heute (ISO) */
  stichtag: string;
  laufend: boolean;
}

export const MONATE_KURZ = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."];
const MONATE_LANG = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

const zwei = (n: number) => String(n).padStart(2, "0");
const letzterTag = (jahr: number, monat: number) => new Date(Date.UTC(jahr, monat, 0)).getUTCDate();

export function aktuellePeriode(raster: Raster, heute: string): Periode {
  return { raster, jahr: Number(heute.slice(0, 4)), monat: raster === "jahr" ? 1 : Number(heute.slice(5, 7)) };
}

/** Um `schritte` Jahre bzw. Monate verschieben (negativ = zurück). */
export function verschieben(p: Periode, schritte: number): Periode {
  if (p.raster === "jahr") return { ...p, jahr: p.jahr + schritte };
  const index = p.jahr * 12 + (p.monat - 1) + schritte;
  return { ...p, jahr: Math.floor(index / 12), monat: (index % 12) + 1 };
}

/** Vergleich in der Zeit: < 0 früher, 0 gleich, > 0 später. */
export function vergleichen(x: Periode, y: Periode): number {
  return x.raster === "jahr" ? x.jahr - y.jahr : x.jahr * 12 + x.monat - (y.jahr * 12 + y.monat);
}

export function grenzen(p: Periode, heute: string): Grenzen {
  const laufend = vergleichen(p, aktuellePeriode(p.raster, heute)) === 0;
  if (p.raster === "jahr") return { vortag: `${p.jahr - 1}-12-31`, stichtag: laufend ? heute : `${p.jahr}-12-31`, laufend };
  const vor = verschieben(p, -1);
  return {
    vortag: `${vor.jahr}-${zwei(vor.monat)}-${zwei(letzterTag(vor.jahr, vor.monat))}`,
    stichtag: laufend ? heute : `${p.jahr}-${zwei(p.monat)}-${zwei(letzterTag(p.jahr, p.monat))}`,
    laufend,
  };
}

/** Kurz für Spaltenköpfe: „2026“ bzw. „Dez. 2026“. */
export const kurzName = (p: Periode) => (p.raster === "jahr" ? String(p.jahr) : `${MONATE_KURZ[p.monat - 1]} ${p.jahr}`);
/** Lang für die Zeitraumleiste: „2026“ bzw. „Dezember 2026“. */
export const langName = (p: Periode) => (p.raster === "jahr" ? String(p.jahr) : `${MONATE_LANG[p.monat - 1]} ${p.jahr}`);

/** Die Periode, in die ein Tag fällt (z. B. der erste Wertstand als Grenze zum Zurückblättern). */
export function periodeVon(raster: Raster, datum: string): Periode {
  return aktuellePeriode(raster, datum);
}

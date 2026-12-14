// Jahres- und Monatsvergleich (KAN-58): „Wie lief 2026 im Vergleich zu 2025?“
// Reine Rechnung ohne Datenbank. Verglichen wird die Veränderung im Zeitraum (Ein- und Auszahlungen
// herausgerechnet, wie in „Meine Anlagen“, KAN-57) des gewählten Zeitraums mit der des Zeitraums davor,
// für das Gesamtvermögen, je Klasse und je Konto. Schulden zählen nicht mit (wie bei „Gesamt“).
// Beide Seiten kommen aus `blattBerechnen`, damit die Zahlen genau zu den Summen auf dem Blatt passen.
import type { MeineAnlagenBlatt, Veraenderung } from "./meineAnlagen";

export interface VergleichZeile {
  art: "gesamt" | "klasse" | "konto";
  /** Klassen- bzw. Konto-id; bei „gesamt“ `null` */
  id: number | null;
  /** Klasse oder Konto aus dem jüngeren Blatt, sonst aus dem älteren */
  name: string;
  /** Veränderung im gewählten Zeitraum; `null` = nicht erfasst */
  jetzt: Veraenderung | null;
  /** Veränderung im Zeitraum davor; `null` = nicht erfasst */
  davor: Veraenderung | null;
}

/**
 * Zeilen des Vergleichs: zuerst Gesamt, dann die Klassen, dann die Konten, je in der Reihenfolge des
 * gewählten Zeitraums; was es nur im Zeitraum davor gab, steht dahinter. `kontoName` macht aus einem
 * Konto die Anzeige (Bank und Name).
 */
export function vergleichBerechnen(
  jetzt: MeineAnlagenBlatt,
  davor: MeineAnlagenBlatt,
  kontoName: (konto: MeineAnlagenBlatt["konten"][number]["konto"]) => string,
): VergleichZeile[] {
  const zeilen: VergleichZeile[] = [{ art: "gesamt", id: null, name: "Gesamt", jetzt: gesamt(jetzt), davor: gesamt(davor) }];

  const klassen = vereinen(
    jetzt.bloecke.map((b) => ({ id: b.klasse.id, name: b.klasse.name, v: b.summe.zeitraum })),
    davor.bloecke.map((b) => ({ id: b.klasse.id, name: b.klasse.name, v: b.summe.zeitraum })),
  );
  for (const k of klassen) zeilen.push({ art: "klasse", ...k });

  const konten = vereinen(
    jetzt.konten.filter((k) => k.summe.anzahl > 0).map((k) => ({ id: k.konto.id, name: kontoName(k.konto), v: k.summe.zeitraum })),
    davor.konten.filter((k) => k.summe.anzahl > 0).map((k) => ({ id: k.konto.id, name: kontoName(k.konto), v: k.summe.zeitraum })),
  );
  for (const k of konten) zeilen.push({ art: "konto", ...k });
  return zeilen;
}

/** Ohne eine Anlage mit Wert gibt es nichts zu vergleichen: „nicht erfasst“, nicht 0 €. */
function gesamt(b: MeineAnlagenBlatt): Veraenderung | null {
  return b.gesamt.anzahl > b.gesamt.ohneWert ? b.gesamt.zeitraum : null;
}

type Eintrag = { id: number; name: string; v: Veraenderung | null };

function vereinen(jetzt: Eintrag[], davor: Eintrag[]): { id: number; name: string; jetzt: Veraenderung | null; davor: Veraenderung | null }[] {
  const davorNach = new Map(davor.map((e) => [e.id, e]));
  const ergebnis = jetzt.map((e) => ({ id: e.id, name: e.name, jetzt: e.v, davor: davorNach.get(e.id)?.v ?? null }));
  const schon = new Set(jetzt.map((e) => e.id));
  for (const e of davor) if (!schon.has(e.id)) ergebnis.push({ id: e.id, name: e.name, jetzt: null, davor: e.v });
  return ergebnis;
}

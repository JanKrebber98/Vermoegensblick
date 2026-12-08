// Einstand (was hineingesteckt wurde), Stückzahl und realisierter Gewinn aus den Buchungen.
//
// Genauer Weg: `kauf` und `verkauf` mit Stückzahl; ein Verkauf senkt den Einstand anteilig nach
// Durchschnittskosten, der Rest des Erlöses ist realisierter Gewinn.
// Betrags-Arten und einfacher Weg: `einzahlung` und `auszahlung` ohne Stückzahl. Im einfachen Weg
// steht der Kaufwert so in den Buchungen: anfangs als Einzahlung, jede Änderung als Ein- oder
// Auszahlung der Differenz. Einstand ist dann immer Einzahlungen − Auszahlungen.
import { Big, centZuEuro, type Dezimal, euroZuCent } from "./dezimal";

export const BUCHUNGSARTEN = ["kauf", "verkauf", "einzahlung", "auszahlung"] as const;

/** Eine Zeile aus `buchung`. Betrag in Cent, immer positiv. */
export interface Buchung {
  /** ISO-Datum */
  datum: string;
  art: (typeof BUCHUNGSARTEN)[number];
  /** Dezimaltext, nur bei Kauf und Verkauf */
  stueckzahl: string | null;
  betrag: number;
}

export type Einstand =
  | { ok: true; einstand: Dezimal; stueck: Dezimal; realisiert: Dezimal }
  | { ok: false; fehler: "mehr_verkauft_als_vorhanden" | "stueckzahl_fehlt" | "betrag_negativ" };

/** Buchungen bis einschließlich Stichtag, nach Datum; am selben Tag in Listenreihenfolge (nach id). */
export function einstandAm(buchungen: readonly Buchung[], stichtag: string): Einstand {
  const geordnet = buchungen
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => b.datum <= stichtag)
    .sort((x, y) => (x.b.datum < y.b.datum ? -1 : x.b.datum > y.b.datum ? 1 : x.i - y.i))
    .map(({ b }) => b);

  let einstand = Big(0);
  let stueck = Big(0);
  let realisiert = Big(0);

  for (const b of geordnet) {
    // Die Richtung steckt in der Art; ein negativer Betrag würde sie umdrehen
    if (b.betrag < 0) return { ok: false, fehler: "betrag_negativ" };
    const betrag = centZuEuro(b.betrag);
    switch (b.art) {
      case "einzahlung":
        einstand = einstand.plus(betrag);
        break;
      case "auszahlung":
        einstand = einstand.minus(betrag);
        break;
      case "kauf":
        if (b.stueckzahl === null) return { ok: false, fehler: "stueckzahl_fehlt" };
        stueck = stueck.plus(b.stueckzahl);
        einstand = einstand.plus(betrag);
        break;
      case "verkauf": {
        if (b.stueckzahl === null) return { ok: false, fehler: "stueckzahl_fehlt" };
        const verkauft = Big(b.stueckzahl);
        if (verkauft.gt(stueck)) return { ok: false, fehler: "mehr_verkauft_als_vorhanden" };
        // Alles verkauft: ganzer Einstand, damit kein Rundungsrest stehen bleibt
        const anteil = verkauft.eq(stueck) ? einstand : einstand.times(verkauft).div(stueck);
        realisiert = realisiert.plus(betrag.minus(anteil));
        einstand = einstand.minus(anteil);
        stueck = stueck.minus(verkauft);
        break;
      }
    }
  }
  return { ok: true, einstand, stueck, realisiert };
}

/** Kaufkurs = Einstand ÷ Stückzahl (bei mehreren Käufen der Durchschnittskurs); ohne Stücke `null`. */
export function kaufkurs(einstand: Dezimal, stueck: Dezimal): Dezimal | null {
  return stueck.eq(0) ? null : einstand.div(stueck);
}

/**
 * Vorschlag für den neuen Kaufwert (Cent), wenn sich im einfachen Weg die Stückzahl ändert:
 * mehr Stück → alter Kaufwert + zusätzliche Stück × aktueller Kurs;
 * weniger Stück → alter Kaufwert anteilig gesenkt (Durchschnittskosten). Der Nutzer kann ihn ändern.
 */
export function vorgeschlagenerKaufwert(
  alterKaufwertCent: number,
  alteStueck: string,
  neueStueck: string,
  kurs: string,
): number {
  const alt = Big(alteStueck);
  const neu = Big(neueStueck);
  const kaufwert = centZuEuro(alterKaufwertCent);
  let vorschlag: Dezimal;
  if (neu.gt(alt)) vorschlag = kaufwert.plus(neu.minus(alt).times(kurs));
  else if (neu.lt(alt)) vorschlag = alt.eq(0) ? Big(0) : kaufwert.times(neu).div(alt);
  else vorschlag = kaufwert;
  return euroZuCent(vorschlag) ?? alterKaufwertCent;
}

/** Buchung für eine Änderung des Kaufwerts im einfachen Weg; `null`, wenn er gleich bleibt. */
export function kaufwertBuchung(alterKaufwertCent: number, neuerKaufwertCent: number, datum: string): Buchung | null {
  const differenz = neuerKaufwertCent - alterKaufwertCent;
  if (differenz === 0) return null;
  return {
    datum,
    art: differenz > 0 ? "einzahlung" : "auszahlung",
    stueckzahl: null,
    betrag: Math.abs(differenz),
  };
}

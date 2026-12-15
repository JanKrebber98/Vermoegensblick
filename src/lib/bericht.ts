// Vermögensbericht zum Ausdrucken (KAN-71): ein Monat oder ein Jahr auf A4. Reine Zusammenstellung
// aus den Rechnungen der Reiter, damit Bericht und Bildschirm nie auseinanderlaufen:
// Gesamtvermögen, Veränderung und Klassen wie die Übersicht, Tabelle wie „Meine Anlagen“,
// Rebalancing wie der Reiter, alles zum Stichtag des Zeitraums.
import { type AnlageDaten, positionDaten } from "./aktualisieren";
import type { Klasse, Topf } from "./daten/tabellen";
import { euroZuCent } from "./rechnen/dezimal";
import { veraenderungImZeitraum } from "./rechnen/veraenderung";
import type { BlattDaten } from "./daten/meineAnlagen";
import { blattBerechnen, type MeineAnlagenBlatt } from "./meineAnlagen";
import { type Rebalancing, type RebalancingAnlage, rebalancingBerechnen } from "./rebalancing";
import { type Uebersicht, type UebersichtAnlage, uebersichtBerechnen } from "./uebersicht";
import { grenzen, type Grenzen, langName, type Periode } from "./zeitraum";

export type BerichtKlasse = Pick<Klasse, "id" | "name" | "farbe" | "reihenfolge" | "zaehlt_als" | "topf_id">;

export interface BerichtDaten extends Omit<BlattDaten, "klassen"> {
  klassen: readonly BerichtKlasse[];
  toepfe: readonly Topf[];
}

export interface Bericht {
  /** z. B. „Vermögensbericht Dezember 2026“ */
  titel: string;
  periode: Periode;
  grenzen: Grenzen;
  /** Tag, an dem der Bericht erstellt wurde (ISO) */
  erstelltAm: string;
  uebersicht: Pick<Uebersicht, "leer" | "gesamtCent" | "imZeitraum" | "kacheln" | "ohneWert">;
  blatt: MeineAnlagenBlatt;
  /** `null`, wenn keine Töpfe angelegt sind */
  rebalancing: Rebalancing | null;
  /**
   * Im Zeitraum beendete Anlagen (z. B. ausgezahltes Festgeld): Sie stehen in keiner Tabelle mehr, ihre
   * Veränderung (etwa die Zinsen) steckt aber in der Veränderung des Zeitraums. `veraenderungCent` `null`
   * = nicht berechenbar.
   */
  beendet: { anlage: AnlageDaten; veraenderungCent: number | null }[];
}

/** Überschrift der Veränderungszeile: im laufenden Zeitraum „seit …beginn“, sonst der Zeitraum selbst. */
export function veraenderungTitel(b: Pick<Bericht, "periode" | "grenzen">): string {
  if (b.grenzen.laufend) return b.periode.raster === "jahr" ? "Veränderung seit Jahresbeginn" : "Veränderung seit Monatsbeginn";
  return `Veränderung im ${b.periode.raster === "jahr" ? "Jahr" : "Monat"} ${langName(b.periode)}`;
}

export function berichtBerechnen(daten: BerichtDaten, periode: Periode, heute: string): Bericht {
  const g = grenzen(periode, heute);
  const zeitraum = { vortag: g.vortag, stichtag: g.stichtag };
  // Klasse je Anlage wie in Übersicht und Rebalancing: über ihre Art; ohne sichtbare Klasse fehlt sie
  const klasseVonTyp = new Map(daten.typen.map((t) => [t.id, daten.klassen.find((k) => k.id === t.klasse_id)]));
  const mitKlasse: (UebersichtAnlage & RebalancingAnlage)[] = [];
  for (const a of daten.anlagen) {
    const klasse = klasseVonTyp.get(a.position.typ_id);
    if (klasse) mitKlasse.push({ daten: a, klasse });
  }
  const u = uebersichtBerechnen(mitKlasse, heute, null, zeitraum);
  return {
    titel: `Vermögensbericht ${langName(periode)}`,
    periode,
    grenzen: g,
    erstelltAm: heute,
    uebersicht: { leer: u.leer, gesamtCent: u.gesamtCent, imZeitraum: u.imZeitraum, kacheln: u.kacheln, ohneWert: u.ohneWert },
    blatt: blattBerechnen({ ...daten, heute, zeitraum }),
    rebalancing: daten.toepfe.length === 0 ? null : rebalancingBerechnen(mitKlasse, daten.toepfe, g.stichtag),
    beendet: mitKlasse
      .map(({ daten: a }) => a)
      .filter((a) => a.position.beendet_am !== null && a.position.beendet_am > g.vortag && a.position.beendet_am <= g.stichtag)
      .map((a) => {
        const v = veraenderungImZeitraum(positionDaten(a), g.vortag, g.stichtag);
        return { anlage: a, veraenderungCent: v === null ? null : euroZuCent(v) };
      }),
  };
}

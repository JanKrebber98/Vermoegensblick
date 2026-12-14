// Reiter „Übersicht“ (KAN-54): Gesamtvermögen, Veränderung, Kacheln je Klasse und Hinweise.
// Reine Rechnung ohne Datenbank; geladen wird in `daten/uebersicht.ts`.
import { type AnlageDaten, positionDaten } from "./aktualisieren";
import type { Klasse } from "./daten/tabellen";
import { Big, centZuEuro, type Dezimal, euroZuCent } from "./rechnen/dezimal";
import { nachGruppe } from "./rechnen/gruppen";
import { type PositionDaten, seitLetzterPflege, veraenderungImZeitraum, wertZum } from "./rechnen/veraenderung";
import { festgeldZinsen, tageZwischen } from "./rechnen/zinsen";

export type KlasseInfo = Pick<Klasse, "id" | "name" | "farbe" | "reihenfolge" | "zaehlt_als">;

export interface UebersichtAnlage {
  daten: AnlageDaten;
  klasse: KlasseInfo;
}

/** Veränderung ohne Ein- und Auszahlungen; `prozent` bezogen auf Anfangswert + Zuflüsse, `null` wenn nicht berechenbar. */
export interface Veraenderung {
  cent: number;
  prozent: Dezimal | null;
}

export interface Kachel {
  klasse: KlasseInfo;
  cent: number;
  /** Anteil am Vermögen in Prozent; bei Schulden und Beträgen ≤ 0 `null` */
  anteil: Dezimal | null;
}

/** Was ein Fälligkeits-Hinweis zeigt (KAN-59): Name, Bank, Datum, Betrag und was zurückkommt. */
export interface FestgeldHinweis {
  positionId: number;
  name: string;
  bank: string;
  faelligAm: string;
  /** Angelegter Betrag; `null` = nicht erfasst */
  betragCent: number | null;
  /** Betrag + Zinsen bis Fälligkeit; ohne Zinssatz oder Beginn `null` */
  endbetragCent: number | null;
}

export type Hinweis =
  | ({ art: "festgeld_faellig" } & FestgeldHinweis)
  | ({ art: "festgeld_bald"; tage: number } & FestgeldHinweis)
  | { art: "aktualisierung"; seit: string; tage: number }
  | { art: "einlagensicherung"; bank: string; cent: number };

export interface Uebersicht {
  /** Keine Anlage angelegt: Übersicht zeigt nur den Einstieg */
  leer: boolean;
  /** Vermögen minus Schulden, Cent */
  gesamtCent: number;
  seitPflege: Veraenderung | null;
  seitJahresbeginn: Veraenderung | null;
  /** Je Klasse mit laufenden Anlagen, in der Reihenfolge der Klassen */
  kacheln: Kachel[];
  /** Anlagen ohne berechenbaren Wert (fehlen in den Summen) */
  ohneWert: number;
  hinweise: Hinweis[];
}

/** Hinweis „Festgeld bald fällig“ ab so vielen Tagen vorher (Plan, Hinweise auf der Übersicht). */
export const FAELLIG_VORLAUF_TAGE = 30;
/** Hinweis „lange nicht aktualisiert“ nach so vielen Tagen. */
export const AKTUALISIERUNG_NACH_TAGEN = 45;
/** Grenze der Einlagensicherung je Bank in Cent (100.000 €). */
export const EINLAGENSICHERUNG_CENT = 10_000_000;

/** Eingabearten, die als Fest- oder Tagesgeld unter die Einlagensicherung fallen. */
const EINLAGEN = new Set(["betrag_zins_laufzeit", "betrag_zins"]);

/** Wert zum Stichtag oder 0, wenn es noch keinen Wertstand gab. `null` = Angabe fehlt. */
function wertOderNull(pd: PositionDaten, stichtag: string): Dezimal | null {
  const w = wertZum(pd, stichtag);
  if (w.erfasst) return w.euro;
  return w.grund === "kein_wertstand" ? Big(0) : null;
}

/** Käufe und Einzahlungen mit Datum in (anfang, ende], Euro. */
function zufluesse(pd: PositionDaten, anfang: string, ende: string): Dezimal {
  return pd.buchungen
    .filter((b) => b.datum > anfang && b.datum <= ende && (b.art === "kauf" || b.art === "einzahlung"))
    .reduce((s, b) => s.plus(centZuEuro(b.betrag)), Big(0));
}

/** Datum des vorletzten Wertstands bis zum Stichtag (Anfang von „seit der letzten Aktualisierung“). */
function vorletzterStand(pd: PositionDaten, stichtag: string): string | null {
  const daten = pd.staende.map((s) => s.datum).filter((d) => d <= stichtag).sort();
  return daten.length < 2 ? null : daten[daten.length - 2];
}

/** Summen der Veränderung und ihrer Basis über alle Anlagen; `null`, wenn keine Anlage etwas beiträgt. */
class Summe {
  private veraenderung = Big(0);
  private basis = Big(0);
  private beitraege = 0;

  add(v: Dezimal, basis: Dezimal, vorzeichen: number) {
    this.veraenderung = this.veraenderung.plus(v.times(vorzeichen));
    this.basis = this.basis.plus(basis.times(vorzeichen));
    this.beitraege++;
  }

  ergebnis(): Veraenderung | null {
    if (this.beitraege === 0) return null;
    return {
      cent: euroZuCent(this.veraenderung) ?? 0,
      prozent: this.basis.lte(0) ? null : this.veraenderung.div(this.basis).times(100),
    };
  }
}

/** Alles für den Reiter „Übersicht“. `letzteAktualisierung`: Datum des letzten Werte-Assistenten oder `null`. */
export function uebersichtBerechnen(anlagen: readonly UebersichtAnlage[], heute: string, letzteAktualisierung: string | null): Uebersicht {
  const jahresbeginn = `${Number(heute.slice(0, 4)) - 1}-12-31`;
  const seitPflege = new Summe();
  const seitJahr = new Summe();
  let gesamt = Big(0);
  let ohneWert = 0;
  const posten: { wert: Dezimal | null; schuld: boolean; klasse: KlasseInfo; laeuft: boolean }[] = [];
  const einlagen = new Map<string, { bank: string; euro: Dezimal }>();

  for (const { daten: a, klasse } of anlagen) {
    const pd = positionDaten(a);
    const schuld = klasse.zaehlt_als === "schuld";
    const vz = schuld ? -1 : 1;
    const laeuft = a.position.beendet_am === null;
    const w = wertZum(pd, heute);
    if (!w.erfasst) {
      if (w.grund === "angabe_fehlt") ohneWert++;
      posten.push({ wert: null, schuld, klasse, laeuft });
      continue;
    }
    gesamt = gesamt.plus(w.euro.times(vz));
    posten.push({ wert: w.euro, schuld, klasse, laeuft });

    const vorher = vorletzterStand(pd, heute);
    const vp = seitLetzterPflege(pd, heute);
    if (vorher !== null && vp !== null) {
      const anfang = wertOderNull(pd, vorher);
      if (anfang !== null) seitPflege.add(vp, anfang.plus(zufluesse(pd, vorher, heute)), vz);
    }
    const vj = veraenderungImZeitraum(pd, jahresbeginn, heute);
    const anfangJahr = wertOderNull(pd, jahresbeginn);
    if (vj !== null && anfangJahr !== null) seitJahr.add(vj, anfangJahr.plus(zufluesse(pd, jahresbeginn, heute)), vz);

    if (laeuft && !schuld && EINLAGEN.has(a.typ.eingabeart)) {
      const schluessel = a.konto.bank.trim().toLocaleLowerCase("de-DE");
      const bisher = einlagen.get(schluessel);
      einlagen.set(schluessel, { bank: bisher?.bank ?? a.konto.bank.trim(), euro: (bisher?.euro ?? Big(0)).plus(w.euro) });
    }
  }

  // Kacheln: nur Klassen mit laufenden Anlagen; Anteil nach Vermögen ohne Schulden
  const gruppen = nachGruppe(posten, (p) => p.klasse.id);
  const kacheln: Kachel[] = [];
  const klassen = new Map(posten.filter((p) => p.laeuft).map((p) => [p.klasse.id, p.klasse]));
  for (const klasse of [...klassen.values()].sort((x, y) => x.reihenfolge - y.reihenfolge || x.id - y.id)) {
    const g = gruppen.get(klasse.id)!;
    const schuld = klasse.zaehlt_als === "schuld";
    kacheln.push({ klasse, cent: euroZuCent(schuld ? g.schulden : g.vermoegen) ?? 0, anteil: schuld ? null : g.anteil });
  }

  return {
    leer: anlagen.length === 0,
    gesamtCent: euroZuCent(gesamt) ?? 0,
    seitPflege: seitPflege.ergebnis(),
    seitJahresbeginn: seitJahr.ergebnis(),
    kacheln,
    ohneWert,
    hinweise: hinweiseBerechnen(anlagen, heute, letzteAktualisierung, einlagen),
  };
}

function hinweiseBerechnen(
  anlagen: readonly UebersichtAnlage[],
  heute: string,
  letzteAktualisierung: string | null,
  einlagen: Map<string, { bank: string; euro: Dezimal }>,
): Hinweis[] {
  const laufend = anlagen.map((x) => x.daten).filter((a) => a.position.beendet_am === null);
  const faellig: Hinweis[] = [];
  const bald: Hinweis[] = [];
  for (const a of laufend) {
    const f = a.position.faellig_am;
    if (a.typ.eingabeart !== "betrag_zins_laufzeit" || f === null) continue;
    const tage = tageZwischen(heute, f);
    if (tage > FAELLIG_VORLAUF_TAGE) continue;
    const w = wertZum(positionDaten(a), heute);
    const betrag = w.erfasst ? w.euro : null;
    const z = betrag === null ? null : festgeldZinsen({ betrag, zinssatz: a.position.zinssatz, beginn: a.position.beginn, faelligAm: f }, heute);
    const info: FestgeldHinweis = {
      positionId: a.position.id,
      name: a.position.name,
      bank: a.konto.bank,
      faelligAm: f,
      betragCent: betrag === null ? null : euroZuCent(betrag),
      endbetragCent: betrag === null || z === null ? null : euroZuCent(betrag.plus(z.bisFaelligkeit)),
    };
    if (tage <= 0) faellig.push({ art: "festgeld_faellig", ...info });
    else bald.push({ art: "festgeld_bald", tage, ...info });
  }
  const nachDatum = (x: Hinweis, y: Hinweis) => ("faelligAm" in x && "faelligAm" in y ? x.faelligAm.localeCompare(y.faelligAm) : 0);
  const hinweise = [...faellig.sort(nachDatum), ...bald.sort(nachDatum)];

  // Ohne gespeichertes Datum (noch nie aktualisiert): der neueste Wertstand einer laufenden Anlage
  const neuesterStand = laufend.flatMap((a) => a.staende.map((s) => s.datum)).filter((d) => d <= heute).sort().pop() ?? null;
  const seit = letzteAktualisierung ?? neuesterStand;
  if (laufend.length > 0 && seit !== null) {
    const tage = tageZwischen(seit, heute);
    if (tage > AKTUALISIERUNG_NACH_TAGEN) hinweise.push({ art: "aktualisierung", seit, tage });
  }

  for (const { bank, euro } of einlagen.values()) {
    const cent = euroZuCent(euro) ?? 0;
    if (cent > EINLAGENSICHERUNG_CENT) hinweise.push({ art: "einlagensicherung", bank, cent });
  }
  return hinweise;
}

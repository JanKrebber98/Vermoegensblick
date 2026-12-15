// Reiter „Meine Anlagen“ (KAN-55): alles auf einem Blatt wie auf der Skizze. Reine Rechnung ohne
// Datenbank; geladen wird in `daten/meineAnlagen.ts`, angezeigt in `screens/MeineAnlagen.tsx`.
//
// Aufbau (Plan, „Meine Anlagen: Spalten wie auf der Skizze“):
// - Ein Block je Klasse (Reihenfolge der Klassen), darin eine Tabelle je Spaltenfamilie (KAN-61/62),
//   darin Typ-Gruppen mit Anzahl und Summenzeile, darunter die Summe des Blocks.
// - Gruppiert wird immer nach dem, was gerade angelegt ist; welche Spalten ein Typ bekommt, folgt aus
//   seiner Eingabeart. Eigene Felder mit „in Tabelle zeigen“ kommen als Spalten dazu (KAN-64).
// - Klassen, die als Schuld zählen, stehen getrennt und mindern nur das Nettovermögen.
// - Nach Bank (KAN-63): je Konto Summe und Anzahl je Typ, aufgeklappt dieselben Tabellen.
// Beträge kommen als Cent heraus, gerundet wird erst hier; `null` heißt „nicht erfasst“.
import { type AnlageDaten, bisherigeStueck, positionDaten } from "./aktualisieren";
import type { FeldDefinition, FeldWert, Klasse, Typ } from "./daten/tabellen";
import { Big, centZuEuro, type Dezimal, euroZuCent } from "./rechnen/dezimal";
import { einstandAm, kaufkurs } from "./rechnen/einstand";
import { seitKauf, seitLetzterPflege, veraenderungMitBasis, wertZum } from "./rechnen/veraenderung";
import { type Eingabeart, massgeblicherStand } from "./rechnen/wert";
import { festgeldZinsen, tageZwischen, zinsenProJahr } from "./rechnen/zinsen";

/** Welche Spalten eine Tabelle hat; folgt aus der Eingabeart des Typs. */
export type Familie = "wertpapier" | "festgeld" | "tagesgeld" | "betrag";

export const FAMILIE_VON: Record<Eingabeart, Familie> = {
  stueck_kurs: "wertpapier",
  nennwert_kurs_prozent: "wertpapier",
  betrag_zins_laufzeit: "festgeld",
  betrag_zins: "tagesgeld",
  nur_betrag: "betrag",
};
const FAMILIEN: readonly Familie[] = ["wertpapier", "festgeld", "tagesgeld", "betrag"];

/** Ab so vielen Tagen vor der Fälligkeit wird sie farbig (Plan: „näher als 30 Tage“, KAN-186). */
export const FAELLIG_FARBIG_TAGE = 30;

export type KlasseInfo = Pick<Klasse, "id" | "name" | "farbe" | "reihenfolge" | "zaehlt_als">;
export type TypInfo = Pick<Typ, "id" | "name" | "eingabeart" | "reihenfolge" | "klasse_id">;
export type FeldInfo = Pick<FeldDefinition, "id" | "typ_id" | "name" | "feldart" | "reihenfolge">;

export interface Veraenderung {
  cent: number;
  prozent: Dezimal | null;
}

export interface Zeile {
  anlage: AnlageDaten;
  /** Wert am Stichtag; `null` = nicht erfasst */
  wertCent: number | null;
  /** Datum des Wertstands hinter dem Wert („Stand vom …“) */
  standVom: string | null;
  /** Einstand (was hineingesteckt wurde); `null`, wenn die Buchungen nicht aufgehen */
  einstandCent: number | null;
  /** Wert − Einstand („seit Kauf“) */
  veraenderung: Veraenderung | null;
  /** Veränderung im gewählten Zeitraum, Ein- und Auszahlungen herausgerechnet (KAN-57) */
  zeitraum: Veraenderung | null;
  /** Basis der Prozentangabe im Zeitraum (Anfangswert + Zuflüsse), zum Summieren */
  zeitraumBasisCent: number | null;
  /** Erträge (brutto) im Zeitraum */
  ertraegeCent: number;
  seitPflegeCent: number | null;
  /** Anteil am Vermögen in Prozent; bei Schulden und Werten ≤ 0 `null` */
  anteil: Dezimal | null;
  // Wertpapiere
  /** Stückzahl bzw. Nennwert */
  stueck: Dezimal | null;
  /** Kaufkurs je Stück in Euro, bei Anleihen in % vom Nennwert */
  kaufkurs: Dezimal | null;
  /** Kurs aus dem letzten Wertstand, in der Währung der Anlage bzw. in % */
  kurs: Dezimal | null;
  // Fest- und Tagesgeld
  zinssatz: string | null;
  /** Festgeld: Zinsen von Beginn bis zur Fälligkeit (KAN-60) */
  zinsenBisFaelligkeitCent: number | null;
  /** Festgeld: aufgelaufene Zinsen bis zum Stichtag, höchstens bis zur Fälligkeit (KAN-188) */
  zinsenBisherCent: number | null;
  /** Festgeld: Endbetrag = Betrag + Zinsen bis Fälligkeit (KAN-188) */
  endbetragCent: number | null;
  /** Tagesgeld: Betrag × Zinssatz (KAN-189) */
  zinsenProJahrCent: number | null;
  /** Tage bis zur Fälligkeit (≤ 0: fällig); nur bei Festgeld mit Fälligkeit */
  tageBisFaellig: number | null;
  /** Werte der eigenen Felder, nach Feld-id */
  felder: ReadonlyMap<number, string | null>;
}

export interface Summe {
  anzahl: number;
  wertCent: number;
  /** Summe der Einstände der Zeilen, bei denen er bekannt ist */
  einstandCent: number | null;
  /** Wert − Einstand über die Zeilen, bei denen beides bekannt ist */
  veraenderung: Veraenderung | null;
  /** Veränderung im Zeitraum über die Zeilen, bei denen sie berechenbar ist */
  zeitraum: Veraenderung | null;
  ertraegeCent: number;
  seitPflegeCent: number | null;
  /** Zinsen (KAN-60), summiert über die Zeilen, bei denen sie bekannt sind; ohne solche 
ull */
  zinsenBisFaelligkeitCent: number | null;
  zinsenBisherCent: number | null;
  endbetragCent: number | null;
  zinsenProJahrCent: number | null;
  anteil: Dezimal | null;
  /** Zeilen ohne Wert (fehlen in der Summe) */
  ohneWert: number;
}

export interface TypGruppe {
  typ: TypInfo;
  zeilen: Zeile[];
  summe: Summe;
}

/**
 * Spalte für eigene Felder (KAN-64). Felder verschiedener Typen mit gleichem Namen und gleicher Feldart
 * (z. B. „TER“ bei ETF und Fonds) teilen sich eine Spalte; je Zeile gilt das Feld ihres Typs.
 */
export interface FeldSpalte {
  name: string;
  feldart: FeldInfo["feldart"];
  /** Feld-id je Typ-id */
  feldJeTyp: ReadonlyMap<number, number>;
}

export interface Tabelle {
  familie: Familie;
  /** Eigene Felder der Typen dieser Tabelle mit „in Tabelle zeigen“ */
  felder: FeldSpalte[];
  gruppen: TypGruppe[];
}

export interface Block {
  klasse: KlasseInfo;
  tabellen: Tabelle[];
  summe: Summe;
}

export interface KontoGruppe {
  konto: AnlageDaten["konto"];
  /** z. B. ETF (7), Aktie (3), in der Reihenfolge der Klassen und Typen */
  anzahlJeTyp: { typ: TypInfo; anzahl: number }[];
  /** Vermögen minus Schulden dieses Kontos */
  nettoCent: number;
  ohneWert: number;
  /** Summe über das Vermögen dieses Kontos (ohne Schulden), u. a. für den Vergleich (KAN-58) */
  summe: Summe;
  bloecke: Block[];
}

export interface MeineAnlagenBlatt {
  /** Klassen, die als Vermögen zählen */
  bloecke: Block[];
  /** Klassen, die als Schuld zählen (Beträge positiv) */
  schulden: Block[];
  /** Gesamt über das Vermögen: Summe Einstand → Summe Wert, Veränderung */
  gesamt: Summe;
  schuldenCent: number;
  nettoCent: number;
  konten: KontoGruppe[];
  /** Bis zum Stichtag beendete Anlagen (z. B. ausgezahltes Festgeld): nicht in den Blöcken, aber erreichbar */
  beendet: AnlageDaten[];
  /** Spalte „Erträge“ nur, wenn überhaupt Erträge erfasst sind (KAN-181) */
  mitErtraegen: boolean;
}

export interface BlattEingabe {
  anlagen: readonly AnlageDaten[];
  /** Sichtbare Klassen und Typen (nicht im Papierkorb); Anlagen anderer Typen fehlen auf dem Blatt */
  klassen: readonly KlasseInfo[];
  typen: readonly TypInfo[];
  /** Eigene Felder mit „in Tabelle zeigen“, außerhalb des Papierkorbs */
  felder: readonly FeldInfo[];
  feldWerte: readonly FeldWert[];
  /** Alle erfassten Erträge (Cent, brutto) */
  ertraege: readonly { position_id: number; datum: string; betrag: number }[];
  /** Heute: für die Tage bis zur Fälligkeit */
  heute: string;
  /** Gewählter Zeitraum (KAN-57): Werte gelten am Stichtag, Veränderung von Vortag bis Stichtag */
  zeitraum: { vortag: string; stichtag: string };
}

const cent = (d: Dezimal | null): number | null => (d === null ? null : euroZuCent(d));
const nachReihenfolge = <T extends { reihenfolge: number; id: number }>(x: T, y: T) => x.reihenfolge - y.reihenfolge || x.id - y.id;

function prozentVon(teil: Dezimal, basis: Dezimal): Dezimal | null {
  return basis.lte(0) ? null : teil.div(basis).times(100);
}

interface ZeilenKontext {
  felder: ReadonlyMap<number, string | null>;
  ertraegeCent: number;
  heute: string;
  vortag: string;
  /** Stichtag der Werte („heute“ im laufenden Zeitraum) */
  stichtag: string;
}

/** Eine Zeile ohne Anteil (der hängt vom Gesamtvermögen ab). */
function zeileBerechnen(a: AnlageDaten, { felder, ertraegeCent, heute, vortag, stichtag }: ZeilenKontext): Omit<Zeile, "anteil"> & { wert: Dezimal | null } {
  const pd = positionDaten(a);
  const w = wertZum(pd, stichtag);
  const wert = w.erfasst ? w.euro : null;
  const e = einstandAm(a.buchungen, stichtag);
  const einstand = e.ok ? e.einstand : null;
  const familie = FAMILIE_VON[a.typ.eingabeart];
  const p = a.position;

  let stueck: Dezimal | null = null;
  let kk: Dezimal | null = null;
  let kurs: Dezimal | null = null;
  if (familie === "wertpapier") {
    const s = massgeblicherStand(a.staende, stichtag);
    stueck = s === null ? null : Big(bisherigeStueck(a, stichtag));
    kurs = s?.kurs == null ? null : Big(s.kurs);
    if (stueck !== null && einstand !== null) {
      // Kaufkurs in Euro; bei Anleihen in % vom Nennwert, was nur in Euro aufgeht
      if (a.typ.eingabeart === "stueck_kurs") kk = kaufkurs(einstand, stueck);
      else if (p.waehrung === "EUR") kk = kaufkurs(einstand.times(100), stueck);
    }
  }

  let zinsenBisFaelligkeitCent: number | null = null;
  let zinsenBisherCent: number | null = null;
  let endbetragCent: number | null = null;
  let tageBisFaellig: number | null = null;
  if (familie === "festgeld") {
    if (wert !== null) {
      const z = festgeldZinsen({ betrag: wert, zinssatz: p.zinssatz, beginn: p.beginn, faelligAm: p.faellig_am }, stichtag);
      zinsenBisFaelligkeitCent = z === null ? null : cent(z.bisFaelligkeit);
      zinsenBisherCent = z === null ? null : cent(z.bisHeute);
      endbetragCent = z === null ? null : cent(wert.plus(z.bisFaelligkeit));
    }
    if (p.faellig_am !== null) tageBisFaellig = tageZwischen(heute, p.faellig_am);
  }
  const zinsenProJahrCent = familie === "tagesgeld" && wert !== null && p.zinssatz !== null ? cent(zinsenProJahr(wert, p.zinssatz)) : null;

  let veraenderung: Veraenderung | null = null;
  if (wert !== null && einstand !== null) {
    const v = seitKauf(wert, einstand);
    veraenderung = { cent: euroZuCent(v.euro) ?? 0, prozent: v.prozent };
  }
  const vz = veraenderungMitBasis(pd, vortag, stichtag);

  return {
    anlage: a,
    wert,
    wertCent: cent(wert),
    standVom: w.erfasst ? w.datum : null,
    einstandCent: cent(einstand),
    veraenderung,
    zeitraum: vz === null ? null : { cent: euroZuCent(vz.euro) ?? 0, prozent: vz.prozent },
    zeitraumBasisCent: vz === null ? null : cent(vz.basis),
    ertraegeCent,
    seitPflegeCent: cent(seitLetzterPflege(pd, stichtag)),
    stueck,
    kaufkurs: kk,
    kurs,
    zinssatz: p.zinssatz,
    zinsenBisFaelligkeitCent,
    zinsenBisherCent,
    endbetragCent,
    zinsenProJahrCent,
    tageBisFaellig,
    felder,
  };
}

/** Summe der bekannten Cent-Beträge; sind alle unbekannt: 
ull. */
function summeBekannt(zeilen: readonly Zeile[], wert: (z: Zeile) => number | null): number | null {
  const bekannt = zeilen.map(wert).filter((c): c is number => c !== null);
  return bekannt.length === 0 ? null : bekannt.reduce((s, c) => s + c, 0);
}

/** Summe über Zeilen; Veränderung in % bezogen auf den Einstand der Zeilen, die beitragen. */
function summieren(zeilen: readonly Zeile[], vermoegen: Dezimal, schuld: boolean): Summe {
  let wert = Big(0);
  let einstand: Dezimal | null = null;
  let veraenderung: Dezimal | null = null;
  let basis = Big(0);
  let seitPflege: Dezimal | null = null;
  let zeitraum: Dezimal | null = null;
  let zeitraumBasis = Big(0);
  let ertraege = 0;
  let ohneWert = 0;
  for (const z of zeilen) {
    ertraege += z.ertraegeCent;
    if (z.wertCent === null) {
      ohneWert++;
      continue;
    }
    wert = wert.plus(centZuEuro(z.wertCent));
    if (z.einstandCent !== null) einstand = (einstand ?? Big(0)).plus(centZuEuro(z.einstandCent));
    if (z.veraenderung !== null && z.einstandCent !== null) {
      veraenderung = (veraenderung ?? Big(0)).plus(centZuEuro(z.veraenderung.cent));
      basis = basis.plus(centZuEuro(z.einstandCent));
    }
    if (z.seitPflegeCent !== null) seitPflege = (seitPflege ?? Big(0)).plus(centZuEuro(z.seitPflegeCent));
    if (z.zeitraum !== null && z.zeitraumBasisCent !== null) {
      zeitraum = (zeitraum ?? Big(0)).plus(centZuEuro(z.zeitraum.cent));
      zeitraumBasis = zeitraumBasis.plus(centZuEuro(z.zeitraumBasisCent));
    }
  }
  return {
    anzahl: zeilen.length,
    wertCent: euroZuCent(wert) ?? 0,
    einstandCent: cent(einstand),
    veraenderung: veraenderung === null ? null : { cent: euroZuCent(veraenderung) ?? 0, prozent: prozentVon(veraenderung, basis) },
    zeitraum: zeitraum === null ? null : { cent: euroZuCent(zeitraum) ?? 0, prozent: prozentVon(zeitraum, zeitraumBasis) },
    ertraegeCent: ertraege,
    seitPflegeCent: cent(seitPflege),
    zinsenBisFaelligkeitCent: summeBekannt(zeilen, (z) => z.zinsenBisFaelligkeitCent),
    zinsenBisherCent: summeBekannt(zeilen, (z) => z.zinsenBisherCent),
    endbetragCent: summeBekannt(zeilen, (z) => z.endbetragCent),
    zinsenProJahrCent: summeBekannt(zeilen, (z) => z.zinsenProJahrCent),
    anteil: schuld || vermoegen.lte(0) || wert.lte(0) ? null : wert.div(vermoegen).times(100),
    ohneWert,
  };
}

/** Spalten in der Reihenfolge der Typen, darin der Felder; gleicher Name (ohne Groß/klein) und Feldart → eine Spalte. */
export function feldSpalten(felder: readonly FeldInfo[], typen: readonly TypInfo[]): FeldSpalte[] {
  const spalten = new Map<string, { name: string; feldart: FeldInfo["feldart"]; feldJeTyp: Map<number, number> }>();
  for (const typ of typen) {
    for (const f of felder.filter((x) => x.typ_id === typ.id).sort(nachReihenfolge)) {
      const schluessel = `${f.name.trim().toLocaleLowerCase("de-DE")}|${f.feldart}`;
      const s = spalten.get(schluessel) ?? { name: f.name.trim(), feldart: f.feldart, feldJeTyp: new Map() };
      if (!s.feldJeTyp.has(typ.id)) s.feldJeTyp.set(typ.id, f.id);
      spalten.set(schluessel, s);
    }
  }
  return [...spalten.values()];
}

/** Blöcke je Klasse aus fertigen Zeilen. */
function bloeckeBilden(
  zeilen: readonly Zeile[],
  klassen: readonly KlasseInfo[],
  typen: readonly TypInfo[],
  felder: readonly FeldInfo[],
  vermoegen: Dezimal,
): Block[] {
  const bloecke: Block[] = [];
  for (const klasse of [...klassen].sort(nachReihenfolge)) {
    const schuld = klasse.zaehlt_als === "schuld";
    const typenDerKlasse = typen.filter((t) => t.klasse_id === klasse.id).sort(nachReihenfolge);
    const tabellen: Tabelle[] = [];
    for (const familie of FAMILIEN) {
      const gruppen: TypGruppe[] = [];
      for (const typ of typenDerKlasse.filter((t) => FAMILIE_VON[t.eingabeart] === familie)) {
        const z = zeilen.filter((x) => x.anlage.typ.id === typ.id);
        if (z.length > 0) gruppen.push({ typ, zeilen: z, summe: summieren(z, vermoegen, schuld) });
      }
      if (gruppen.length === 0) continue;
      const typIds = new Set(gruppen.map((g) => g.typ.id));
      tabellen.push({ familie, felder: feldSpalten(felder.filter((f) => typIds.has(f.typ_id)), gruppen.map((g) => g.typ)), gruppen });
    }
    if (tabellen.length === 0) continue;
    const alle = tabellen.flatMap((t) => t.gruppen.flatMap((g) => g.zeilen));
    bloecke.push({ klasse, tabellen, summe: summieren(alle, vermoegen, schuld) });
  }
  return bloecke;
}

export function blattBerechnen({ anlagen, klassen, typen, felder, feldWerte, ertraege, heute, zeitraum }: BlattEingabe): MeineAnlagenBlatt {
  const { vortag, stichtag } = zeitraum;
  const typNach = new Map(typen.map((t) => [t.id, t]));
  const klasseNach = new Map(klassen.map((k) => [k.id, k]));
  const sichtbar = anlagen.filter((a) => {
    const t = typNach.get(a.position.typ_id);
    return t !== undefined && klasseNach.has(t.klasse_id);
  });
  // Am Stichtag: schon angelegt (Wertstand oder Buchung bis dahin) und nicht beendet
  const gab = (a: AnlageDaten) => a.staende.some((s) => s.datum <= stichtag) || a.buchungen.some((b) => b.datum <= stichtag);
  const endeBis = (a: AnlageDaten) => a.position.beendet_am !== null && a.position.beendet_am <= stichtag;
  const laufend = sichtbar.filter((a) => gab(a) && !endeBis(a));
  const beendet = sichtbar.filter(endeBis);

  const ertraegeJePosition = new Map<number, number>();
  for (const e of ertraege) {
    if (e.datum > vortag && e.datum <= stichtag) ertraegeJePosition.set(e.position_id, (ertraegeJePosition.get(e.position_id) ?? 0) + e.betrag);
  }

  const werteJePosition = new Map<number, Map<number, string | null>>();
  for (const fw of feldWerte) {
    const m = werteJePosition.get(fw.position_id) ?? new Map<number, string | null>();
    m.set(fw.feld_id, fw.wert);
    werteJePosition.set(fw.position_id, m);
  }

  const istSchuld = (a: AnlageDaten) => klasseNach.get(typNach.get(a.position.typ_id)!.klasse_id)!.zaehlt_als === "schuld";
  const roh = laufend.map((a) => ({
    ...zeileBerechnen(a, { felder: werteJePosition.get(a.position.id) ?? new Map(), ertraegeCent: ertraegeJePosition.get(a.position.id) ?? 0, heute, vortag, stichtag }),
    schuld: istSchuld(a),
  }));
  let vermoegen = Big(0);
  let schulden = Big(0);
  for (const r of roh) {
    if (r.wert === null) continue;
    if (r.schuld) schulden = schulden.plus(r.wert);
    else vermoegen = vermoegen.plus(r.wert);
  }
  const zeilen: Zeile[] = roh.map(({ wert, schuld, ...z }) => ({
    ...z,
    anteil: schuld || wert === null || wert.lte(0) || vermoegen.lte(0) ? null : wert.div(vermoegen).times(100),
  }));

  const vermoegensKlassen = klassen.filter((k) => k.zaehlt_als !== "schuld");
  const schuldKlassen = klassen.filter((k) => k.zaehlt_als === "schuld");
  const zeilenVermoegen = zeilen.filter((z) => !istSchuld(z.anlage));

  // Nach Bank: Konten in der Reihenfolge der Auszüge (wie geladen)
  const kontoIds = [...new Set(zeilen.map((z) => z.anlage.konto.id))];
  const konten: KontoGruppe[] = kontoIds.map((id) => {
    const z = zeilen.filter((x) => x.anlage.konto.id === id);
    const bloecke = bloeckeBilden(z, klassen, typen, felder, vermoegen);
    const anzahlJeTyp = bloecke.flatMap((b) => b.tabellen.flatMap((t) => t.gruppen.map((g) => ({ typ: g.typ, anzahl: g.zeilen.length }))));
    const netto = bloecke.reduce((s, b) => s + (b.klasse.zaehlt_als === "schuld" ? -b.summe.wertCent : b.summe.wertCent), 0);
    return {
      konto: z[0].anlage.konto,
      anzahlJeTyp,
      nettoCent: netto,
      ohneWert: bloecke.reduce((s, b) => s + b.summe.ohneWert, 0),
      summe: summieren(
        z.filter((x) => !istSchuld(x.anlage)),
        vermoegen,
        false,
      ),
      bloecke,
    };
  });

  return {
    bloecke: bloeckeBilden(zeilen, vermoegensKlassen, typen, felder, vermoegen),
    schulden: bloeckeBilden(zeilen, schuldKlassen, typen, felder, vermoegen),
    gesamt: summieren(zeilenVermoegen, vermoegen, false),
    schuldenCent: euroZuCent(schulden) ?? 0,
    nettoCent: euroZuCent(vermoegen.minus(schulden)) ?? 0,
    konten,
    beendet,
    mitErtraegen: ertraege.length > 0,
  };
}

/** Fälligkeit farbig: „faellig“ ab dem Fälligkeitstag, „bald“ in den 30 Tagen davor (KAN-186). */
export function faelligkeitStufe(tage: number | null): "faellig" | "bald" | null {
  if (tage === null) return null;
  if (tage <= 0) return "faellig";
  return tage <= FAELLIG_FARBIG_TAGE ? "bald" : null;
}

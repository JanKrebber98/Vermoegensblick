// Reiter „Verlauf“ (KAN-56): Werte über die Zeit für das Gesamtvermögen, ein Konto oder eine Anlage.
// Reine Rechnung ohne Datenbank; angezeigt in `screens/Verlauf.tsx`.
//
// Regeln (Plan, „Zeitraum: Jahr oder Monat“):
// - Ein Punkt je Jahr bzw. je Monat, jeweils der Wert am letzten Tag; im laufenden Zeitraum der Wert heute.
// - Grundlage sind alle Wertstände (sie werden nie überschrieben).
// - Lücken: Hat der Nutzer in einem Zeitraum nichts gepflegt, gilt der letzte bekannte Wert; der Punkt
//   bekommt den Hinweis „Stand vom …“ (ältester verwendeter Wertstand, wenn er vor dem Zeitraum liegt).
//   Ein laufendes Festgeld zählt dabei nicht: es wird bis zur Fälligkeit nie aktualisiert.
import { type AnlageDaten, positionDaten } from "./aktualisieren";
import { Big, type Dezimal, euroZuCent } from "./rechnen/dezimal";
import { wertZum } from "./rechnen/veraenderung";
import { standVom } from "./rechnen/zinsen";
import { MONATE_KURZ as MONATE, type Raster } from "./zeitraum";

/** Ein Punkt je Jahr oder je Monat; gemeinsam mit KAN-57 in der Einstellung `auswertung_zeitraum`. */
export type { Raster };

export type Auswahl = { art: "gesamt" } | { art: "konto"; kontoId: number } | { art: "position"; positionId: number };

export interface VerlaufAnlage {
  daten: AnlageDaten;
  /** Klasse zählt als Schuld: im Gesamtvermögen und je Konto abgezogen */
  schuld: boolean;
}

export interface Zeitraum {
  /** Erster Tag (ISO) */
  anfang: string;
  /** Tag, dessen Wert der Punkt zeigt: letzter Tag des Zeitraums, im laufenden Zeitraum heute */
  stichtag: string;
  /** „2025“ bzw. „Nov. 2026“ */
  name: string;
  laufend: boolean;
}

export interface Punkt extends Zeitraum {
  cent: number;
  /** Ältester verwendeter Wertstand, wenn er vor dem Zeitraum liegt (Lücke); sonst `null` */
  standVom: string | null;
  /** Anlagen ohne berechenbaren Wert (fehlen im Punkt) */
  ohneWert: number;
}

const zwei = (n: number) => String(n).padStart(2, "0");
const letzterTag = (jahr: number, monat: number) => new Date(Date.UTC(jahr, monat, 0)).getUTCDate();

/** Zeiträume vom Zeitraum des Tages `erstes` bis zum laufenden Zeitraum (beide ISO-Datum). */
export function zeitraeume(erstes: string, heute: string, raster: Raster): Zeitraum[] {
  const liste: Zeitraum[] = [];
  let jahr = Number(erstes.slice(0, 4));
  let monat = raster === "jahr" ? 1 : Number(erstes.slice(5, 7));
  const hJahr = Number(heute.slice(0, 4));
  const hMonat = Number(heute.slice(5, 7));
  for (;;) {
    const laufend = raster === "jahr" ? jahr === hJahr : jahr === hJahr && monat === hMonat;
    if (raster === "jahr") {
      liste.push({ anfang: `${jahr}-01-01`, stichtag: laufend ? heute : `${jahr}-12-31`, name: String(jahr), laufend });
    } else {
      const ende = `${jahr}-${zwei(monat)}-${zwei(letzterTag(jahr, monat))}`;
      liste.push({ anfang: `${jahr}-${zwei(monat)}-01`, stichtag: laufend ? heute : ende, name: `${MONATE[monat - 1]} ${jahr}`, laufend });
    }
    if (laufend || jahr > hJahr) break;
    if (raster === "jahr") jahr++;
    else if (++monat > 12) {
      monat = 1;
      jahr++;
    }
  }
  return liste;
}

/** Die Anlagen der Auswahl; bei einer Anlage zählt ihr Wert immer positiv, auch bei Schulden. */
function ausgewaehlt(anlagen: readonly VerlaufAnlage[], auswahl: Auswahl): VerlaufAnlage[] {
  switch (auswahl.art) {
    case "gesamt":
      return [...anlagen];
    case "konto":
      return anlagen.filter((a) => a.daten.konto.id === auswahl.kontoId);
    case "position":
      return anlagen.filter((a) => a.daten.position.id === auswahl.positionId).map((a) => ({ ...a, schuld: false }));
  }
}

/** Ein Punkt je Zeitraum, vom ersten Wertstand der Auswahl bis heute; ohne Wertstand eine leere Liste. */
export function verlaufBerechnen(anlagen: readonly VerlaufAnlage[], auswahl: Auswahl, raster: Raster, heute: string): Punkt[] {
  const auswahlAnlagen = ausgewaehlt(anlagen, auswahl);
  const erstes = auswahlAnlagen
    .flatMap((a) => a.daten.staende.map((s) => s.datum))
    .filter((d) => d <= heute)
    .sort()[0];
  if (erstes === undefined) return [];

  return zeitraeume(erstes, heute, raster).map((z) => {
    let summe: Dezimal = Big(0);
    let aeltester: string | null = null;
    let ohneWert = 0;
    for (const { daten, schuld } of auswahlAnlagen) {
      // Beendet: ab dann 0, auch wenn (bei alten Daten) kein Wertstand 0 dasteht
      const beendet = daten.position.beendet_am;
      if (beendet !== null && beendet <= z.stichtag) continue;
      const w = wertZum(positionDaten(daten), z.stichtag);
      if (!w.erfasst) {
        if (w.grund === "angabe_fehlt") ohneWert++;
        continue;
      }
      summe = summe.plus(schuld ? w.euro.neg() : w.euro);
      // Laufendes Festgeld hat nur den Wertstand vom Anlegen (der Assistent überspringt es bis zur
      // Fälligkeit): sein Wert ist nicht veraltet und löst keinen Hinweis aus
      const festLaeuft = daten.typ.eingabeart === "betrag_zins_laufzeit" && daten.position.faellig_am !== null && daten.position.faellig_am > z.stichtag;
      if (festLaeuft) continue;
      const sv = standVom(w, z.anfang);
      if (sv !== null && (aeltester === null || sv < aeltester)) aeltester = sv;
    }
    return { ...z, cent: euroZuCent(summe) ?? 0, standVom: aeltester, ohneWert };
  });
}

/**
 * Zweite Kurve „ein Jahr früher“ (KAN-58/184): zu jedem Punkt der Punkt ein Jahr davor (je Monat
 * 12 Punkte zurück, je Jahr einer). Die Punkte liegen lückenlos hintereinander; vor dem ersten
 * Wertstand gibt es keinen: `null` = nicht erfasst.
 */
export function mitVorjahr(punkte: readonly Punkt[], raster: Raster): (Punkt & { vorjahr: Punkt | null })[] {
  const abstand = raster === "jahr" ? 1 : 12;
  return punkte.map((p, i) => ({ ...p, vorjahr: punkte[i - abstand] ?? null }));
}

/** Für Auswahlliste und Sprung aus „Meine Anlagen“: Auswahl ↔ Text („gesamt“, „konto-3“, „position-7“). */
export function auswahlText(a: Auswahl): string {
  return a.art === "gesamt" ? "gesamt" : a.art === "konto" ? `konto-${a.kontoId}` : `position-${a.positionId}`;
}

export function auswahlAusText(t: string): Auswahl {
  const m = /^(konto|position)-(\d+)$/.exec(t);
  if (!m) return { art: "gesamt" };
  return m[1] === "konto" ? { art: "konto", kontoId: Number(m[2]) } : { art: "position", positionId: Number(m[2]) };
}

// Werte-Assistent (KAN-29): Lauf merken, Anlagen laden, Karten speichern.
//
// Ein Lauf steht in `einstellung` (Schlüssel `aktualisierung_lauf`). Wird der Assistent unterbrochen,
// geht es beim nächsten Mal an derselben Stelle weiter: erledigt ist jede Anlage mit einem Wertstand,
// der nach dem Start angelegt wurde (größere id). Das gilt auch nach einem Neustart.
//
// Jede Karte ist eine Änderung für „Rückgängig“. Geht der Nutzer mit „Zurück“ auf eine erledigte
// Karte und ändert etwas, ersetzt das Speichern die Zeilen, die diese Karte vorher geschrieben hat.
// Welche das sind, merkt sich der Assistent im Speicher (`gedaechtnis`); nach einem Neustart sind
// erledigte Karten deshalb nur noch zu sehen, nicht mehr zu ändern. Nimmt „Rückgängig“ oben ein
// Speichern zurück, gleicht `gedaechtnisAbgleichen` das Gedächtnis mit der Datenbank ab (KAN-297):
// jede Fassung kennt die, die sie ersetzt hat, und es gilt die neueste, deren Zeilen noch da sind.
import { type Befehl, db, type Quelle } from "../db";
import type { AnlageDaten, KartenArt, KartenEingabe, KartenErgebnis, Lauf } from "../aktualisieren";
import { einstellungLesen, einstellungSchreiben } from "../einstellungen";
import { aendern } from "./aenderungen";
import { bestandsfehler, bestandsMeldung } from "../buchungen";
import type { Buchung } from "../rechnen/einstand";
import { schreib } from "./spalten";
import {
  type BuchungZeile,
  buchungen as buchungenTabelle,
  klassen as klassenTabelle,
  konten as kontenTabelle,
  type Position,
  positionen as positionenTabelle,
  schemata,
  typen as typenTabelle,
  type WertstandZeile,
  wertstaende as wertstaendeTabelle,
} from "./tabellen";

export const LAUF = "aktualisierung_lauf";
export const LETZTE_AKTUALISIERUNG = "letzte_aktualisierung";

// ---------------------------------------------------------------- Lauf

export async function laufLesen(): Promise<Lauf | null> {
  const wert = await einstellungLesen(LAUF);
  if (!wert) return null;
  try {
    const j = JSON.parse(wert) as Partial<Lauf>;
    if (typeof j.begonnen === "string" && Number.isSafeInteger(j.wertstand_ab)) return { begonnen: j.begonnen, wertstand_ab: j.wertstand_ab! };
  } catch {
    // kaputter Eintrag: wie kein Lauf
  }
  return null;
}

/** Neuer Lauf ab jetzt; ein alter Lauf gilt damit als vergessen. */
export async function laufStarten(heute: string): Promise<Lauf> {
  const [{ max }] = await db.abfrage<{ max: number }>("SELECT COALESCE(MAX(id), 0) AS max FROM wertstand");
  const lauf: Lauf = { begonnen: heute, wertstand_ab: max };
  await einstellungSchreiben(LAUF, JSON.stringify(lauf));
  gedaechtnis.clear();
  return lauf;
}

/** Abschluss: Datum der Aktualisierung merken (Hinweis „> 45 Tage“) und den Lauf vergessen. */
export async function laufBeenden(heute: string): Promise<void> {
  await db.ausfuehren([
    {
      sql: "INSERT INTO einstellung (schluessel, wert) VALUES (?1, ?2) ON CONFLICT(schluessel) DO UPDATE SET wert = excluded.wert",
      params: [LETZTE_AKTUALISIERUNG, heute],
    },
    { sql: "DELETE FROM einstellung WHERE schluessel = ?1", params: [LAUF] },
  ]);
  gedaechtnis.clear();
}

export const letzteAktualisierung = () => einstellungLesen(LETZTE_AKTUALISIERUNG);

// ---------------------------------------------------------------- Anlagen laden

/**
 * Alle Anlagen außerhalb des Papierkorbs, auch beendete, in der Reihenfolge der Auszüge: Konto für
 * Konto (Konto-Reihenfolge), darin nach der Reihenfolge je Konto. Anlagen in Konten im Papierkorb fehlen.
 * `quelle`: aus einer Sicherung lesen (KAN-69).
 */
export async function anlagenLaden(quelle: Quelle = db.abfrage): Promise<AnlageDaten[]> {
  const [konten, positionen, typen, klassen, staende, buchungen] = await Promise.all([
    kontenTabelle.alle({}, quelle),
    positionenTabelle.alle({}, quelle),
    // Typ oder Klasse im Papierkorb: die Anlage selbst gibt es noch
    typenTabelle.alle({ mitPapierkorb: true }, quelle),
    klassenTabelle.alle({ mitPapierkorb: true }, quelle),
    wertstaendeTabelle.alle({}, quelle),
    buchungenTabelle.alle({}, quelle),
  ]);
  const kontoNach = new Map(konten.map((k) => [k.id, k]));
  const typNach = new Map(typen.map((t) => [t.id, t]));
  const klasseNach = new Map(klassen.map((k) => [k.id, k]));
  const gruppieren = <T extends { position_id: number }>(zeilen: T[]) => {
    const m = new Map<number, T[]>();
    for (const z of zeilen) {
      const liste = m.get(z.position_id);
      if (liste) liste.push(z);
      else m.set(z.position_id, [z]);
    }
    return m;
  };
  const staendeNach = gruppieren(staende);
  const buchungenNach = gruppieren(buchungen);

  const anlagen: AnlageDaten[] = [];
  for (const p of positionen) {
    const konto = kontoNach.get(p.konto_id);
    const typ = typNach.get(p.typ_id);
    if (!konto || !typ) continue;
    anlagen.push({
      position: p,
      typ,
      konto,
      klasse: klasseNach.get(typ.klasse_id) ?? null,
      staende: staendeNach.get(p.id) ?? [],
      buchungen: buchungenNach.get(p.id) ?? [],
    });
  }
  return anlagen.sort(
    (x, y) =>
      x.konto.reihenfolge - y.konto.reihenfolge ||
      x.konto.id - y.konto.id ||
      x.position.reihenfolge - y.position.reihenfolge ||
      x.position.id - y.position.id,
  );
}

// ---------------------------------------------------------------- Karten speichern

type PositionFelder = NonNullable<KartenErgebnis["position"]>;

export interface Gemerkt {
  art: KartenArt;
  eingabe: KartenEingabe;
  /** Zeilen, die die Karte geschrieben hat */
  wertstand: WertstandZeile;
  buchungen: BuchungZeile[];
  /** Umgebucht: Einzahlung in der Zielanlage */
  ziel: BuchungZeile | null;
  /** Angaben der Anlage vor dem Lauf, für jedes Feld, das eine Fassung dieser Karte geändert hat (Festgeld) */
  positionVorher: PositionFelder | null;
  /** Die Fassung, die diese ersetzt hat (Korrektur nach „Zurück“); sonst null */
  vorher: Gemerkt | null;
}

/** Je Anlage, was ihre Karte in diesem Lauf geschrieben hat; nur im Speicher. */
const gedaechtnis = new Map<number, Gemerkt>();

export const gemerkt = (positionId: number): Gemerkt | null => gedaechtnis.get(positionId) ?? null;

/** Hat eine Karte dieses Laufs die Buchung geschrieben? Dann ändert nur der Assistent sie (KAN-298). */
export function vomAssistenten(buchungId: number): boolean {
  for (const g of gedaechtnis.values()) {
    if (g.buchungen.some((b) => b.id === buchungId) || g.ziel?.id === buchungId) return true;
  }
  return false;
}

/** Beim Sperren: Korrekturen über das Sperren hinweg gibt es nicht (wie bei „Rückgängig“). */
export const gedaechtnisLeeren = () => gedaechtnis.clear();

/** Stehen die Zeilen dieser Fassung unverändert in den geladenen Daten? */
function zeilenDa(g: Gemerkt, anlagen: ReadonlyMap<number, AnlageDaten>): boolean {
  const eigene = anlagen.get(g.wertstand.position_id);
  if (!eigene) return false;
  const w = eigene.staende.find((s) => s.id === g.wertstand.id);
  if (!w || !gleich(w, g.wertstand)) return false;
  const buchungDa = (b: BuchungZeile) => {
    const z = anlagen.get(b.position_id)?.buchungen.find((x) => x.id === b.id);
    return z !== undefined && gleich(z, b);
  };
  return g.buchungen.every(buchungDa) && (g.ziel === null || buchungDa(g.ziel));
}

/**
 * Nach jedem Laden: je Anlage die neueste Fassung, deren Zeilen noch da sind; ohne solche wird die
 * Anlage vergessen. So passt das Gedächtnis wieder, nachdem „Rückgängig“ oben ein Speichern oder
 * eine Korrektur zurückgenommen hat.
 */
export function gedaechtnisAbgleichen(anlagen: readonly AnlageDaten[]) {
  const nach = new Map(anlagen.map((a) => [a.position.id, a]));
  for (const [id, g] of [...gedaechtnis]) {
    let f: Gemerkt | null = g;
    while (f && !zeilenDa(f, nach)) f = f.vorher;
    if (f) gedaechtnis.set(id, f);
    else gedaechtnis.delete(id);
  }
}

/** Die Anlage ohne die Zeilen, die ihre Karte in diesem Lauf geschrieben hat: Grundlage einer Korrektur. */
export function ohneEigeneZeilen(a: AnlageDaten): AnlageDaten {
  const g = gedaechtnis.get(a.position.id);
  if (!g) return a;
  const buchungIds = new Set(g.buchungen.map((b) => b.id));
  const p: Position = { ...a.position, ...(g.positionVorher ?? {}) };
  return {
    ...a,
    position: p,
    staende: a.staende.filter((s) => s.id !== g.wertstand.id),
    buchungen: a.buchungen.filter((b) => !buchungIds.has(b.id)),
  };
}

const W = schemata.wertstand;
const B = schemata.buchung;

function wertstandEinfuegen(positionId: number, s: Omit<WertstandZeile, "id" | "position_id">, id?: number): Befehl {
  const spalten = ["position_id", "datum", "stueckzahl", "kurs", "betrag", "umrechnungskurs"];
  const params = [
    positionId,
    schreib(W.datum, s.datum, "wertstand.datum"),
    schreib(W.stueckzahl, s.stueckzahl, "wertstand.stueckzahl"),
    schreib(W.kurs, s.kurs, "wertstand.kurs"),
    schreib(W.betrag, s.betrag, "wertstand.betrag"),
    schreib(W.umrechnungskurs, s.umrechnungskurs, "wertstand.umrechnungskurs"),
  ];
  if (id !== undefined) {
    spalten.unshift("id");
    params.unshift(id);
  }
  return { sql: `INSERT INTO wertstand (${spalten.join(", ")}) VALUES (${spalten.map(() => "?").join(", ")})`, params };
}

function buchungEinfuegen(positionId: number, b: Buchung, id?: number): Befehl {
  const spalten = ["position_id", "datum", "art", "stueckzahl", "betrag"];
  const params = [
    positionId,
    schreib(B.datum, b.datum, "buchung.datum"),
    schreib(B.art, b.art, "buchung.art"),
    schreib(B.stueckzahl, b.stueckzahl, "buchung.stueckzahl"),
    schreib(B.betrag, b.betrag, "buchung.betrag"),
  ];
  if (id !== undefined) {
    spalten.unshift("id");
    params.unshift(id);
  }
  return { sql: `INSERT INTO buchung (${spalten.join(", ")}) VALUES (${spalten.map(() => "?").join(", ")})`, params };
}

const gleich = <T extends object>(x: T, y: T) => (Object.keys(x) as (keyof T)[]).every((k) => x[k] === y[k]);

/**
 * Die gemerkten Zeilen, wenn sie noch unverändert in der Datenbank stehen. Hat „Rückgängig“ das
 * Speichern der Karte schon zurückgenommen, fehlen sie alle (eine Änderung ist eine Transaktion):
 * dann gibt es nichts zu ersetzen.
 */
async function nochDa(g: Gemerkt): Promise<{ wertstand: WertstandZeile | null; buchungen: BuchungZeile[]; ziel: BuchungZeile | null }> {
  const w = await wertstaendeTabelle.alle({ wo: { id: g.wertstand.id } });
  if (!w.length || !gleich(w[0], g.wertstand)) return { wertstand: null, buchungen: [], ziel: null };
  return nochDaPruefen(g, w[0]);
}

async function nochDaPruefen(g: Gemerkt, w: WertstandZeile) {
  const alleBuchungen = [...g.buchungen, ...(g.ziel ? [g.ziel] : [])];
  const da = await Promise.all(alleBuchungen.map((b) => buchungenTabelle.alle({ wo: { id: b.id } })));
  if (da.some((z, i) => !z.length || !gleich(z[0], alleBuchungen[i]))) {
    throw new Error("Die Buchungen dieser Anlage wurden inzwischen geändert. Bitte schließ den Assistenten und öffne ihn neu.");
  }
  return { wertstand: w, buchungen: g.buchungen, ziel: g.ziel };
}

/**
 * Speichert eine Karte als eine Änderung: alte Zeilen dieser Karte (bei einer Korrektur) raus, die
 * Angaben der Anlage auf den Stand vor dem Lauf und dann auf die neuen, neue Zeilen rein.
 * „Rückgängig“ stellt den Stand vor diesem Speichern wieder her.
 */
export async function karteSpeichern(a: AnlageDaten, art: KartenArt, eingabe: KartenEingabe, r: KartenErgebnis): Promise<void> {
  const id = a.position.id;
  let index = { wertstand: 0, buchungen: [] as number[], ziel: null as number | null };
  let positionVorher: PositionFelder | null = null;
  let ersetzt: Gemerkt | null = null;

  const ergebnisse = await aendern(async () => {
    // Die neueste Fassung, deren Zeilen noch da sind (ältere hat „Rückgängig“ ggf. zurückgeholt)
    let g = gedaechtnis.get(id) ?? null;
    let alt: Awaited<ReturnType<typeof nochDa>> = { wertstand: null, buchungen: [], ziel: null };
    while (g) {
      alt = await nochDa(g);
      if (alt.wertstand) break;
      g = g.vorher;
    }
    ersetzt = g;
    const aktuell = await positionenTabelle.nachId(id);
    if (!aktuell) throw new Error(`Anlage ${id} nicht gefunden`);

    // Genauer Weg: auch mit Käufen und Verkäufen aus der Liste darf nie mehr verkauft sein als vorhanden (KAN-298)
    if (aktuell.erfassung === "genau") {
      const eigene = new Set(alt.buchungen.map((b) => b.id));
      const andere = (await buchungenTabelle.alle({ wo: { position_id: id } })).filter((b) => !eigene.has(b.id));
      const f = bestandsfehler([...andere, ...r.buchungen]);
      if (f) throw new Error(bestandsMeldung(a.typ.eingabeart, f));
    }

    const befehle: Befehl[] = [];
    const rueckgaengigAlt: Befehl[] = [];
    if (alt.wertstand) {
      befehle.push({ sql: "DELETE FROM wertstand WHERE id = ?", params: [alt.wertstand.id] });
      rueckgaengigAlt.push(wertstandEinfuegen(id, alt.wertstand, alt.wertstand.id));
    }
    for (const b of [...alt.buchungen, ...(alt.ziel ? [alt.ziel] : [])]) {
      befehle.push({ sql: "DELETE FROM buchung WHERE id = ?", params: [b.id] });
      rueckgaengigAlt.push(buchungEinfuegen(b.position_id, b, b.id));
    }

    // Angaben der Anlage: zuerst die vom Stand vor dem Lauf, darüber die neuen
    // Stand vor dem Lauf für jedes Feld, das eine Fassung ändert: Felder, die noch keine Fassung
    // geändert hat, stehen in `aktuell` noch auf ihrem alten Wert (KAN-297).
    const gemerkteFelder: PositionFelder = gedaechtnis.get(id)?.positionVorher ?? {};
    const neueFelder = Object.keys(r.position ?? {}).filter((k) => !(k in gemerkteFelder)) as (keyof PositionFelder)[];
    const zusammen = { ...Object.fromEntries(neueFelder.map((k) => [k, aktuell[k]])), ...gemerkteFelder } as PositionFelder;
    positionVorher = Object.keys(zusammen).length ? zusammen : null;
    const felder: PositionFelder = { ...(positionVorher ?? {}), ...(r.position ?? {}) };
    const feldNamen = Object.keys(felder) as (keyof PositionFelder)[];
    let rueckgaengigFelder: Befehl[] = [];
    if (feldNamen.length) {
      befehle.push(positionenTabelle.aendern(id, felder));
      const vorher = Object.fromEntries(feldNamen.map((k) => [k, aktuell[k]])) as PositionFelder;
      rueckgaengigFelder = [positionenTabelle.aendern(id, vorher)];
    }

    index = { wertstand: befehle.length, buchungen: [], ziel: null };
    befehle.push(wertstandEinfuegen(id, r.wertstand));
    for (const b of r.buchungen) {
      index.buchungen.push(befehle.length);
      befehle.push(buchungEinfuegen(id, b));
    }
    if (r.ziel) {
      index.ziel = befehle.length;
      befehle.push(buchungEinfuegen(r.ziel.position_id, r.ziel.buchung));
    }

    const neueIdx = [index.wertstand, ...index.buchungen, ...(index.ziel === null ? [] : [index.ziel])];
    return {
      beschreibung: `Werte von „${a.position.name}“ aktualisiert`,
      befehle,
      rueckgaengig: (e) => [
        { sql: "DELETE FROM wertstand WHERE id = ?", params: [e[index.wertstand].letzte_id] },
        ...neueIdx.slice(1).map((i) => ({ sql: "DELETE FROM buchung WHERE id = ?", params: [e[i].letzte_id] })),
        ...rueckgaengigFelder,
        ...rueckgaengigAlt,
      ],
    };
  });

  gedaechtnis.set(id, {
    art,
    eingabe,
    wertstand: { ...r.wertstand, id: ergebnisse[index.wertstand].letzte_id, position_id: id },
    // So, wie die Zeilen beim nächsten Laden aussehen (neue Buchungen liegen nie im Papierkorb)
    buchungen: r.buchungen.map((b, i) => ({ ...b, id: ergebnisse[index.buchungen[i]].letzte_id, position_id: id, im_papierkorb: false })),
    ziel:
      r.ziel && index.ziel !== null
        ? { ...r.ziel.buchung, id: ergebnisse[index.ziel].letzte_id, position_id: r.ziel.position_id, im_papierkorb: false }
        : null,
    positionVorher,
    vorher: ersetzt,
  });
}

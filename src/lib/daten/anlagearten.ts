// Anlagearten verwalten (KAN-25): Klassen, Typen und Felder anlegen, ändern, sortieren, entfernen.
// Jede Funktion liefert eine Änderung für `aendern(…)` (sofort gespeichert, mit Rückgängig).
// Was erst gelesen werden muss (z. B. welche Positionen betroffen sind), ist eine Funktion: `aendern`
// ruft sie in der Warteschlange auf, damit sie den Stand nach allen vorherigen Änderungen sieht.
// Gelöscht wird nichts außer beim Rückgängigmachen einer Neuanlage; Entfernen heißt Papierkorb.
import { type Befehl, db, type Param } from "../db";
import type { Eingabeart } from "../rechnen/wert";
import type { FeldVorlage } from "../vorlagen";
import type { Aenderung } from "./aenderungen";
import { bearbeiten, neuAnlegen, papierkorb } from "./aenderungen";
import { schreib } from "./spalten";
import {
  type Feldart,
  type FeldDefinition,
  feldDefinitionen,
  type Klasse,
  klassen,
  schemata,
  type Typ,
  toepfe,
  typen,
} from "./tabellen";

const fragezeichen = (n: number) => Array.from({ length: n }, () => "?").join(", ");

// ---------------------------------------------------------------- Reihenfolge

/**
 * Verschiebt den Eintrag an `index` um eine Stelle nach oben (−1) oder unten (+1). Danach ist die
 * Reihenfolge lückenlos 0, 1, 2, …; geschrieben wird nur, was sich ändert. null am Rand.
 */
export function reihenfolgeVerschieben<T extends { id: number; reihenfolge: number }>(
  tab: { aendern(id: number, aenderung: { reihenfolge: number }): Befehl },
  liste: readonly T[],
  index: number,
  richtung: -1 | 1,
  beschreibung: string,
): Aenderung | null {
  const ziel = index + richtung;
  if (index < 0 || index >= liste.length || ziel < 0 || ziel >= liste.length) return null;
  const neu = [...liste];
  [neu[index], neu[ziel]] = [neu[ziel], neu[index]];
  const befehle: Befehl[] = [];
  const rueckgaengig: Befehl[] = [];
  neu.forEach((e, i) => {
    if (e.reihenfolge === i) return;
    befehle.push(tab.aendern(e.id, { reihenfolge: i }));
    rueckgaengig.push(tab.aendern(e.id, { reihenfolge: e.reihenfolge }));
  });
  return { beschreibung, befehle, rueckgaengig };
}

/**
 * Wie `reihenfolgeVerschieben`, liest die Liste aber erst in der Warteschlange: zwei schnelle Klicks
 * hintereinander rechnen so jeweils mit dem gespeicherten Stand (KAN-294). Am Rand: keine Änderung.
 */
export function verschieben<T extends { id: number; reihenfolge: number }>(
  tab: { aendern(id: number, aenderung: { reihenfolge: number }): Befehl },
  laden: () => Promise<readonly T[]>,
  id: number,
  richtung: -1 | 1,
  beschreibung: string,
) {
  return async (): Promise<Aenderung> => {
    const liste = await laden();
    const index = liste.findIndex((e) => e.id === id);
    return reihenfolgeVerschieben(tab, liste, index, richtung, beschreibung) ?? { beschreibung, befehle: [], rueckgaengig: [] };
  };
}

/** Nächste freie Reihenfolge am Ende einer Liste. */
export const ansEnde = (liste: readonly { reihenfolge: number }[]) =>
  liste.reduce((max, e) => Math.max(max, e.reihenfolge + 1), 0);

// ---------------------------------------------------------------- Positionen je Typ

export interface PositionenZahl {
  /** nicht im Papierkorb */
  aktiv: number;
  /** auch im Papierkorb: auch sie haben eine Historie */
  alle: number;
}

export async function positionenJeTyp(): Promise<Map<number, PositionenZahl>> {
  const zeilen = await db.abfrage<{ typ_id: number; alle: number; aktiv: number }>(
    "SELECT typ_id, COUNT(*) AS alle, SUM(CASE WHEN im_papierkorb = 0 THEN 1 ELSE 0 END) AS aktiv FROM position GROUP BY typ_id",
  );
  return new Map(zeilen.map((z) => [z.typ_id, { aktiv: z.aktiv, alle: z.alle }]));
}

async function aktivePositionen(typIds: readonly number[]): Promise<{ id: number; typ_id: number }[]> {
  if (!typIds.length) return [];
  return db.abfrage<{ id: number; typ_id: number }>(
    `SELECT id, typ_id FROM position WHERE im_papierkorb = 0 AND typ_id IN (${fragezeichen(typIds.length)}) ORDER BY id`,
    [...typIds],
  );
}

function setzeFuer(tabelle: string, spalte: string, wert: Param, ids: readonly number[]): Befehl[] {
  if (!ids.length) return [];
  return [{ sql: `UPDATE ${tabelle} SET ${spalte} = ? WHERE id IN (${fragezeichen(ids.length)})`, params: [wert, ...ids] }];
}

// ---------------------------------------------------------------- Klassen (KAN-40)

export interface NeueKlasse {
  name: string;
  farbe: string;
  zaehlt_als: Klasse["zaehlt_als"];
  /** vorhandener Topf, ein neuer mit diesem Namen oder keiner (zählt nicht beim Rebalancing) */
  topf: number | { neu: string } | null;
  reihenfolge: number;
}

export function klasseAnlegen(k: NeueKlasse): Aenderung {
  const beschreibung = `Klasse „${k.name}“ angelegt`;
  if (k.topf === null || typeof k.topf === "number") {
    return neuAnlegen(klassen, { name: k.name, farbe: k.farbe, reihenfolge: k.reihenfolge, topf_id: k.topf, zaehlt_als: k.zaehlt_als }, beschreibung);
  }
  // Neuer Topf und Klasse in einer Transaktion; die Klasse bekommt die id des gerade angelegten Topfs.
  const topf = toepfe.anlegen({ name: k.topf.neu, ziel_prozent: "0", toleranz_prozent: "3", reihenfolge: k.reihenfolge });
  const s = schemata.klasse;
  return {
    beschreibung,
    befehle: [
      topf,
      {
        sql: "INSERT INTO klasse (name, farbe, reihenfolge, topf_id, zaehlt_als) VALUES (?, ?, ?, last_insert_rowid(), ?)",
        params: [
          schreib(s.name, k.name, "klasse.name"),
          schreib(s.farbe, k.farbe, "klasse.farbe"),
          schreib(s.reihenfolge, k.reihenfolge, "klasse.reihenfolge"),
          schreib(s.zaehlt_als, k.zaehlt_als, "klasse.zaehlt_als"),
        ],
      },
    ],
    rueckgaengig: (e) => [
      { sql: "DELETE FROM klasse WHERE id = ?", params: [e[1].letzte_id] },
      { sql: "DELETE FROM topf WHERE id = ?", params: [e[0].letzte_id] },
    ],
  };
}

export function klasseBearbeiten(id: number, aenderung: Partial<Omit<Klasse, "id" | "im_papierkorb">>, beschreibung: string) {
  return bearbeiten(klassen, id, aenderung, beschreibung);
}

/**
 * Klasse entfernen. Hat sie Anlagen, muss vorher gefragt werden, wohin: ihre Typen wandern in eine
 * andere Klasse, oder die Anlagen kommen mit in den Papierkorb (die Typen bleiben an der Klasse
 * und kommen mit ihr zurück).
 */
export function klasseEntfernen(klasse: Pick<Klasse, "id" | "name">, ziel: { klasse_id: number } | "papierkorb") {
  return async (): Promise<Aenderung> => {
    const typIds = (await typen.alle({ wo: { klasse_id: klasse.id } })).map((t) => t.id);
    const befehle: Befehl[] = [];
    const rueckgaengig: Befehl[] = [];
    let beschreibung = `Klasse „${klasse.name}“ entfernt`;
    if (ziel === "papierkorb") {
      const ids = (await aktivePositionen(typIds)).map((p) => p.id);
      befehle.push(...setzeFuer("position", "im_papierkorb", 1, ids));
      rueckgaengig.push(...setzeFuer("position", "im_papierkorb", 0, ids));
      if (ids.length) beschreibung += ` (mit ${ids.length} Anlage${ids.length === 1 ? "" : "n"})`;
    } else {
      if (ziel.klasse_id === klasse.id) throw new Error("Die Typen können nicht in dieselbe Klasse wandern.");
      befehle.push(...setzeFuer("typ", "klasse_id", ziel.klasse_id, typIds));
      rueckgaengig.push(...setzeFuer("typ", "klasse_id", klasse.id, typIds));
    }
    const p = papierkorb(klassen, klasse.id, true, beschreibung);
    return { beschreibung, befehle: [...befehle, ...p.befehle], rueckgaengig: [...(p.rueckgaengig as Befehl[]), ...rueckgaengig] };
  };
}

// ---------------------------------------------------------------- Typen (KAN-41)

export interface NeuerTyp {
  klasse_id: number;
  name: string;
  eingabeart: Eingabeart;
  vorlage: string | null;
  /** die angehakten Felder der Vorlage */
  felder: readonly FeldVorlage[];
  reihenfolge: number;
}

export function typAnlegen(t: NeuerTyp): Aenderung {
  const typ = typen.anlegen({ klasse_id: t.klasse_id, name: t.name, eingabeart: t.eingabeart, vorlage: t.vorlage, reihenfolge: t.reihenfolge });
  const s = schemata.feld_definition;
  // Die Felder folgen in derselben Transaktion direkt auf den Typ: er hat die größte id.
  const felder = t.felder.map((f, i) => ({
    sql:
      "INSERT INTO feld_definition (typ_id, schluessel, name, feldart, auswahlwerte, in_tabelle_zeigen, reihenfolge) " +
      "VALUES ((SELECT MAX(id) FROM typ), ?, ?, ?, ?, ?, ?)",
    params: [
      schreib(s.schluessel, f.schluessel, "feld_definition.schluessel"),
      schreib(s.name, f.name, "feld_definition.name"),
      schreib(s.feldart, f.feldart, "feld_definition.feldart"),
      schreib(s.auswahlwerte, f.auswahlwerte ?? null, "feld_definition.auswahlwerte"),
      schreib(s.in_tabelle_zeigen, f.in_tabelle_zeigen, "feld_definition.in_tabelle_zeigen"),
      i,
    ],
  }));
  return {
    beschreibung: `Typ „${t.name}“ angelegt`,
    befehle: [typ, ...felder],
    rueckgaengig: (e) => [
      { sql: "DELETE FROM feld_definition WHERE typ_id = ?", params: [e[0].letzte_id] },
      { sql: "DELETE FROM typ WHERE id = ?", params: [e[0].letzte_id] },
    ],
  };
}

/** Typ ändern (Name, Klasse, …). Die Eingabeart bleibt fest, sobald es Anlagen gibt (auch im Papierkorb). */
export function typBearbeiten(typ: Pick<Typ, "id" | "eingabeart">, aenderung: Partial<Omit<Typ, "id" | "im_papierkorb">>, beschreibung: string) {
  const weiter = bearbeiten(typen, typ.id, aenderung, beschreibung);
  return async (): Promise<Aenderung> => {
    if (aenderung.eingabeart !== undefined && aenderung.eingabeart !== typ.eingabeart) {
      const zahl = (await positionenJeTyp()).get(typ.id);
      if (zahl && zahl.alle > 0) throw new Error(EINGABEART_FEST);
    }
    return weiter();
  };
}

export const EINGABEART_FEST =
  "Die Eingabeart lässt sich nicht mehr ändern, weil es schon Anlagen dieses Typs gibt (auch im Papierkorb). Sonst ließe sich ihr Verlauf nicht mehr rechnen. " +
  "Brauchst du eine andere Eingabeart, leg einen neuen Typ an und erfasse die Anlagen dort neu.";

// ---------------------------------------------------------------- Feldwerte beim Verschieben (KAN-294)

type FeldKurz = Pick<FeldDefinition, "id" | "name" | "schluessel" | "feldart">;

/**
 * Welches Feld des Ziel-Typs passt zu welchem Feld des alten Typs: gleicher Schlüssel (Vorlage) oder
 * gleicher Name, und immer dieselbe Feldart (sonst wären die Werte ungültig).
 */
export function feldZuordnung(quelle: readonly FeldKurz[], ziel: readonly FeldKurz[]) {
  const gleich = (a: string, b: string) => a.trim().toLocaleLowerCase("de") === b.trim().toLocaleLowerCase("de");
  const nach = new Map<number, number>();
  const vergeben = new Set<number>();
  // Erst alle Schlüssel-Treffer, dann die Namen: ein Namens-Treffer nimmt keinem Schlüssel-Treffer das Feld weg.
  const runde = (passt: (f: FeldKurz, x: FeldKurz) => boolean) => {
    for (const f of quelle) {
      if (nach.has(f.id)) continue;
      const z = ziel.find((x) => !vergeben.has(x.id) && x.feldart === f.feldart && passt(f, x));
      if (z) {
        vergeben.add(z.id);
        nach.set(f.id, z.id);
      }
    }
  };
  runde((f, x) => f.schluessel !== null && x.schluessel === f.schluessel);
  runde((f, x) => gleich(x.name, f.name));
  return {
    paare: quelle.filter((f) => nach.has(f.id)).map((f) => ({ von: f.id, nach: nach.get(f.id)! })),
    ohneGegenstueck: quelle.filter((f) => !nach.has(f.id)),
  };
}

/**
 * Typ entfernen. Hat er Anlagen, muss vorher gefragt werden, wohin: in einen anderen Typ mit
 * derselben Eingabeart (sonst ließe sich ihre Historie nicht mehr rechnen) oder in den Papierkorb.
 */
export function typEntfernen(typ: Pick<Typ, "id" | "name" | "eingabeart">, ziel: Pick<Typ, "id" | "eingabeart"> | "papierkorb") {
  return async (): Promise<Aenderung> => {
    const ids = (await aktivePositionen([typ.id])).map((p) => p.id);
    const befehle: Befehl[] = [];
    const rueckgaengig: Befehl[] = [];
    let beschreibung = `Typ „${typ.name}“ entfernt`;
    if (ziel === "papierkorb") {
      befehle.push(...setzeFuer("position", "im_papierkorb", 1, ids));
      rueckgaengig.push(...setzeFuer("position", "im_papierkorb", 0, ids));
      if (ids.length) beschreibung += ` (mit ${ids.length} Anlage${ids.length === 1 ? "" : "n"})`;
    } else {
      if (ziel.id === typ.id) throw new Error("Die Anlagen können nicht in denselben Typ wandern.");
      if (ziel.eingabeart !== typ.eingabeart) throw new Error("Die Anlagen können nur in einen Typ mit derselben Eingabeart wandern.");
      befehle.push(...setzeFuer("position", "typ_id", ziel.id, ids));
      rueckgaengig.push(...setzeFuer("position", "typ_id", typ.id, ids));
      // Feldwerte auf die passenden Felder des Ziel-Typs umhängen, damit sie sichtbar bleiben (KAN-294).
      // Werte ohne passendes Feld bleiben, wo sie sind; der Dialog sagt das vorher.
      if (ids.length) {
        const [quelle, zielFelder] = await Promise.all([
          feldDefinitionen.alle({ wo: { typ_id: typ.id } }),
          feldDefinitionen.alle({ wo: { typ_id: ziel.id } }),
        ]);
        const { paare } = feldZuordnung(quelle, zielFelder);
        if (paare.length) {
          const feldIds = paare.flatMap((p) => [p.von, p.nach]);
          const werte = await db.abfrage<{ position_id: number; feld_id: number }>(
            `SELECT position_id, feld_id FROM feld_wert WHERE position_id IN (${fragezeichen(ids.length)}) AND feld_id IN (${fragezeichen(feldIds.length)})`,
            [...ids, ...feldIds],
          );
          const hat = (pos: number, feld: number) => werte.some((w) => w.position_id === pos && w.feld_id === feld);
          for (const { von, nach } of paare) {
            for (const pos of ids) {
              // Hat die Anlage schon einen Wert im Zielfeld (war sie früher dieses Typs), bleibt der.
              if (!hat(pos, von) || hat(pos, nach)) continue;
              befehle.push({ sql: "UPDATE feld_wert SET feld_id = ? WHERE position_id = ? AND feld_id = ?", params: [nach, pos, von] });
              rueckgaengig.push({ sql: "UPDATE feld_wert SET feld_id = ? WHERE position_id = ? AND feld_id = ?", params: [von, pos, nach] });
            }
          }
        }
      }
    }
    const p = papierkorb(typen, typ.id, true, beschreibung);
    return { beschreibung, befehle: [...befehle, ...p.befehle], rueckgaengig: [...(p.rueckgaengig as Befehl[]), ...rueckgaengig] };
  };
}

// ---------------------------------------------------------------- Felder (KAN-42)

export interface NeuesFeld {
  typ_id: number;
  name: string;
  feldart: Feldart;
  auswahlwerte: string[] | null;
  in_tabelle_zeigen: boolean;
  reihenfolge: number;
}

export function feldAnlegen(f: NeuesFeld): Aenderung {
  if (f.feldart === "auswahl" && (!f.auswahlwerte || f.auswahlwerte.length < 2))
    throw new Error("Eine Auswahlliste braucht mindestens zwei Werte.");
  return neuAnlegen(
    feldDefinitionen,
    { ...f, schluessel: null, auswahlwerte: f.feldart === "auswahl" ? f.auswahlwerte : null },
    `Feld „${f.name}“ angelegt`,
  );
}

export function feldBearbeiten(id: number, aenderung: Partial<Pick<FeldDefinition, "name" | "auswahlwerte" | "in_tabelle_zeigen">>, beschreibung: string) {
  return bearbeiten(feldDefinitionen, id, aenderung, beschreibung);
}

/** Ein entferntes Feld verschwindet aus der Anzeige; seine Werte bleiben und kommen mit ihm zurück. */
export function feldEntfernen(feld: Pick<FeldDefinition, "id" | "name">): Aenderung {
  return papierkorb(feldDefinitionen, feld.id, true, `Feld „${feld.name}“ entfernt`);
}

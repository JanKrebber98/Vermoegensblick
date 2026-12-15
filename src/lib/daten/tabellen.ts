// Typen und Lese-/Schreibfunktionen je Tabelle. Feldnamen wie in der Datenbank (und im Rechenkern).
//
// Lesen führt sofort eine Abfrage aus. Schreiben liefert nur einen `Befehl`: was zusammengehört
// (z. B. Wertstand + Buchung), geht gemeinsam an `speichern` und läuft dort als eine Transaktion.
// Einträge im Papierkorb werden beim Lesen ausgefiltert, außer bei `mitPapierkorb: true`.
import { type Befehl, db, type Ergebnis, type Param, type Quelle, type Zeile } from "../db";
import { type Buchung, BUCHUNGSARTEN } from "../rechnen/einstand";
import { type Eingabeart, EINGABEARTEN, type Wertstand } from "../rechnen/wert";
import { lies, schreib, type Spalte, spalte } from "./spalten";

// ---------------------------------------------------------------- Typen

// Erlaubte Werte: eine Quelle für Typ und Spaltenprüfung (KAN-290)
export const ZAEHLT_ALS = ["vermoegen", "schuld"] as const;
export const FELDARTEN = ["text", "zahl", "betrag", "prozent", "datum", "auswahl", "ja_nein"] as const;
export const ERFASSUNGEN = ["einfach", "genau"] as const;
export const ERTRAGSARTEN = ["dividende", "zinsen", "miete", "ausschuettung", "sonstiges"] as const;

export interface Profil {
  id: number;
  name: string;
  reihenfolge: number;
}

export interface Konto {
  id: number;
  profil_id: number;
  bank: string;
  name: string;
  reihenfolge: number;
  notiz: string | null;
  im_papierkorb: boolean;
}

export interface Topf {
  id: number;
  name: string;
  /** Prozent als Dezimaltext, z. B. „60“ */
  ziel_prozent: string;
  toleranz_prozent: string;
  reihenfolge: number;
}

export interface Klasse {
  id: number;
  name: string;
  farbe: string;
  reihenfolge: number;
  topf_id: number | null;
  zaehlt_als: (typeof ZAEHLT_ALS)[number];
  im_papierkorb: boolean;
}

export interface Typ {
  id: number;
  klasse_id: number;
  name: string;
  eingabeart: Eingabeart;
  vorlage: string | null;
  reihenfolge: number;
  im_papierkorb: boolean;
}

export type Feldart = (typeof FELDARTEN)[number];

export interface FeldDefinition {
  id: number;
  typ_id: number;
  /** fester Schlüssel für Auswertungen, z. B. „ter“ */
  schluessel: string | null;
  name: string;
  feldart: Feldart;
  /** bei Feldart „auswahl“ */
  auswahlwerte: string[] | null;
  in_tabelle_zeigen: boolean;
  reihenfolge: number;
  im_papierkorb: boolean;
}

export interface Position {
  id: number;
  konto_id: number;
  typ_id: number;
  name: string;
  isin: string | null;
  waehrung: string;
  erfassung: (typeof ERFASSUNGEN)[number];
  /** Prozent als Dezimaltext */
  zinssatz: string | null;
  beginn: string | null;
  faellig_am: string | null;
  notiz: string | null;
  reihenfolge: number;
  im_papierkorb: boolean;
  /** ISO-Datum, an dem die Anlage endete (z. B. Festgeld ausgezahlt); sonst null (KAN-46) */
  beendet_am: string | null;
}

export interface FeldWert {
  position_id: number;
  feld_id: number;
  wert: string | null;
}

export interface WertstandZeile extends Wertstand {
  id: number;
  position_id: number;
}

export interface BuchungZeile extends Buchung {
  id: number;
  position_id: number;
  /** Entfernte Buchungen zählen nicht mehr (KAN-30, Migration 0005) */
  im_papierkorb: boolean;
}

export interface Ertrag {
  id: number;
  position_id: number;
  datum: string;
  art: (typeof ERTRAGSARTEN)[number];
  /** Cent, brutto */
  betrag: number;
  steuer: number;
}

// ---------------------------------------------------------------- Spalten je Tabelle

/** Spalten einer Tabelle; `__zeile` trägt nur den Objekttyp, damit `ausZeile` ihn ohne Angabe kennt. */
export type Schema<T> = { readonly [K in keyof T]-?: Spalte } & { readonly __zeile?: T };
const schema = <T>(spalten: { readonly [K in keyof T]-?: Spalte }): Schema<T> => spalten as Schema<T>;

const PROZENT = 4;
const STUECK = 6;
const KURS = 4;
const UMRECHNUNG = 8;

export const schemata = {
  profil: schema<Profil>({ id: spalte.id(), name: spalte.text(), reihenfolge: spalte.ganzzahl() }),
  konto: schema<Konto>({
    id: spalte.id(),
    profil_id: spalte.ganzzahl(),
    bank: spalte.text(),
    name: spalte.text(),
    reihenfolge: spalte.ganzzahl(),
    notiz: spalte.text(true),
    im_papierkorb: spalte.jaNein(),
  }),
  topf: schema<Topf>({
    id: spalte.id(),
    name: spalte.text(),
    ziel_prozent: spalte.dezimal(PROZENT, { nichtNegativ: true }),
    toleranz_prozent: spalte.dezimal(PROZENT, { nichtNegativ: true }),
    reihenfolge: spalte.ganzzahl(),
  }),
  klasse: schema<Klasse>({
    id: spalte.id(),
    name: spalte.text(),
    farbe: spalte.text(),
    reihenfolge: spalte.ganzzahl(),
    topf_id: spalte.ganzzahl(true),
    zaehlt_als: spalte.auswahl(...ZAEHLT_ALS),
    im_papierkorb: spalte.jaNein(),
  }),
  typ: schema<Typ>({
    id: spalte.id(),
    klasse_id: spalte.ganzzahl(),
    name: spalte.text(),
    eingabeart: spalte.auswahl(...EINGABEARTEN),
    vorlage: spalte.text(true),
    reihenfolge: spalte.ganzzahl(),
    im_papierkorb: spalte.jaNein(),
  }),
  feld_definition: schema<FeldDefinition>({
    id: spalte.id(),
    typ_id: spalte.ganzzahl(),
    schluessel: spalte.text(true),
    name: spalte.text(),
    feldart: spalte.auswahl(...FELDARTEN),
    auswahlwerte: spalte.liste(true),
    in_tabelle_zeigen: spalte.jaNein(),
    reihenfolge: spalte.ganzzahl(),
    im_papierkorb: spalte.jaNein(),
  }),
  position: schema<Position>({
    id: spalte.id(),
    konto_id: spalte.ganzzahl(),
    typ_id: spalte.ganzzahl(),
    name: spalte.text(),
    isin: spalte.text(true),
    waehrung: spalte.text(),
    erfassung: spalte.auswahl(...ERFASSUNGEN),
    // negativer Zins ist möglich
    zinssatz: spalte.dezimal(PROZENT, { leer: true }),
    beginn: spalte.datum(true),
    faellig_am: spalte.datum(true),
    notiz: spalte.text(true),
    reihenfolge: spalte.ganzzahl(),
    im_papierkorb: spalte.jaNein(),
    beendet_am: spalte.datum(true),
  }),
  feld_wert: schema<FeldWert>({
    position_id: spalte.ganzzahl(),
    feld_id: spalte.ganzzahl(),
    wert: spalte.text(true),
  }),
  wertstand: schema<WertstandZeile>({
    id: spalte.id(),
    position_id: spalte.ganzzahl(),
    datum: spalte.datum(),
    stueckzahl: spalte.dezimal(STUECK, { leer: true, nichtNegativ: true }),
    kurs: spalte.dezimal(KURS, { leer: true, nichtNegativ: true }),
    betrag: spalte.cent({ leer: true }),
    umrechnungskurs: spalte.dezimal(UMRECHNUNG, { leer: true, nichtNegativ: true }),
  }),
  buchung: schema<BuchungZeile>({
    id: spalte.id(),
    position_id: spalte.ganzzahl(),
    datum: spalte.datum(),
    art: spalte.auswahl(...BUCHUNGSARTEN),
    stueckzahl: spalte.dezimal(STUECK, { leer: true, nichtNegativ: true }),
    betrag: spalte.cent({ nichtNegativ: true }),
    im_papierkorb: spalte.jaNein(),
  }),
  ertrag: schema<Ertrag>({
    id: spalte.id(),
    position_id: spalte.ganzzahl(),
    datum: spalte.datum(),
    art: spalte.auswahl(...ERTRAGSARTEN),
    betrag: spalte.cent({ nichtNegativ: true }),
    steuer: spalte.cent({ nichtNegativ: true }),
  }),
};

// ---------------------------------------------------------------- Umwandlung Zeile ↔ Objekt

export function ausZeile<T>(tabelle: string, schema: Schema<T>, zeile: Zeile): T {
  const spalten = schema as unknown as Record<string, Spalte>;
  const objekt: Record<string, unknown> = {};
  for (const name of Object.keys(spalten)) {
    objekt[name] = lies(spalten[name], zeile[name], `${tabelle}.${name}`);
  }
  return objekt as T;
}

/** Spalte zu einem Namen; nur eigene Schlüssel, damit z. B. „toString“ keine Spalte ist (KAN-290). */
function spalteZu<T>(tabelle: string, schema: Schema<T>, name: string): Spalte {
  if (!Object.prototype.hasOwnProperty.call(schema, name)) throw new Error(`${tabelle}: unbekannte Spalte ${name}`);
  return (schema as unknown as Record<string, Spalte>)[name];
}

/** Spalten und Parameter für die angegebenen Felder; unbekannte Felder sind ein Fehler. */
function zuParams<T>(tabelle: string, schema: Schema<T>, werte: Partial<T>): { spalten: string[]; params: Param[] } {
  const spalten: string[] = [];
  const params: Param[] = [];
  for (const [name, wert] of Object.entries(werte)) {
    const s = spalteZu(tabelle, schema, name);
    if (s.art === "id") throw new Error(`${tabelle}.${name}: die id wird nicht geschrieben`);
    if (wert === undefined) continue;
    spalten.push(name);
    params.push(schreib(s, wert, `${tabelle}.${name}`));
  }
  return { spalten, params };
}

// ---------------------------------------------------------------- Tabellen mit id

type Neu<T> = Omit<T, "id" | "im_papierkorb">;
type Aenderung<T> = Partial<Omit<T, "id">>;

interface Lesen<T> {
  /** Filter: Spalte = Wert, z. B. `{ position_id: 5 }` */
  wo?: Partial<T>;
  mitPapierkorb?: boolean;
}

function tabelle<T extends { id: number }>(name: string, schema: Schema<T>, ordnung: string, papierkorb: boolean) {
  const spaltenListe = Object.keys(schema).join(", ");

  function abfrageBefehl({ wo = {}, mitPapierkorb = false }: Lesen<T> = {}): Befehl {
    // Filter: Wert als Parameter, leer als IS NULL; auch nach id (KAN-290)
    const bedingungen: string[] = [];
    const params: Param[] = [];
    for (const [spaltenname, wert] of Object.entries(wo)) {
      if (wert === undefined) continue;
      const s = spalteZu(name, schema, spaltenname);
      if (wert === null) {
        bedingungen.push(`${spaltenname} IS NULL`);
        continue;
      }
      bedingungen.push(`${spaltenname} = ?`);
      params.push(schreib(s, wert, `${name}.${spaltenname}`));
    }
    if (papierkorb && !mitPapierkorb) bedingungen.push("im_papierkorb = 0");
    const where = bedingungen.length ? ` WHERE ${bedingungen.join(" AND ")}` : "";
    return { sql: `SELECT ${spaltenListe} FROM ${name}${where} ORDER BY ${ordnung}`, params };
  }

  return {
    /** Tabellenname, z. B. für Rückgängig einer Neuanlage */
    tabelle: name,
    abfrageBefehl,
    /** `quelle`: woanders lesen, z. B. aus einer Sicherung (KAN-69) */
    async alle(lesen: Lesen<T> = {}, quelle: Quelle = db.abfrage): Promise<T[]> {
      const b = abfrageBefehl(lesen);
      const zeilen = await quelle(b.sql, b.params);
      return zeilen.map((z) => ausZeile(name, schema, z));
    },
    /** Liest auch Einträge im Papierkorb (z. B. zum Zurückholen). */
    async nachId(id: number): Promise<T | null> {
      const zeilen = await db.abfrage(`SELECT ${spaltenListe} FROM ${name} WHERE id = ?`, [id]);
      return zeilen.length ? ausZeile(name, schema, zeilen[0]) : null;
    },
    anlegen(werte: Neu<T>): Befehl {
      const { spalten, params } = zuParams(name, schema, werte as Partial<T>);
      return { sql: `INSERT INTO ${name} (${spalten.join(", ")}) VALUES (${spalten.map(() => "?").join(", ")})`, params };
    },
    aendern(id: number, aenderung: Aenderung<T>): Befehl {
      const { spalten, params } = zuParams(name, schema, aenderung as Partial<T>);
      if (!spalten.length) throw new Error(`${name}: keine Änderung angegeben`);
      return { sql: `UPDATE ${name} SET ${spalten.map((s) => `${s} = ?`).join(", ")} WHERE id = ?`, params: [...params, id] };
    },
  };
}

function mitPapierkorb<T extends { id: number; im_papierkorb: boolean }>(name: string, schema: Schema<T>, ordnung: string) {
  return {
    ...tabelle(name, schema, ordnung, true),
    /** In den Papierkorb legen (`ja = false`: zurückholen). Gelöscht wird nichts. */
    inPapierkorb(id: number, ja = true): Befehl {
      return { sql: `UPDATE ${name} SET im_papierkorb = ? WHERE id = ?`, params: [ja ? 1 : 0, id] };
    },
  };
}

function ohnePapierkorb<T extends { id: number }>(name: string, schema: Schema<T>, ordnung: string) {
  return {
    ...tabelle(name, schema, ordnung, false),
    /** Endgültig entfernen, z. B. einen falsch erfassten Wertstand. */
    entfernen(id: number): Befehl {
      return { sql: `DELETE FROM ${name} WHERE id = ?`, params: [id] };
    },
  };
}

export const profile = ohnePapierkorb<Profil>("profil", schemata.profil, "reihenfolge, id");
export const konten = mitPapierkorb<Konto>("konto", schemata.konto, "reihenfolge, id");
export const toepfe = ohnePapierkorb<Topf>("topf", schemata.topf, "reihenfolge, id");
export const klassen = mitPapierkorb<Klasse>("klasse", schemata.klasse, "reihenfolge, id");
export const typen = mitPapierkorb<Typ>("typ", schemata.typ, "reihenfolge, id");
export const feldDefinitionen = mitPapierkorb<FeldDefinition>("feld_definition", schemata.feld_definition, "reihenfolge, id");
export const positionen = mitPapierkorb<Position>("position", schemata.position, "reihenfolge, id");
/** Nach Datum, am selben Tag nach id: so erwartet es der Rechenkern. */
export const wertstaende = ohnePapierkorb<WertstandZeile>("wertstand", schemata.wertstand, "datum, id");
/** Buchungen im Papierkorb zählen nirgends mit; `alle()` lässt sie weg (KAN-30). */
export const buchungen = mitPapierkorb<BuchungZeile>("buchung", schemata.buchung, "datum, id");
export const ertraege = ohnePapierkorb<Ertrag>("ertrag", schemata.ertrag, "datum, id");

// ---------------------------------------------------------------- feld_wert (Schlüssel: Position + Feld)
// Einstellungen: siehe ../einstellungen.ts

export const feldWerte = {
  /** Werte der Felder einer Position; Felder im Papierkorb nur bei `mitPapierkorb: true` (KAN-290). */
  async fuerPosition(positionId: number, { mitPapierkorb = false }: { mitPapierkorb?: boolean } = {}): Promise<FeldWert[]> {
    const zeilen = await db.abfrage(
      "SELECT fw.position_id, fw.feld_id, fw.wert FROM feld_wert fw JOIN feld_definition fd ON fd.id = fw.feld_id " +
        `WHERE fw.position_id = ?${mitPapierkorb ? "" : " AND fd.im_papierkorb = 0"} ORDER BY fd.reihenfolge, fd.id`,
      [positionId],
    );
    return zeilen.map((z) => ausZeile("feld_wert", schemata.feld_wert, z));
  },
  /** Werte aller Positionen für Felder außerhalb des Papierkorbs, z. B. für die Spalten in „Meine Anlagen“ (KAN-64). */
  async alle(): Promise<FeldWert[]> {
    const zeilen = await db.abfrage(
      "SELECT fw.position_id, fw.feld_id, fw.wert FROM feld_wert fw JOIN feld_definition fd ON fd.id = fw.feld_id " +
        "WHERE fd.im_papierkorb = 0 ORDER BY fw.position_id, fd.reihenfolge, fd.id",
    );
    return zeilen.map((z) => ausZeile("feld_wert", schemata.feld_wert, z));
  },
  setzen(fw: FeldWert): Befehl {
    // Parameter fest in der Spaltenreihenfolge des SQL, nicht in der des Objekts (KAN-289)
    const s = schemata.feld_wert;
    return {
      sql:
        "INSERT INTO feld_wert (position_id, feld_id, wert) VALUES (?, ?, ?) " +
        "ON CONFLICT (position_id, feld_id) DO UPDATE SET wert = excluded.wert",
      params: [
        schreib(s.position_id, fw.position_id, "feld_wert.position_id"),
        schreib(s.feld_id, fw.feld_id, "feld_wert.feld_id"),
        schreib(s.wert, fw.wert, "feld_wert.wert"),
      ],
    };
  },
};

// ---------------------------------------------------------------- Speichern

/** Führt alle Befehle in einer Transaktion aus: entweder alle oder keiner. */
export function speichern(...befehle: Befehl[]): Promise<Ergebnis[]> {
  return db.ausfuehren(befehle);
}

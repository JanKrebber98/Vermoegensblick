// Typen und Lese-/Schreibfunktionen je Tabelle. Feldnamen wie in der Datenbank (und im Rechenkern).
//
// Lesen führt sofort eine Abfrage aus. Schreiben liefert nur einen `Befehl`: was zusammengehört
// (z. B. Wertstand + Buchung), geht gemeinsam an `speichern` und läuft dort als eine Transaktion.
// Einträge im Papierkorb werden beim Lesen ausgefiltert, außer bei `mitPapierkorb: true`.
import { type Befehl, db, type Ergebnis, type Param, type Zeile } from "../db";
import type { Buchung } from "../rechnen/einstand";
import type { Eingabeart, Wertstand } from "../rechnen/wert";
import { lies, schreib, type Spalte, spalte } from "./spalten";

// ---------------------------------------------------------------- Typen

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
  zaehlt_als: "vermoegen" | "schuld";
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

export type Feldart = "text" | "zahl" | "betrag" | "prozent" | "datum" | "auswahl" | "ja_nein";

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
  erfassung: "einfach" | "genau";
  /** Prozent als Dezimaltext */
  zinssatz: string | null;
  beginn: string | null;
  faellig_am: string | null;
  notiz: string | null;
  reihenfolge: number;
  im_papierkorb: boolean;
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
}

export interface Ertrag {
  id: number;
  position_id: number;
  datum: string;
  art: "dividende" | "zinsen" | "miete" | "ausschuettung" | "sonstiges";
  /** Cent, brutto */
  betrag: number;
  steuer: number;
}

// ---------------------------------------------------------------- Spalten je Tabelle

type Schema<T> = { readonly [K in keyof T]-?: Spalte };

const PROZENT = 4;
const STUECK = 6;
const KURS = 4;
const UMRECHNUNG = 8;

export const schemata = {
  profil: { id: spalte.id(), name: spalte.text(), reihenfolge: spalte.ganzzahl() } satisfies Schema<Profil>,
  konto: {
    id: spalte.id(),
    profil_id: spalte.ganzzahl(),
    bank: spalte.text(),
    name: spalte.text(),
    reihenfolge: spalte.ganzzahl(),
    notiz: spalte.text(true),
    im_papierkorb: spalte.jaNein(),
  } satisfies Schema<Konto>,
  topf: {
    id: spalte.id(),
    name: spalte.text(),
    ziel_prozent: spalte.dezimal(PROZENT),
    toleranz_prozent: spalte.dezimal(PROZENT),
    reihenfolge: spalte.ganzzahl(),
  } satisfies Schema<Topf>,
  klasse: {
    id: spalte.id(),
    name: spalte.text(),
    farbe: spalte.text(),
    reihenfolge: spalte.ganzzahl(),
    topf_id: spalte.ganzzahl(true),
    zaehlt_als: spalte.auswahl("vermoegen", "schuld"),
    im_papierkorb: spalte.jaNein(),
  } satisfies Schema<Klasse>,
  typ: {
    id: spalte.id(),
    klasse_id: spalte.ganzzahl(),
    name: spalte.text(),
    eingabeart: spalte.auswahl("stueck_kurs", "nennwert_kurs_prozent", "betrag_zins_laufzeit", "betrag_zins", "nur_betrag"),
    vorlage: spalte.text(true),
    reihenfolge: spalte.ganzzahl(),
    im_papierkorb: spalte.jaNein(),
  } satisfies Schema<Typ>,
  feld_definition: {
    id: spalte.id(),
    typ_id: spalte.ganzzahl(),
    schluessel: spalte.text(true),
    name: spalte.text(),
    feldart: spalte.auswahl("text", "zahl", "betrag", "prozent", "datum", "auswahl", "ja_nein"),
    auswahlwerte: spalte.liste(true),
    in_tabelle_zeigen: spalte.jaNein(),
    reihenfolge: spalte.ganzzahl(),
    im_papierkorb: spalte.jaNein(),
  } satisfies Schema<FeldDefinition>,
  position: {
    id: spalte.id(),
    konto_id: spalte.ganzzahl(),
    typ_id: spalte.ganzzahl(),
    name: spalte.text(),
    isin: spalte.text(true),
    waehrung: spalte.text(),
    erfassung: spalte.auswahl("einfach", "genau"),
    zinssatz: spalte.dezimal(PROZENT, true),
    beginn: spalte.datum(true),
    faellig_am: spalte.datum(true),
    notiz: spalte.text(true),
    reihenfolge: spalte.ganzzahl(),
    im_papierkorb: spalte.jaNein(),
  } satisfies Schema<Position>,
  feld_wert: {
    position_id: spalte.ganzzahl(),
    feld_id: spalte.ganzzahl(),
    wert: spalte.text(true),
  } satisfies Schema<FeldWert>,
  wertstand: {
    id: spalte.id(),
    position_id: spalte.ganzzahl(),
    datum: spalte.datum(),
    stueckzahl: spalte.dezimal(STUECK, true),
    kurs: spalte.dezimal(KURS, true),
    betrag: spalte.cent({ leer: true }),
    umrechnungskurs: spalte.dezimal(UMRECHNUNG, true),
  } satisfies Schema<WertstandZeile>,
  buchung: {
    id: spalte.id(),
    position_id: spalte.ganzzahl(),
    datum: spalte.datum(),
    art: spalte.auswahl("kauf", "verkauf", "einzahlung", "auszahlung"),
    stueckzahl: spalte.dezimal(STUECK, true),
    betrag: spalte.cent({ nichtNegativ: true }),
  } satisfies Schema<BuchungZeile>,
  ertrag: {
    id: spalte.id(),
    position_id: spalte.ganzzahl(),
    datum: spalte.datum(),
    art: spalte.auswahl("dividende", "zinsen", "miete", "ausschuettung", "sonstiges"),
    betrag: spalte.cent({ nichtNegativ: true }),
    steuer: spalte.cent({ nichtNegativ: true }),
  } satisfies Schema<Ertrag>,
};

// ---------------------------------------------------------------- Umwandlung Zeile ↔ Objekt

export function ausZeile<T>(tabelle: string, schema: Schema<T>, zeile: Zeile): T {
  const objekt: Record<string, unknown> = {};
  for (const name of Object.keys(schema) as (keyof T & string)[]) {
    objekt[name] = lies(schema[name], zeile[name], `${tabelle}.${name}`);
  }
  return objekt as T;
}

/** Spalten und Parameter für die angegebenen Felder; unbekannte Felder sind ein Fehler. */
function zuParams<T>(tabelle: string, schema: Schema<T>, werte: Partial<T>): { spalten: string[]; params: Param[] } {
  const spalten: string[] = [];
  const params: Param[] = [];
  for (const [name, wert] of Object.entries(werte)) {
    const s = (schema as Record<string, Spalte>)[name];
    if (!s) throw new Error(`${tabelle}: unbekannte Spalte ${name}`);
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
    const { spalten, params } = zuParams(name, schema, wo);
    const bedingungen = spalten.map((s) => `${s} = ?`);
    if (papierkorb && !mitPapierkorb) bedingungen.push("im_papierkorb = 0");
    const where = bedingungen.length ? ` WHERE ${bedingungen.join(" AND ")}` : "";
    return { sql: `SELECT ${spaltenListe} FROM ${name}${where} ORDER BY ${ordnung}`, params };
  }

  return {
    abfrageBefehl,
    async alle(lesen: Lesen<T> = {}): Promise<T[]> {
      const b = abfrageBefehl(lesen);
      const zeilen = await db.abfrage(b.sql, b.params);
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
    /** Endgültig entfernen, z. B. eine falsch erfasste Buchung. */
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
export const buchungen = ohnePapierkorb<BuchungZeile>("buchung", schemata.buchung, "datum, id");
export const ertraege = ohnePapierkorb<Ertrag>("ertrag", schemata.ertrag, "datum, id");

// ---------------------------------------------------------------- feld_wert (Schlüssel: Position + Feld)
// Einstellungen: siehe ../einstellungen.ts

export const feldWerte = {
  async fuerPosition(positionId: number): Promise<FeldWert[]> {
    const zeilen = await db.abfrage("SELECT position_id, feld_id, wert FROM feld_wert WHERE position_id = ?", [positionId]);
    return zeilen.map((z) => ausZeile<FeldWert>("feld_wert", schemata.feld_wert, z));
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

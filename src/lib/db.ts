// Einzige Verbindung der Oberfläche zur Datenbank: die Tauri-Befehle aus src-tauri/src/befehle.rs.
import { invoke } from "@tauri-apps/api/core";

/** SQL-Parameter: Beträge als Cent (Ganzzahl), Kurse und Stückzahlen als Text. */
export type Param = string | number | boolean | null;
export type Zeile = Record<string, string | number | null>;
/** Woher gelesen wird: die offenen Daten (`db.abfrage`) oder eine Sicherung (`sicherungLesen`, KAN-69). */
export type Quelle = (sql: string, params?: Param[]) => Promise<Zeile[]>;
/** Ein SQL-Befehl mit Parametern; mehrere zusammen laufen in `db.ausfuehren` als Transaktion. */
export interface Befehl {
  sql: string;
  params?: Param[];
}

export interface Status {
  zustand: "neu" | "gesperrt" | "entsperrt" | "schluessel_fehlt" | "daten_fehlen";
  daten_ordner: string;
  /** Nicht-blockierende Warnung, z. B. fehlgeschlagene automatische Sicherung. */
  warnung: string | null;
}

export interface Sicherung {
  datei: string;
  zeitpunkt: string;
  groesse: number;
}

/** Eingesteckter USB-Stick (KAN-68). */
export interface Laufwerk {
  /** z. B. „E:“ */
  buchstabe: string;
  /** Name des Datenträgers; leer, wenn keiner vergeben ist */
  name: string;
}

/** Wo der Fehlerbericht gespeichert wurde (KAN-277). */
export type BerichtOrt = { art: "stick"; buchstabe: string; name: string } | { art: "desktop" };

export interface BerichtGespeichert {
  /** Dateiname, z. B. „Fehlerbericht_2026-12-15.txt“ */
  datei: string;
  ort: BerichtOrt;
}

/** Gespeicherter Export (KAN-70) */
export interface ExportGespeichert {
  /** z. B. „Vermoegen_2026-12-15.csv“ */
  datei: string;
  /** Export-Ordner als Pfad zum Anzeigen */
  ordner: string;
}

/** Ordner einer Sicherung (KAN-69) */
export type SicherungsOrt = "automatisch" | "vor_update" | "vor_wiederherstellen";

export interface SicherungsEintrag {
  ort: SicherungsOrt;
  datei: string;
  /** JJJJ-MM-TTTHH:MM:SS, Ortszeit */
  zeitpunkt: string;
  groesse: number;
}

export interface Wiederhergestellt {
  zeitpunkt: string;
  vorher: Sicherung;
}

export interface Ergebnis {
  aenderungen: number;
  letzte_id: number;
}

function pruefeParams(params: Param[]) {
  for (const p of params) {
    if (typeof p === "number" && !Number.isInteger(p)) {
      throw new Error(`Kommazahl ${p} als Parameter: Beträge als Cent, Kurse als Text übergeben`);
    }
  }
}

export const db = {
  status: () => invoke<Status>("status"),
  einrichten: (passwort: string) => invoke<string>("einrichten", { passwort }),
  entsperren: (passwort: string) => invoke<void>("entsperren", { passwort }),
  mitCodeEntsperren: (code: string, neuesPasswort: string) =>
    invoke<void>("mit_code_entsperren", { code, neuesPasswort }),
  passwortAendern: (altes: string, neues: string) => invoke<void>("passwort_aendern", { altes, neues }),
  neuerWiederherstellungscode: (passwort: string) => invoke<string>("neuer_wiederherstellungscode", { passwort }),
  sperren: () => invoke<void>("sperren"),

  abfrage<T extends Zeile = Zeile>(sql: string, params: Param[] = []): Promise<T[]> {
    pruefeParams(params);
    return invoke<T[]>("abfrage", { befehl: { sql, params } });
  },

  /** Alle Befehle laufen in einer Transaktion: entweder alle oder keiner. */
  ausfuehren(befehle: Befehl[]): Promise<Ergebnis[]> {
    befehle.forEach((b) => pruefeParams(b.params ?? []));
    return invoke<Ergebnis[]>("ausfuehren", {
      befehle: befehle.map((b) => ({ sql: b.sql, params: b.params ?? [] })),
    });
  },

  sichern: () => invoke<Sicherung>("sichern"),
  sicherungenAlle: () => invoke<SicherungsEintrag[]>("sicherungen_alle"),
  /** Vorher wird der jetzige Stand gesichert; danach ist es eine andere Datenbank (Oberfläche neu laden). */
  wiederherstellen: (ort: SicherungsOrt, datei: string) => invoke<Wiederhergestellt>("wiederherstellen", { ort, datei }),
  usbLaufwerke: () => invoke<Laufwerk[]>("usb_laufwerke"),
  /** Sichert auf den Stick und merkt sich den Tag (Einstellung `usb_sicherung_am`). */
  usbSichern: (laufwerk: string) => invoke<Sicherung>("usb_sichern", { laufwerk }),
  /** Berichtstext zum Ansehen; Beschreibung und Meldung kommen ohne Zahlen und Namen hinein (KAN-277). */
  fehlerberichtVorschau: (beschreibung: string, meldung: string | null) =>
    invoke<string>("fehlerbericht_vorschau", { beschreibung, meldung }),
  /** Speichert genau diesen Text auf dem USB-Stick, sonst auf dem Desktop. */
  fehlerberichtSpeichern: (text: string) => invoke<BerichtGespeichert>("fehlerbericht_speichern", { text }),
  /** Pfad des Export-Ordners (`Dokumente\Vermögensblick\Export`). */
  exportOrdner: () => invoke<string>("export_ordner"),
  exportSpeichern: (text: string) => invoke<ExportGespeichert>("export_speichern", { text }),
  /** Öffnet den Export-Ordner im Explorer, die Datei markiert. */
  exportZeigen: (datei: string | null) => invoke<void>("export_zeigen", { datei }),
};

/** Liest nur aus einer Sicherung, mit denselben Abfragen wie für die offenen Daten (KAN-69). */
export function sicherungLesen(s: Pick<SicherungsEintrag, "ort" | "datei">): Quelle {
  return (sql, params = []) => {
    pruefeParams(params);
    return invoke<Zeile[]>("sicherung_abfrage", { ort: s.ort, datei: s.datei, befehl: { sql, params } });
  };
}

/** Fehlertext aus einem abgelehnten Tauri-Aufruf. */
export function fehlertext(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}

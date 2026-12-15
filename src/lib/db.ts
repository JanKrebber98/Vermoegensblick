// Einzige Verbindung der Oberfläche zur Datenbank: die Tauri-Befehle aus src-tauri/src/befehle.rs.
import { invoke } from "@tauri-apps/api/core";

/** SQL-Parameter: Beträge als Cent (Ganzzahl), Kurse und Stückzahlen als Text. */
export type Param = string | number | boolean | null;
export type Zeile = Record<string, string | number | null>;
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
  sicherungen: () => invoke<Sicherung[]>("sicherungen"),
  usbLaufwerke: () => invoke<Laufwerk[]>("usb_laufwerke"),
  /** Sichert auf den Stick und merkt sich den Tag (Einstellung `usb_sicherung_am`). */
  usbSichern: (laufwerk: string) => invoke<Sicherung>("usb_sichern", { laufwerk }),
};

/** Fehlertext aus einem abgelehnten Tauri-Aufruf. */
export function fehlertext(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}

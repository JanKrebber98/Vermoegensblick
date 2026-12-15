import { db } from "./db";

/** Liest einen Wert aus der Tabelle `einstellung`. */
export async function einstellungLesen(schluessel: string): Promise<string | null> {
  const zeilen = await db.abfrage<{ wert: string | null }>("SELECT wert FROM einstellung WHERE schluessel = ?1", [schluessel]);
  return zeilen[0]?.wert ?? null;
}

export async function einstellungSchreiben(schluessel: string, wert: string | null): Promise<void> {
  await db.ausfuehren([
    {
      sql: "INSERT INTO einstellung (schluessel, wert) VALUES (?1, ?2) ON CONFLICT(schluessel) DO UPDATE SET wert = excluded.wert",
      params: [schluessel, wert],
    },
  ]);
}

/** Merkt sich, ob der Nutzer den aktuellen Wiederherstellungscode ausgedruckt hat. */
export const CODE_BESTAETIGT = "wiederherstellungscode_bestaetigt";

/** Tag der letzten USB-Sicherung (JJJJ-MM-TT); schreibt nur der Rust-Befehl `usb_sichern` (KAN-68). */
export const USB_SICHERUNG_AM = "usb_sicherung_am";

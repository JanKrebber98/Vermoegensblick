// Anlagen (Positionen) speichern (KAN-27). Eine neue Anlage ist eine Transaktion aus Position, erstem
// Wertstand, erster Buchung und Feldwerten; „Rückgängig“ entfernt alles wieder.
import type { Befehl } from "../db";
import type { NeueAnlage } from "../anlegen";
import type { Aenderung } from "./aenderungen";
import { schreib } from "./spalten";
import { schemata } from "./tabellen";

/** Die gerade angelegte Position: sie hat die größte id (keine AUTOINCREMENT-Lücken, eine Transaktion). */
const NEUE_POSITION = "(SELECT MAX(id) FROM position)";

export function anlageAnlegen(a: NeueAnlage): Aenderung {
  const p = schemata.position;
  const w = schemata.wertstand;
  const b = schemata.buchung;
  const pos = a.position;
  const befehle: Befehl[] = [
    {
      // Hinten an die Anlagen des Kontos (Reihenfolge je Konto, KAN-295)
      sql:
        "INSERT INTO position (konto_id, typ_id, name, isin, erfassung, zinssatz, beginn, faellig_am, reihenfolge) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(reihenfolge) + 1, 0) FROM position WHERE konto_id = ?))",
      params: [
        schreib(p.konto_id, pos.konto_id, "position.konto_id"),
        schreib(p.typ_id, pos.typ_id, "position.typ_id"),
        schreib(p.name, pos.name, "position.name"),
        schreib(p.isin, pos.isin, "position.isin"),
        schreib(p.erfassung, pos.erfassung, "position.erfassung"),
        schreib(p.zinssatz, pos.zinssatz, "position.zinssatz"),
        schreib(p.beginn, pos.beginn, "position.beginn"),
        schreib(p.faellig_am, pos.faellig_am, "position.faellig_am"),
        pos.konto_id,
      ],
    },
    {
      sql: `INSERT INTO wertstand (position_id, datum, stueckzahl, kurs, betrag) VALUES (${NEUE_POSITION}, ?, ?, ?, ?)`,
      params: [
        schreib(w.datum, a.wertstand.datum, "wertstand.datum"),
        schreib(w.stueckzahl, a.wertstand.stueckzahl, "wertstand.stueckzahl"),
        schreib(w.kurs, a.wertstand.kurs, "wertstand.kurs"),
        schreib(w.betrag, a.wertstand.betrag, "wertstand.betrag"),
      ],
    },
  ];
  if (a.buchung) {
    befehle.push({
      sql: `INSERT INTO buchung (position_id, datum, art, stueckzahl, betrag) VALUES (${NEUE_POSITION}, ?, ?, ?, ?)`,
      params: [
        schreib(b.datum, a.buchung.datum, "buchung.datum"),
        schreib(b.art, a.buchung.art, "buchung.art"),
        schreib(b.stueckzahl, a.buchung.stueckzahl, "buchung.stueckzahl"),
        schreib(b.betrag, a.buchung.betrag, "buchung.betrag"),
      ],
    });
  }
  for (const f of a.feldwerte) {
    befehle.push({ sql: `INSERT INTO feld_wert (position_id, feld_id, wert) VALUES (${NEUE_POSITION}, ?, ?)`, params: [f.feld_id, f.wert] });
  }
  return {
    beschreibung: `Anlage „${pos.name}“ angelegt`,
    befehle,
    rueckgaengig: (e) => {
      const id = e[0].letzte_id;
      return [
        { sql: "DELETE FROM feld_wert WHERE position_id = ?", params: [id] },
        { sql: "DELETE FROM buchung WHERE position_id = ?", params: [id] },
        { sql: "DELETE FROM wertstand WHERE position_id = ?", params: [id] },
        { sql: "DELETE FROM position WHERE id = ?", params: [id] },
      ];
    },
  };
}

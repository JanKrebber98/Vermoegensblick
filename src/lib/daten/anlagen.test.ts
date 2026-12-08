import { beforeEach, describe, expect, it, vi } from "vitest";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));

const { aendern, rueckgaengig, verlaufLeeren } = await import("./aenderungen");
const { anlageAnlegen } = await import("./anlagen");

beforeEach(() => {
  abfrage.mockReset();
  ausfuehren.mockReset();
  ausfuehren.mockResolvedValue([{ aenderungen: 1, letzte_id: 0 }]);
  verlaufLeeren();
});

const letzteBefehle = () => ausfuehren.mock.calls[ausfuehren.mock.calls.length - 1][0] as { sql: string; params: unknown[] }[];

describe("Anlage speichern (KAN-27)", () => {
  it("Position, Wertstand, Buchung und Feldwerte in einer Transaktion; Rückgängig entfernt alles", async () => {
    ausfuehren.mockResolvedValueOnce([{ aenderungen: 1, letzte_id: 42 }, {}, {}, {}]);
    await aendern(
      anlageAnlegen({
        position: { konto_id: 2, typ_id: 1, name: "MSCI World", isin: null, erfassung: "genau", zinssatz: null, beginn: null, faellig_am: null },
        wertstand: { datum: "2026-12-08", stueckzahl: "10", kurs: "98.4", betrag: null },
        buchung: { datum: "2024-03-15", art: "kauf", stueckzahl: "10", betrag: 90000 },
        feldwerte: [{ feld_id: 11, wert: "0.2" }],
      }),
    );
    const [position, wertstand, buchung, feld] = letzteBefehle();
    expect(position.sql).toContain("COALESCE(MAX(reihenfolge) + 1, 0) FROM position WHERE konto_id = ?");
    expect(position.params).toEqual([2, 1, "MSCI World", null, "genau", null, null, null, 2]);
    expect(wertstand).toEqual({
      sql: "INSERT INTO wertstand (position_id, datum, stueckzahl, kurs, betrag) VALUES ((SELECT MAX(id) FROM position), ?, ?, ?, ?)",
      params: ["2026-12-08", "10", "98.4", null],
    });
    expect(buchung.params).toEqual(["2024-03-15", "kauf", "10", 90000]);
    expect(feld.params).toEqual([11, "0.2"]);

    await rueckgaengig();
    expect(letzteBefehle()).toEqual([
      { sql: "DELETE FROM feld_wert WHERE position_id = ?", params: [42] },
      { sql: "DELETE FROM buchung WHERE position_id = ?", params: [42] },
      { sql: "DELETE FROM wertstand WHERE position_id = ?", params: [42] },
      { sql: "DELETE FROM position WHERE id = ?", params: [42] },
    ]);
  });

  it("ohne Buchung und Feldwerte: nur Position und Wertstand", () => {
    const a = anlageAnlegen({
      position: { konto_id: 2, typ_id: 8, name: "Giro", isin: null, erfassung: "einfach", zinssatz: null, beginn: null, faellig_am: null },
      wertstand: { datum: "2026-12-08", stueckzahl: null, kurs: null, betrag: 0 },
      buchung: null,
      feldwerte: [],
    });
    expect(a.befehle).toHaveLength(2);
  });
});

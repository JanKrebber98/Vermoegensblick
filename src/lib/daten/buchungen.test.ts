import { beforeEach, describe, expect, it, vi } from "vitest";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));

const { aendern, rueckgaengig, verlaufLeeren } = await import("./aenderungen");
const { buchungAendern, buchungAnlegen, buchungEntfernen, buchungZurueckholen } = await import("./buchungen");

const zeile = (id: number, datum: string, art: string, stueckzahl: string, betrag: number, im_papierkorb = 0) => ({
  id,
  position_id: 5,
  datum,
  art,
  stueckzahl,
  betrag,
  im_papierkorb,
});
const KAUF = zeile(1, "2026-01-01", "kauf", "10", 100000);
const VERKAUF = zeile(2, "2026-02-01", "verkauf", "4", 50000);
const anlage = { id: 5, name: "MSCI World", eingabeart: "stueck_kurs" as const };

const letzteBefehle = () => ausfuehren.mock.calls[ausfuehren.mock.calls.length - 1][0] as { sql: string; params: unknown[] }[];

beforeEach(() => {
  abfrage.mockReset();
  ausfuehren.mockReset();
  ausfuehren.mockResolvedValue([{ aenderungen: 1, letzte_id: 0 }]);
  verlaufLeeren();
});

describe("Buchungen speichern (KAN-30)", () => {
  it("neuer Verkauf: geprüft gegen die Buchungen in der Datenbank, Rückgängig entfernt ihn", async () => {
    abfrage.mockResolvedValueOnce([KAUF]);
    ausfuehren.mockResolvedValueOnce([{ aenderungen: 1, letzte_id: 9 }]);
    await aendern(buchungAnlegen(anlage, { datum: "2026-03-01", art: "verkauf", stueckzahl: "10", betrag: 120000 }));
    expect(abfrage.mock.calls[0][0]).toContain("FROM buchung WHERE position_id = ? AND im_papierkorb = 0");
    expect(letzteBefehle()).toEqual([
      {
        sql: "INSERT INTO buchung (datum, art, stueckzahl, betrag, position_id) VALUES (?, ?, ?, ?, ?)",
        params: ["2026-03-01", "verkauf", "10", 120000, 5],
      },
    ]);
    await rueckgaengig();
    expect(letzteBefehle()).toEqual([{ sql: "DELETE FROM buchung WHERE id = ?", params: [9] }]);
  });

  it("Verkauf über den Bestand: nichts wird gespeichert", async () => {
    abfrage.mockResolvedValueOnce([KAUF]);
    await expect(aendern(buchungAnlegen(anlage, { datum: "2026-03-01", art: "verkauf", stueckzahl: "11", betrag: 1 }))).rejects.toThrow(
      "hattest an dem Tag aber nur 10 Stück",
    );
    expect(ausfuehren).not.toHaveBeenCalled();
  });

  it("ändern: Rückgängig setzt die alten Angaben zurück", async () => {
    abfrage.mockResolvedValueOnce([KAUF]).mockResolvedValueOnce([KAUF, VERKAUF]);
    await aendern(buchungAendern(anlage, 1, { datum: "2026-01-02", art: "kauf", stueckzahl: "12", betrag: 110000 }));
    expect(letzteBefehle()[0]).toEqual({
      sql: "UPDATE buchung SET datum = ?, art = ?, stueckzahl = ?, betrag = ? WHERE id = ?",
      params: ["2026-01-02", "kauf", "12", 110000, 1],
    });
    await rueckgaengig();
    expect(letzteBefehle()[0].params).toEqual(["2026-01-01", "kauf", "10", 100000, 1]);
  });

  it("ändern so, dass der Verkauf nicht mehr gedeckt ist: abgelehnt", async () => {
    abfrage.mockResolvedValueOnce([KAUF]).mockResolvedValueOnce([KAUF, VERKAUF]);
    await expect(aendern(buchungAendern(anlage, 1, { datum: "2026-01-01", art: "kauf", stueckzahl: "3", betrag: 1 }))).rejects.toThrow("4 Stück verkaufen");
    expect(ausfuehren).not.toHaveBeenCalled();
  });

  it("entfernen legt in den Papierkorb; den Kauf unter einem Verkauf nicht", async () => {
    abfrage.mockResolvedValueOnce([KAUF, VERKAUF]);
    await aendern(buchungEntfernen(anlage, { ...VERKAUF, art: "verkauf", im_papierkorb: false }));
    expect(letzteBefehle()).toEqual([{ sql: "UPDATE buchung SET im_papierkorb = ? WHERE id = ?", params: [1, 2] }]);

    abfrage.mockResolvedValueOnce([KAUF, VERKAUF]);
    await expect(aendern(buchungEntfernen(anlage, { ...KAUF, art: "kauf", im_papierkorb: false }))).rejects.toThrow("0 Stück");
  });

  it("zurückholen prüft den Bestand an der alten Stelle", async () => {
    // Verkauf liegt im Papierkorb, der Kauf ist inzwischen auf 3 Stück geändert
    abfrage
      .mockResolvedValueOnce([{ ...VERKAUF, im_papierkorb: 1 }])
      .mockResolvedValueOnce([{ id: 5, konto_id: 1, typ_id: 2, name: "MSCI World", isin: null, waehrung: "EUR", erfassung: "genau", zinssatz: null, beginn: null, faellig_am: null, notiz: null, reihenfolge: 0, im_papierkorb: 0, beendet_am: null }])
      .mockResolvedValueOnce([{ id: 2, klasse_id: 1, name: "ETF", eingabeart: "stueck_kurs", vorlage: null, reihenfolge: 0, im_papierkorb: 0 }])
      .mockResolvedValueOnce([{ ...KAUF, stueckzahl: "3" }]);
    await expect(aendern(buchungZurueckholen(2))).rejects.toThrow("4 Stück verkaufen");

    abfrage
      .mockResolvedValueOnce([{ ...VERKAUF, im_papierkorb: 1 }])
      .mockResolvedValueOnce([{ id: 5, konto_id: 1, typ_id: 2, name: "MSCI World", isin: null, waehrung: "EUR", erfassung: "genau", zinssatz: null, beginn: null, faellig_am: null, notiz: null, reihenfolge: 0, im_papierkorb: 0, beendet_am: null }])
      .mockResolvedValueOnce([{ id: 2, klasse_id: 1, name: "ETF", eingabeart: "stueck_kurs", vorlage: null, reihenfolge: 0, im_papierkorb: 0 }])
      .mockResolvedValueOnce([KAUF]);
    await aendern(buchungZurueckholen(2));
    expect(letzteBefehle()).toEqual([{ sql: "UPDATE buchung SET im_papierkorb = ? WHERE id = ?", params: [0, 2] }]);
  });
});

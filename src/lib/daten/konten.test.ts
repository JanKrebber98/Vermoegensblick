import { beforeEach, describe, expect, it, vi } from "vitest";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));

const { aendern, rueckgaengig, verlaufLeeren } = await import("./aenderungen");
const k = await import("./konten");

beforeEach(() => {
  abfrage.mockReset();
  ausfuehren.mockReset();
  ausfuehren.mockResolvedValue([{ aenderungen: 1, letzte_id: 0 }]);
  verlaufLeeren();
});

const letzteBefehle = () => ausfuehren.mock.calls[ausfuehren.mock.calls.length - 1][0] as { sql: string; params: unknown[] }[];
const DEPOT = { id: 4, bank: "Comdirect", name: "Depot" };

describe("Konten (KAN-26)", () => {
  it("legt ein Konto an; Rückgängig entfernt es wieder", async () => {
    ausfuehren.mockResolvedValueOnce([{ aenderungen: 1, letzte_id: 8 }]);
    await aendern(k.kontoAnlegen({ profil_id: 1, bank: "ING", name: "Tagesgeld", notiz: null, reihenfolge: 2 }));
    expect(letzteBefehle()[0]).toEqual({
      sql: "INSERT INTO konto (profil_id, bank, name, notiz, reihenfolge) VALUES (?, ?, ?, ?, ?)",
      params: [1, "ING", "Tagesgeld", null, 2],
    });
    await rueckgaengig();
    expect(letzteBefehle()).toEqual([{ sql: "DELETE FROM konto WHERE id = ?", params: [8] }]);
  });

  it("Entfernen mit Ziel-Konto: die Anlagen wandern mit, Rückgängig holt sie zurück", async () => {
    // Im Ziel-Konto liegen schon Anlagen bis Reihenfolge 6: die verschobenen kommen dahinter (KAN-295).
    abfrage.mockResolvedValueOnce([{ id: 31, reihenfolge: 0 }, { id: 30, reihenfolge: 3 }]).mockResolvedValueOnce([{ naechste: 7 }]);
    await aendern(k.kontoEntfernen(DEPOT, { konto_id: 5 }));
    const sql = "UPDATE position SET konto_id = ?, reihenfolge = ? WHERE id = ?";
    expect(letzteBefehle()).toEqual([
      { sql, params: [5, 7, 31] },
      { sql, params: [5, 8, 30] },
      { sql: "UPDATE konto SET im_papierkorb = ? WHERE id = ?", params: [1, 4] },
    ]);
    await rueckgaengig();
    expect(letzteBefehle()).toEqual([
      { sql: "UPDATE konto SET im_papierkorb = ? WHERE id = ?", params: [0, 4] },
      { sql, params: [4, 0, 31] },
      { sql, params: [4, 3, 30] },
    ]);
  });

  it("Entfernen in den Papierkorb: die Anlagen kommen mit ihrer Historie mit", async () => {
    abfrage.mockResolvedValueOnce([{ id: 30, reihenfolge: 0 }]);
    await aendern(k.kontoEntfernen(DEPOT, "papierkorb"));
    expect(letzteBefehle()[0]).toEqual({ sql: "UPDATE position SET im_papierkorb = ? WHERE id IN (?)", params: [1, 30] });
  });

  it("ein leeres Konto wird einfach entfernt", async () => {
    abfrage.mockResolvedValueOnce([]);
    await aendern(k.kontoEntfernen(DEPOT, "papierkorb"));
    expect(letzteBefehle()).toEqual([{ sql: "UPDATE konto SET im_papierkorb = ? WHERE id = ?", params: [1, 4] }]);
  });

  it("nicht ins selbe Konto", async () => {
    await expect(aendern(k.kontoEntfernen(DEPOT, { konto_id: 4 }))).rejects.toThrow("dasselbe Konto");
    expect(ausfuehren).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));

const { aendern, rueckgaengig, verlaufLeeren } = await import("./aenderungen");
const t = await import("./toepfe");

beforeEach(() => {
  abfrage.mockReset();
  ausfuehren.mockReset();
  ausfuehren.mockResolvedValue([{ aenderungen: 1, letzte_id: 7 }]);
  verlaufLeeren();
});

const befehleDesAufrufs = (n: number) => ausfuehren.mock.calls[n][0] as { sql: string; params: unknown[] }[];

describe("Töpfe verwalten (KAN-66, KAN-197)", () => {
  it("neuer Topf startet mit 0 % Ziel und 3 Prozentpunkten Spielraum; Rückgängig löscht ihn", async () => {
    await aendern(t.topfAnlegen("Gold", 2));
    expect(befehleDesAufrufs(0)).toEqual([
      { sql: "INSERT INTO topf (name, ziel_prozent, toleranz_prozent, reihenfolge) VALUES (?, ?, ?, ?)", params: ["Gold", "0", "3", 2] },
    ]);
    await rueckgaengig();
    expect(befehleDesAufrufs(1)).toEqual([{ sql: "DELETE FROM topf WHERE id = ?", params: [7] }]);
  });

  it("Zielquote ändern merkt sich den alten Wert", async () => {
    abfrage.mockResolvedValueOnce([{ id: 1, name: "Wertpapiere", ziel_prozent: "60", toleranz_prozent: "3", reihenfolge: 0 }]);
    await aendern(t.topfBearbeiten(1, { ziel_prozent: "65" }, "Zielquote geändert"));
    expect(befehleDesAufrufs(0)).toEqual([{ sql: "UPDATE topf SET ziel_prozent = ? WHERE id = ?", params: ["65", 1] }]);
    await rueckgaengig();
    expect(befehleDesAufrufs(1)).toEqual([{ sql: "UPDATE topf SET ziel_prozent = ? WHERE id = ?", params: ["60", 1] }]);
  });

  it("lehnt eine Zielquote ab, die keine Zahl ist", async () => {
    abfrage.mockResolvedValueOnce([{ id: 1, name: "Wertpapiere", ziel_prozent: "60", toleranz_prozent: "3", reihenfolge: 0 }]);
    await expect(aendern(t.topfBearbeiten(1, { ziel_prozent: "abc" }, "x"))).rejects.toThrow();
  });

  it("Entfernen löst erst die Klassen, dann den Topf; Rückgängig stellt beides wieder her", async () => {
    abfrage
      .mockResolvedValueOnce([{ id: 2, name: "Fest- und Tagesgeld", ziel_prozent: "40", toleranz_prozent: "3", reihenfolge: 1 }])
      .mockResolvedValueOnce([{ id: 2 }, { id: 3 }]);
    await aendern(t.topfEntfernen({ id: 2, name: "Fest- und Tagesgeld" }));
    expect(befehleDesAufrufs(0)).toEqual([
      { sql: "UPDATE klasse SET topf_id = NULL WHERE id IN (?, ?)", params: [2, 3] },
      { sql: "DELETE FROM topf WHERE id = ?", params: [2] },
    ]);
    await rueckgaengig();
    expect(befehleDesAufrufs(1)).toEqual([
      { sql: "INSERT INTO topf (id, name, ziel_prozent, toleranz_prozent, reihenfolge) VALUES (?, ?, ?, ?, ?)", params: [2, "Fest- und Tagesgeld", "40", "3", 1] },
      { sql: "UPDATE klasse SET topf_id = ? WHERE id IN (?, ?)", params: [2, 2, 3] },
    ]);
  });

  it("Entfernen eines Topfs ohne Klassen löscht nur den Topf", async () => {
    abfrage.mockResolvedValueOnce([{ id: 5, name: "Leer", ziel_prozent: "0", toleranz_prozent: "3", reihenfolge: 2 }]).mockResolvedValueOnce([]);
    await aendern(t.topfEntfernen({ id: 5, name: "Leer" }));
    expect(befehleDesAufrufs(0)).toEqual([{ sql: "DELETE FROM topf WHERE id = ?", params: [5] }]);
  });
});

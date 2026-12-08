import { beforeEach, describe, expect, it, vi } from "vitest";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));

const { aendern, bearbeiten, MAX_RUECKGAENGIG, neuAnlegen, papierkorb, rueckgaengig, verlaufLeeren } = await import("./aenderungen");
const { konten } = await import("./tabellen");

beforeEach(() => {
  abfrage.mockReset();
  ausfuehren.mockReset();
  ausfuehren.mockResolvedValue([{ aenderungen: 1, letzte_id: 0 }]);
  verlaufLeeren();
});

const KONTO = { id: 4, profil_id: 1, bank: "Comdirect", name: "Depot", reihenfolge: 0, notiz: null, im_papierkorb: 0 };

describe("Sofort speichern", () => {
  it("schreibt jede Änderung sofort als eine Transaktion", async () => {
    await aendern(papierkorb(konten, 4, true, "Konto entfernt"));
    expect(ausfuehren).toHaveBeenCalledTimes(1);
    expect(ausfuehren).toHaveBeenCalledWith([{ sql: "UPDATE konto SET im_papierkorb = ? WHERE id = ?", params: [1, 4] }]);
  });
});

describe("Rückgängig", () => {
  it("nimmt die letzte Änderung zurück und liefert ihre Beschreibung", async () => {
    await aendern(papierkorb(konten, 4, true, "Konto „Depot“ entfernt"));
    ausfuehren.mockClear();
    expect(await rueckgaengig()).toBe("Konto „Depot“ entfernt");
    expect(ausfuehren).toHaveBeenCalledWith([{ sql: "UPDATE konto SET im_papierkorb = ? WHERE id = ?", params: [0, 4] }]);
  });

  it("geht Schritt für Schritt zurück, die jüngste Änderung zuerst", async () => {
    await aendern(papierkorb(konten, 1, true, "erste"));
    await aendern(papierkorb(konten, 2, true, "zweite"));
    expect(await rueckgaengig()).toBe("zweite");
    expect(await rueckgaengig()).toBe("erste");
    expect(await rueckgaengig()).toBeNull();
  });

  it("eine Neuanlage wird wieder entfernt, über die neue id", async () => {
    ausfuehren.mockResolvedValueOnce([{ aenderungen: 1, letzte_id: 17 }]);
    await aendern(neuAnlegen(konten, { profil_id: 1, bank: "ING", name: "Tagesgeld", reihenfolge: 3, notiz: null }, "Konto angelegt"));
    ausfuehren.mockClear();
    await rueckgaengig();
    expect(ausfuehren).toHaveBeenCalledWith([{ sql: "DELETE FROM konto WHERE id = ?", params: [17] }]);
  });

  it("eine Bearbeitung setzt genau die geänderten Felder auf die alten Werte", async () => {
    abfrage.mockResolvedValue([KONTO]);
    await aendern(await bearbeiten(konten, 4, { name: "Wertpapierdepot", notiz: "neu" }, "Konto umbenannt"));
    ausfuehren.mockClear();
    await rueckgaengig();
    expect(ausfuehren).toHaveBeenCalledWith([{ sql: "UPDATE konto SET name = ?, notiz = ? WHERE id = ?", params: ["Depot", null, 4] }]);
  });

  it("scheitert das Zurücknehmen, bleibt die Änderung im Verlauf", async () => {
    await aendern(papierkorb(konten, 4, true, "Konto entfernt"));
    ausfuehren.mockRejectedValueOnce(new Error("Datenbank gesperrt"));
    await expect(rueckgaengig()).rejects.toThrow("Datenbank gesperrt");
    expect(await rueckgaengig()).toBe("Konto entfernt");
  });

  it("scheitert das Speichern, kommt nichts in den Verlauf", async () => {
    ausfuehren.mockRejectedValueOnce(new Error("kaputt"));
    await expect(aendern(papierkorb(konten, 4, true, "Konto entfernt"))).rejects.toThrow("kaputt");
    expect(await rueckgaengig()).toBeNull();
  });

  it("zweimal schnell geklickt nimmt nur eine Änderung zurück", async () => {
    await aendern(papierkorb(konten, 1, true, "erste"));
    await aendern(papierkorb(konten, 2, true, "zweite"));
    const [a, b] = await Promise.all([rueckgaengig(), rueckgaengig()]);
    expect([a, b]).toEqual(["zweite", null]);
  });

  it("merkt sich höchstens die letzten Änderungen", async () => {
    for (let i = 0; i < MAX_RUECKGAENGIG + 5; i++) await aendern(papierkorb(konten, i, true, `Nr. ${i}`));
    let anzahl = 0;
    while (await rueckgaengig()) anzahl++;
    expect(anzahl).toBe(MAX_RUECKGAENGIG);
  });

  it("nach dem Sperren gibt es nichts mehr zurückzunehmen", async () => {
    await aendern(papierkorb(konten, 4, true, "Konto entfernt"));
    verlaufLeeren();
    expect(await rueckgaengig()).toBeNull();
  });
});

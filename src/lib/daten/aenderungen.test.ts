import { beforeEach, describe, expect, it, vi } from "vitest";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));

const { aendern, bearbeiten, MAX_RUECKGAENGIG, neuAnlegen, NichtZuruecknehmbar, papierkorb, rueckgaengig, verlaufLeeren } = await import(
  "./aenderungen"
);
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
    await aendern(bearbeiten(konten, 4, { name: "Wertpapierdepot", notiz: "neu" }, "Konto umbenannt"));
    ausfuehren.mockClear();
    await rueckgaengig();
    expect(ausfuehren).toHaveBeenCalledWith([{ sql: "UPDATE konto SET name = ?, notiz = ? WHERE id = ?", params: ["Depot", null, 4] }]);
  });

  it("scheitert das Zurücknehmen, fällt die Änderung heraus und die davor bleibt erreichbar (KAN-292)", async () => {
    await aendern(papierkorb(konten, 3, true, "erste"));
    await aendern(papierkorb(konten, 4, true, "zweite"));
    ausfuehren.mockRejectedValueOnce(new Error("FOREIGN KEY constraint failed"));
    const fehler = rueckgaengig();
    await expect(fehler).rejects.toBeInstanceOf(NichtZuruecknehmbar);
    await expect(fehler).rejects.toThrow("„zweite“ lässt sich nicht zurücknehmen und bleibt, wie sie ist");
    expect(await rueckgaengig()).toBe("erste");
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

  it("Rückgängig während einer laufenden Änderung wartet und nimmt dann genau diese zurück (KAN-292)", async () => {
    await aendern(papierkorb(konten, 1, true, "erste"));
    let fertig!: (v: unknown) => void;
    ausfuehren.mockImplementationOnce(() => new Promise((res) => (fertig = res)));
    const laufend = aendern(papierkorb(konten, 2, true, "zweite"));
    const zurueck = rueckgaengig();
    await vi.waitFor(() => expect(fertig).toBeDefined());
    fertig([{ aenderungen: 1, letzte_id: 0 }]);
    await laufend;
    expect(await zurueck).toBe("zweite");
  });

  it("Bearbeiten liest die alten Werte erst, wenn die Änderung davor gespeichert ist (KAN-292)", async () => {
    // Die Datenbank liefert den Namen, der gerade gespeichert ist: erst nach der ersten Änderung „Zwischenname“.
    let gespeicherterName = "Depot";
    abfrage.mockImplementation(async () => [{ ...KONTO, name: gespeicherterName }]);
    ausfuehren.mockImplementation(async (befehle: { params: unknown[] }[]) => {
      await new Promise((r) => setTimeout(r, 5));
      gespeicherterName = befehle[0].params[0] as string;
      return [{ aenderungen: 1, letzte_id: 0 }];
    });
    await Promise.all([
      aendern(bearbeiten(konten, 4, { name: "Zwischenname" }, "erste")),
      aendern(bearbeiten(konten, 4, { name: "Endname" }, "zweite")),
    ]);
    ausfuehren.mockClear();
    await rueckgaengig();
    expect(ausfuehren.mock.calls[0][0]).toEqual([{ sql: "UPDATE konto SET name = ? WHERE id = ?", params: ["Zwischenname", 4] }]);
  });

  it("eine Änderung, die beim Sperren noch speichert, kommt nicht mehr in den Verlauf (KAN-292)", async () => {
    let fertig!: (v: unknown) => void;
    ausfuehren.mockImplementationOnce(() => new Promise((res) => (fertig = res)));
    const laufend = aendern(papierkorb(konten, 4, true, "Konto entfernt"));
    await vi.waitFor(() => expect(fertig).toBeDefined());
    verlaufLeeren();
    fertig([{ aenderungen: 1, letzte_id: 0 }]);
    await laufend;
    expect(await rueckgaengig()).toBeNull();
  });

  it("eine vor dem Sperren angestoßene, aber noch wartende Änderung kommt nicht in den neuen Verlauf (KAN-292)", async () => {
    let fertig!: (v: unknown) => void;
    ausfuehren.mockImplementationOnce(() => new Promise((res) => (fertig = res)));
    const erste = aendern(papierkorb(konten, 1, true, "läuft"));
    const wartend = aendern(papierkorb(konten, 2, true, "wartet"));
    await vi.waitFor(() => expect(fertig).toBeDefined());
    verlaufLeeren();
    fertig([{ aenderungen: 1, letzte_id: 0 }]);
    await Promise.all([erste, wartend]);
    expect(await rueckgaengig()).toBeNull();
  });

  it("ein vor dem Sperren angestoßenes Rückgängig tut danach nichts (KAN-292)", async () => {
    await aendern(papierkorb(konten, 1, true, "alt"));
    let fertig!: (v: unknown) => void;
    ausfuehren.mockImplementationOnce(() => new Promise((res) => (fertig = res)));
    const laufend = aendern(papierkorb(konten, 2, true, "läuft"));
    const zurueck = rueckgaengig();
    await vi.waitFor(() => expect(fertig).toBeDefined());
    verlaufLeeren();
    fertig([{ aenderungen: 1, letzte_id: 0 }]);
    await laufend;
    ausfuehren.mockClear();
    expect(await zurueck).toBeNull();
    expect(ausfuehren).not.toHaveBeenCalled();
  });

  it("nach einer gescheiterten Änderung funktioniert Rückgängig weiter (KAN-292)", async () => {
    await aendern(papierkorb(konten, 1, true, "erste"));
    ausfuehren.mockRejectedValueOnce(new Error("kaputt"));
    const kaputt = aendern(papierkorb(konten, 2, true, "zweite"));
    const zurueck = rueckgaengig();
    await expect(kaputt).rejects.toThrow("kaputt");
    expect(await zurueck).toBe("erste");
    expect(await rueckgaengig()).toBeNull();
  });

  it("nach dem Sperren gibt es nichts mehr zurückzunehmen", async () => {
    await aendern(papierkorb(konten, 4, true, "Konto entfernt"));
    verlaufLeeren();
    expect(await rueckgaengig()).toBeNull();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));
const imLauf = new Set<number>();
const lauf = { offen: false };
vi.mock("./aktualisieren", () => ({
  gemerkt: (id: number) => (imLauf.has(id) ? {} : null),
  laufLesen: async () => (lauf.offen ? {} : null),
}));

const { aendern, rueckgaengig, verlaufLeeren } = await import("./aenderungen");
const { anlageBearbeiten, anlageEntfernen, anlageInKonto, anlageInTyp, anlageZuGenau } = await import("./positionen");

const POSITION = {
  id: 5,
  konto_id: 1,
  typ_id: 2,
  name: "MSCI World",
  isin: null,
  waehrung: "EUR",
  erfassung: "einfach",
  zinssatz: null,
  beginn: null,
  faellig_am: null,
  notiz: null,
  reihenfolge: 3,
  im_papierkorb: 0,
  beendet_am: null,
};
const typ = (id: number, eingabeart: string) => ({ id, klasse_id: 1, name: `Typ ${id}`, eingabeart, vorlage: null, reihenfolge: 0, im_papierkorb: 0 });
const TYPEN = [typ(2, "stueck_kurs"), typ(3, "nennwert_kurs_prozent"), typ(4, "nur_betrag"), typ(6, "stueck_kurs")];
const ws = (id: number, datum: string, stueckzahl: string | null, kurs: string | null, betrag: number | null = null) => ({
  id,
  position_id: 5,
  datum,
  stueckzahl,
  kurs,
  betrag,
  umrechnungskurs: null,
});
const bu = (id: number, datum: string, art: string, stueckzahl: string | null, betrag: number) => ({ id, position_id: 5, datum, art, stueckzahl, betrag, im_papierkorb: 0 });

function datenbank(d: { position?: object; staende?: object[]; buchungen?: object[]; felder?: object[] } = {}) {
  abfrage.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes("FROM position WHERE id = ?")) return [{ ...POSITION, ...d.position }];
    if (sql.includes("FROM typ WHERE id = ?")) return TYPEN.filter((t) => t.id === params[0]);
    if (sql.includes("FROM wertstand WHERE position_id = ?")) return d.staende ?? [];
    if (sql.includes("FROM buchung WHERE position_id = ?")) return d.buchungen ?? [];
    if (sql.includes("FROM feld_wert")) return d.felder ?? [];
    throw new Error(`unerwartet: ${sql}`);
  });
}

const letzteBefehle = () => ausfuehren.mock.calls[ausfuehren.mock.calls.length - 1][0] as { sql: string; params: unknown[] }[];

beforeEach(() => {
  abfrage.mockReset();
  ausfuehren.mockReset();
  ausfuehren.mockResolvedValue([]);
  imLauf.clear();
  lauf.offen = false;
  verlaufLeeren();
});

describe("Anlage bearbeiten (KAN-148)", () => {
  it("Angaben und Feldwerte; Rückgängig stellt beides wieder her", async () => {
    datenbank({ felder: [{ position_id: 5, feld_id: 7, wert: "0.2" }] });
    await aendern(anlageBearbeiten(5, { name: "MSCI ACWI" }, [{ feld_id: 7, wert: null }, { feld_id: 8, wert: "x" }]));
    expect(letzteBefehle()).toEqual([
      { sql: "UPDATE position SET name = ? WHERE id = ?", params: ["MSCI ACWI", 5] },
      { sql: "DELETE FROM feld_wert WHERE position_id = ? AND feld_id = ?", params: [5, 7] },
      expect.objectContaining({ params: [5, 8, "x"] }),
    ]);
    await rueckgaengig();
    expect(letzteBefehle()).toEqual([
      { sql: "UPDATE position SET name = ? WHERE id = ?", params: ["MSCI World", 5] },
      expect.objectContaining({ params: [5, 7, "0.2"] }),
      { sql: "DELETE FROM feld_wert WHERE position_id = ? AND feld_id = ?", params: [5, 8] },
    ]);
  });
});

describe("Anlage verschieben", () => {
  it("in ein anderes Konto, dort ans Ende; Rückgängig holt Konto und Platz zurück (KAN-149)", async () => {
    datenbank();
    await aendern(anlageInKonto(5, 9, "Bank – Depot"));
    expect(letzteBefehle()[0].params).toEqual([9, 9, 5]);
    await rueckgaengig();
    expect(letzteBefehle()).toEqual([{ sql: "UPDATE position SET konto_id = ?, reihenfolge = ? WHERE id = ?", params: [1, 3, 5] }]);
  });

  it("Typ mit gleicher Eingabeart: nur der Typ ändert sich", async () => {
    datenbank();
    await aendern(anlageInTyp(5, 6, null));
    expect(letzteBefehle()).toEqual([{ sql: "UPDATE position SET typ_id = ? WHERE id = ?", params: [6, 5] }]);
  });

  it("Stück → Nennwert: Mengen × 100 in Wertständen und Buchungen", async () => {
    datenbank({ position: { erfassung: "genau" }, staende: [ws(10, "2026-01-01", "100", "98")], buchungen: [bu(20, "2026-01-01", "kauf", "100", 980000)] });
    await aendern(anlageInTyp(5, 3, null));
    expect(letzteBefehle().map((b) => b.params)).toEqual([
      [3, 5],
      ["10000", null, 10],
      ["kauf", "10000", 980000, 20],
    ]);
  });

  it("Wertpapier (genau) → Betrag: einfach, Beträge in den Ständen, Ein- und Auszahlungen", async () => {
    datenbank({
      position: { erfassung: "genau" },
      staende: [ws(10, "2026-01-01", "10", "100")],
      buchungen: [bu(20, "2026-01-01", "kauf", "10", 100000), bu(21, "2026-02-01", "verkauf", "5", 70000)],
    });
    await aendern(anlageInTyp(5, 4, null));
    expect(letzteBefehle().map((b) => b.params)).toEqual([
      [4, "einfach", 5],
      ["10", 100000, 10],
      ["einzahlung", null, 100000, 20],
      ["auszahlung", null, 70000, 21],
    ]);
    await rueckgaengig();
    expect(letzteBefehle().map((b) => b.params)).toEqual([
      [2, "genau", 5],
      ["10", null, 10],
      ["kauf", "10", 100000, 20],
      ["verkauf", "5", 70000, 21],
    ]);
  });

  it("Betrag → Wertpapier: neuer Wertstand mit Stückzahl und Kurs; ohne sie abgelehnt", async () => {
    datenbank({ position: { typ_id: 4 } });
    await expect(aendern(anlageInTyp(5, 2, null))).rejects.toThrow("Stückzahl und Kurs");
    ausfuehren.mockResolvedValueOnce([{}, { letzte_id: 77 }]);
    await aendern(anlageInTyp(5, 2, { datum: "2026-12-09", stueckzahl: "10", kurs: "100" }));
    expect(letzteBefehle()[1].params).toEqual([5, "2026-12-09", "10", "100", null, null]);
    await rueckgaengig();
    expect(letzteBefehle()[0]).toEqual({ sql: "DELETE FROM wertstand WHERE id = ?", params: [77] });
  });

  it("Betrag → Wertpapier nicht, solange „Werte aktualisieren“ offen ist (KAN-300)", async () => {
    datenbank({ position: { typ_id: 4 } });
    lauf.offen = true;
    await expect(aendern(anlageInTyp(5, 2, { datum: "2026-12-09", stueckzahl: "10", kurs: "100" }))).rejects.toThrow("Werte aktualisieren");
  });
});

describe("Einfach → genau (KAN-151)", () => {
  it("Ein- und Auszahlungen werden Käufe und Verkäufe; Rückgängig stellt die alten Buchungen mit ihrer id her", async () => {
    datenbank({
      staende: [ws(10, "2026-01-01", "10", "100"), ws(11, "2026-03-01", "15", "104")],
      buchungen: [bu(20, "2026-01-01", "einzahlung", null, 100000), bu(21, "2026-03-01", "einzahlung", null, 52000)],
    });
    ausfuehren.mockResolvedValueOnce([{}, {}, { letzte_id: 30 }, { letzte_id: 31 }, {}]);
    await aendern(anlageZuGenau(5));
    expect(letzteBefehle().map((b) => b.params)).toEqual([[20], [21], [5, "2026-01-01", "kauf", "10", 100000], [5, "2026-03-01", "kauf", "5", 52000], ["genau", 5]]);
    await rueckgaengig();
    expect(letzteBefehle().map((b) => b.params)).toEqual([[30], [31], [20, 5, "2026-01-01", "einzahlung", null, 100000], [21, 5, "2026-03-01", "einzahlung", null, 52000], ["einfach", 5]]);
  });

  it("nicht mitten in „Werte aktualisieren“ und nicht bei Betrags-Arten", async () => {
    datenbank();
    imLauf.add(5);
    await expect(aendern(anlageZuGenau(5))).rejects.toThrow("Werte aktualisieren");
    datenbank({ position: { typ_id: 4 } });
    await expect(aendern(anlageZuGenau(5))).rejects.toThrow("nur bei Wertpapieren");
    expect(ausfuehren).not.toHaveBeenCalled();
  });

  it("nicht ohne Stückzahl, sonst gäbe es keinen Kauf (KAN-300)", async () => {
    datenbank({ staende: [ws(10, "2026-01-01", null, null, 5000)], buchungen: [bu(20, "2026-01-01", "einzahlung", null, 5000)] });
    await expect(aendern(anlageZuGenau(5))).rejects.toThrow("keine Stückzahl");
    expect(ausfuehren).not.toHaveBeenCalled();
  });

  it("Stück → Nennwert nicht, wenn mehr als 2 Nachkommastellen herauskämen (KAN-300)", async () => {
    datenbank({ staende: [ws(10, "2026-01-01", "1.23456", "100")] });
    await expect(aendern(anlageInTyp(5, 3, null))).rejects.toThrow("nicht genau als Nennwert");
    expect(ausfuehren).not.toHaveBeenCalled();
  });
});

describe("Entfernen (KAN-152)", () => {
  it("legt die Anlage in den Papierkorb, Historie bleibt", () => {
    expect(anlageEntfernen({ id: 5, name: "MSCI World" }).befehle).toEqual([{ sql: "UPDATE position SET im_papierkorb = ? WHERE id = ?", params: [1, 5] }]);
  });
});

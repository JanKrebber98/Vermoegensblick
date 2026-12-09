import { beforeEach, describe, expect, it, vi } from "vitest";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));
const assistent = new Set<number>();
vi.mock("./aktualisieren", () => ({ vomAssistenten: (id: number) => assistent.has(id) }));

const { aendern, rueckgaengig, verlaufLeeren } = await import("./aenderungen");
const { buchungAendern, buchungAnlegen, buchungEntfernen, buchungZurueckholen, VOM_ASSISTENTEN } = await import("./buchungen");

type Zeile = { id: number; position_id: number; datum: string; art: string; stueckzahl: string; betrag: number; im_papierkorb: number };
const zeile = (id: number, datum: string, art: string, stueckzahl: string, betrag: number, im_papierkorb = 0): Zeile => ({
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
const POSITION = {
  id: 5,
  konto_id: 1,
  typ_id: 2,
  name: "MSCI World",
  isin: null,
  waehrung: "EUR",
  erfassung: "genau",
  zinssatz: null,
  beginn: null,
  faellig_am: null,
  notiz: null,
  reihenfolge: 0,
  im_papierkorb: 0,
  beendet_am: null,
};
const TYP = { id: 2, klasse_id: 1, name: "ETF", eingabeart: "stueck_kurs", vorlage: null, reihenfolge: 0, im_papierkorb: 0 };

/** Kleine Datenbank: alle Buchungen (auch im Papierkorb), die Anlage und ihr Typ. */
function datenbank(buchungen: Zeile[], position = POSITION) {
  abfrage.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes("FROM buchung WHERE id = ?")) return buchungen.filter((b) => b.id === params[0]);
    if (sql.includes("FROM buchung WHERE position_id = ? AND im_papierkorb = 0")) return buchungen.filter((b) => !b.im_papierkorb);
    if (sql.includes("FROM position WHERE id = ?")) return [position];
    if (sql.includes("FROM typ WHERE id = ?")) return [TYP];
    throw new Error(`unerwartet: ${sql}`);
  });
}

const letzteBefehle = () => ausfuehren.mock.calls[ausfuehren.mock.calls.length - 1][0] as { sql: string; params: unknown[] }[];

beforeEach(() => {
  abfrage.mockReset();
  ausfuehren.mockReset();
  ausfuehren.mockResolvedValue([{ aenderungen: 1, letzte_id: 0 }]);
  assistent.clear();
  verlaufLeeren();
});

describe("Buchungen speichern (KAN-30)", () => {
  it("neuer Verkauf: geprüft gegen die Buchungen in der Datenbank, Rückgängig entfernt ihn", async () => {
    datenbank([KAUF]);
    ausfuehren.mockResolvedValueOnce([{ aenderungen: 1, letzte_id: 9 }]);
    await aendern(buchungAnlegen(anlage, { datum: "2026-03-01", art: "verkauf", stueckzahl: "10", betrag: 120000 }));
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
    datenbank([KAUF]);
    await expect(aendern(buchungAnlegen(anlage, { datum: "2026-03-01", art: "verkauf", stueckzahl: "11", betrag: 1 }))).rejects.toThrow(
      "hattest aber nur 10 Stück",
    );
    expect(ausfuehren).not.toHaveBeenCalled();
  });

  it("ändern: Rückgängig setzt die alten Angaben zurück", async () => {
    datenbank([KAUF, VERKAUF]);
    await aendern(buchungAendern(anlage, 1, { datum: "2026-01-02", art: "kauf", stueckzahl: "12", betrag: 110000 }));
    expect(letzteBefehle()[0]).toEqual({
      sql: "UPDATE buchung SET datum = ?, art = ?, stueckzahl = ?, betrag = ? WHERE id = ?",
      params: ["2026-01-02", "kauf", "12", 110000, 1],
    });
    await rueckgaengig();
    expect(letzteBefehle()[0].params).toEqual(["2026-01-01", "kauf", "10", 100000, 1]);
  });

  it("ändern so, dass der Verkauf nicht mehr gedeckt ist: abgelehnt", async () => {
    datenbank([KAUF, VERKAUF]);
    await expect(aendern(buchungAendern(anlage, 1, { datum: "2026-01-01", art: "kauf", stueckzahl: "3", betrag: 1 }))).rejects.toThrow("4 Stück verkaufen");
    expect(ausfuehren).not.toHaveBeenCalled();
  });

  it("entfernen legt in den Papierkorb; den Kauf unter einem Verkauf nicht", async () => {
    datenbank([KAUF, VERKAUF]);
    await aendern(buchungEntfernen(anlage, 2));
    expect(letzteBefehle()).toEqual([{ sql: "UPDATE buchung SET im_papierkorb = ? WHERE id = ?", params: [1, 2] }]);
    await expect(aendern(buchungEntfernen(anlage, 1))).rejects.toThrow("0 Stück");
  });

  it("schon im Papierkorb (Doppelklick): nichts passiert (KAN-298)", async () => {
    datenbank([KAUF, { ...VERKAUF, im_papierkorb: 1 }]);
    await expect(aendern(buchungEntfernen(anlage, 2))).rejects.toThrow("gibt es nicht mehr");
    expect(ausfuehren).not.toHaveBeenCalled();
  });

  it("Buchungen des laufenden Werte-Assistenten ändert nur der Assistent (KAN-298)", async () => {
    datenbank([KAUF, VERKAUF]);
    assistent.add(2);
    await expect(aendern(buchungEntfernen(anlage, 2))).rejects.toThrow(VOM_ASSISTENTEN);
    await expect(aendern(buchungAendern(anlage, 2, { datum: "2026-02-01", art: "verkauf", stueckzahl: "1", betrag: 1 }))).rejects.toThrow(VOM_ASSISTENTEN);
    expect(ausfuehren).not.toHaveBeenCalled();
  });

  it("Anlage im Papierkorb: nichts eintragen (KAN-298)", async () => {
    datenbank([KAUF], { ...POSITION, im_papierkorb: 1 });
    await expect(aendern(buchungAnlegen(anlage, { datum: "2026-03-01", art: "kauf", stueckzahl: "1", betrag: 1 }))).rejects.toThrow("liegt im Papierkorb");
    expect(ausfuehren).not.toHaveBeenCalled();
  });

  it("zurückholen prüft den Bestand an der alten Stelle", async () => {
    // Verkauf liegt im Papierkorb, der Kauf ist inzwischen auf 3 Stück geändert
    datenbank([{ ...KAUF, stueckzahl: "3" }, { ...VERKAUF, im_papierkorb: 1 }]);
    await expect(aendern(buchungZurueckholen(2))).rejects.toThrow("4 Stück verkaufen");

    datenbank([KAUF, { ...VERKAUF, im_papierkorb: 1 }]);
    await aendern(buchungZurueckholen(2));
    expect(letzteBefehle()).toEqual([{ sql: "UPDATE buchung SET im_papierkorb = ? WHERE id = ?", params: [0, 2] }]);
  });

  it("zurückholen: nicht, wenn die Buchung schon zurück ist oder die Anlage im Papierkorb liegt (KAN-298)", async () => {
    datenbank([KAUF, VERKAUF]);
    await expect(aendern(buchungZurueckholen(2))).rejects.toThrow("nicht mehr im Papierkorb");
    datenbank([KAUF, { ...VERKAUF, im_papierkorb: 1 }], { ...POSITION, im_papierkorb: 1 });
    await expect(aendern(buchungZurueckholen(2))).rejects.toThrow("liegt im Papierkorb");
    expect(ausfuehren).not.toHaveBeenCalled();
  });
});

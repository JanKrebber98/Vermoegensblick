import { beforeEach, describe, expect, it, vi } from "vitest";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));

const { ausZeile, buchungen, feldDefinitionen, feldWerte, konten, positionen, schemata, speichern, wertstaende } = await import(
  "./tabellen"
);

beforeEach(() => {
  abfrage.mockReset();
  ausfuehren.mockReset();
});

describe("Zeile → Objekt", () => {
  it("wandelt eine Position um: Ja/Nein, leere Werte, Dezimaltext", () => {
    const zeile = {
      id: 7,
      konto_id: 1,
      typ_id: 3,
      name: "Festgeld 2027",
      isin: null,
      waehrung: "EUR",
      erfassung: "einfach",
      zinssatz: "3.25",
      beginn: "2026-01-01",
      faellig_am: "2027-01-01",
      notiz: null,
      reihenfolge: 0,
      im_papierkorb: 0,
      beendet_am: null,
    };
    expect(ausZeile("position", schemata.position, zeile)).toEqual({ ...zeile, im_papierkorb: false });
  });

  it("wandelt die Auswahlwerte eines Feldes aus JSON in eine Liste", () => {
    const fd = ausZeile("feld_definition", schemata.feld_definition, {
      id: 1,
      typ_id: 2,
      schluessel: "art",
      name: "Ausschüttung",
      feldart: "auswahl",
      auswahlwerte: '["ausschüttend","thesaurierend"]',
      in_tabelle_zeigen: 1,
      reihenfolge: 0,
      im_papierkorb: 0,
    });
    expect(fd.auswahlwerte).toEqual(["ausschüttend", "thesaurierend"]);
    expect(fd.in_tabelle_zeigen).toBe(true);
  });

  it("liefert ohne Typangabe die richtigen Feldtypen (KAN-290)", () => {
    const k = ausZeile("konto", schemata.konto, { id: 1, profil_id: 1, bank: "B", name: "N", reihenfolge: 0, notiz: null, im_papierkorb: 0 });
    const id: number = k.id;
    const imPapierkorb: boolean = k.im_papierkorb;
    expect([id, imPapierkorb]).toEqual([1, false]);
  });

  it("meldet unerwartete Werte mit Tabelle und Spalte", () => {
    const kaputt = { id: 1, position_id: 1, datum: "2026-11-15", stueckzahl: "10", kurs: "10.5", betrag: 10.5, umrechnungskurs: null };
    expect(() => ausZeile("wertstand", schemata.wertstand, kaputt)).toThrow("wertstand.betrag: Betrag in ganzen Cent");
  });

  it("ein Wertstand passt direkt in den Rechenkern", () => {
    const w = ausZeile("wertstand", schemata.wertstand, {
      id: 1,
      position_id: 1,
      datum: "2026-11-15",
      stueckzahl: "10",
      kurs: "10.5",
      betrag: null,
      umrechnungskurs: null,
    });
    expect(w).toMatchObject({ datum: "2026-11-15", stueckzahl: "10", kurs: "10.5", betrag: null });
  });
});

describe("Lesen", () => {
  it("filtert den Papierkorb standardmäßig aus und sortiert nach Reihenfolge", async () => {
    abfrage.mockResolvedValue([{ id: 1, profil_id: 1, bank: "Comdirect", name: "Depot", reihenfolge: 0, notiz: null, im_papierkorb: 0 }]);
    const k = await konten.alle();
    expect(abfrage).toHaveBeenCalledWith(
      "SELECT id, profil_id, bank, name, reihenfolge, notiz, im_papierkorb FROM konto WHERE im_papierkorb = 0 ORDER BY reihenfolge, id",
      [],
    );
    expect(k[0].im_papierkorb).toBe(false);
  });

  it("liest mit Papierkorb, wenn gewünscht", () => {
    expect(konten.abfrageBefehl({ mitPapierkorb: true }).sql).not.toContain("im_papierkorb = 0");
  });

  it("filtert nach Spalten, Werte gehen als Parameter", () => {
    const b = positionen.abfrageBefehl({ wo: { konto_id: 4 } });
    expect(b.sql).toContain("WHERE konto_id = ? AND im_papierkorb = 0");
    expect(b.params).toEqual([4]);
  });

  it("Filter auf leer wird zu IS NULL (KAN-290)", () => {
    const b = konten.abfrageBefehl({ wo: { notiz: null } });
    expect(b.sql).toContain("WHERE notiz IS NULL AND im_papierkorb = 0");
    expect(b.params).toEqual([]);
  });

  it("Filter nach id ist erlaubt (KAN-290)", () => {
    expect(positionen.abfrageBefehl({ wo: { id: 3 } }).params).toEqual([3]);
  });

  it("geerbte Objekt-Schlüssel sind keine Spalten (KAN-290)", () => {
    expect(() => konten.abfrageBefehl({ wo: JSON.parse('{"toString":1}') })).toThrow("unbekannte Spalte toString");
    expect(() => konten.aendern(1, JSON.parse('{"constructor":1}'))).toThrow("unbekannte Spalte constructor");
  });

  it("Feldwerte von Feldern im Papierkorb werden ausgefiltert (KAN-290)", async () => {
    abfrage.mockResolvedValue([]);
    await feldWerte.fuerPosition(7);
    expect(abfrage.mock.calls[0][0]).toContain("im_papierkorb = 0");
  });

  it("Feldwerte aller Positionen ohne Felder im Papierkorb (KAN-64)", async () => {
    abfrage.mockResolvedValue([{ position_id: 7, feld_id: 2, wert: "0.2" }]);
    expect(await feldWerte.alle()).toEqual([{ position_id: 7, feld_id: 2, wert: "0.2" }]);
    expect(abfrage.mock.calls[0][0]).toContain("fd.im_papierkorb = 0");
  });

  it("Wertstände und Buchungen nach Datum und id, wie der Rechenkern es erwartet", () => {
    expect(wertstaende.abfrageBefehl({ wo: { position_id: 2 } }).sql).toMatch(/WHERE position_id = \? ORDER BY datum, id$/);
    expect(buchungen.abfrageBefehl().sql).toMatch(/ORDER BY datum, id$/);
  });

  it("nachId liest auch aus dem Papierkorb und liefert null, wenn es nichts gibt", async () => {
    abfrage.mockResolvedValue([]);
    expect(await konten.nachId(99)).toBeNull();
    expect(abfrage.mock.calls[0][0]).toMatch(/WHERE id = \?$/);
  });
});

describe("Schreiben", () => {
  it("legt einen Wertstand an, Cent als Ganzzahl und Kurs als Text", () => {
    const b = wertstaende.anlegen({
      position_id: 2,
      datum: "2026-11-30",
      stueckzahl: "10",
      kurs: "10.5",
      betrag: null,
      umrechnungskurs: null,
    });
    expect(b).toEqual({
      sql: "INSERT INTO wertstand (position_id, datum, stueckzahl, kurs, betrag, umrechnungskurs) VALUES (?, ?, ?, ?, ?, ?)",
      params: [2, "2026-11-30", "10", "10.5", null, null],
    });
  });

  it("lehnt eine Kommazahl als Betrag ab, bevor etwas an die Datenbank geht", () => {
    expect(() =>
      buchungen.anlegen({ position_id: 2, datum: "2026-11-30", art: "kauf", stueckzahl: "5", betrag: 52.5 }),
    ).toThrow("buchung.betrag");
  });

  it("lehnt einen negativen Buchungsbetrag ab", () => {
    expect(() =>
      buchungen.anlegen({ position_id: 2, datum: "2026-11-30", art: "einzahlung", stueckzahl: null, betrag: -100 }),
    ).toThrow("Betrag ≥ 0");
  });

  it("ändert nur die angegebenen Felder", () => {
    expect(positionen.aendern(7, { name: "Neu", erfassung: "genau" })).toEqual({
      sql: "UPDATE position SET name = ?, erfassung = ? WHERE id = ?",
      params: ["Neu", "genau", 7],
    });
  });

  it("lehnt unbekannte Spalten, die id und leere Änderungen ab", () => {
    expect(() => positionen.aendern(7, { gibtsnicht: 1 } as never)).toThrow("unbekannte Spalte gibtsnicht");
    expect(() => positionen.aendern(7, { id: 8 } as never)).toThrow("die id wird nicht geschrieben");
    expect(() => positionen.aendern(7, {})).toThrow("keine Änderung");
  });

  it("speichert Ja/Nein als 0/1 und Listen als JSON", () => {
    const b = feldDefinitionen.aendern(1, { in_tabelle_zeigen: true, auswahlwerte: ["a", "b"] });
    expect(b.params).toEqual([1, '["a","b"]', 1]);
  });

  it("Papierkorb: hineinlegen und zurückholen, nichts wird gelöscht", () => {
    expect(positionen.inPapierkorb(7)).toEqual({ sql: "UPDATE position SET im_papierkorb = ? WHERE id = ?", params: [1, 7] });
    expect(positionen.inPapierkorb(7, false).params).toEqual([0, 7]);
  });

  it("Buchungen kommen in den Papierkorb und zählen dort nicht mehr (KAN-30)", () => {
    expect(buchungen.inPapierkorb(3)).toEqual({ sql: "UPDATE buchung SET im_papierkorb = ? WHERE id = ?", params: [1, 3] });
    expect(buchungen.abfrageBefehl({ wo: { position_id: 2 } }).sql).toBe(
      "SELECT id, position_id, datum, art, stueckzahl, betrag, im_papierkorb FROM buchung WHERE position_id = ? AND im_papierkorb = 0 ORDER BY datum, id",
    );
  });

  it("lehnt negative Stückzahl und negativen Kurs ab (KAN-290)", () => {
    expect(() =>
      buchungen.anlegen({ position_id: 2, datum: "2026-11-30", art: "kauf", stueckzahl: "-5", betrag: 100 }),
    ).toThrow("buchung.stueckzahl");
    expect(() =>
      wertstaende.anlegen({ position_id: 2, datum: "2026-11-30", stueckzahl: "5", kurs: "-1", betrag: null, umrechnungskurs: null }),
    ).toThrow("wertstand.kurs");
  });

  it("ein negativer Zinssatz ist erlaubt", () => {
    expect(positionen.aendern(1, { zinssatz: "-0.5" }).params).toEqual(["-0.5", 1]);
  });

  it("Feldwerte werden gesetzt oder überschrieben", () => {
    const b = feldWerte.setzen({ position_id: 7, feld_id: 2, wert: "0.20" });
    expect(b.sql).toContain("ON CONFLICT (position_id, feld_id) DO UPDATE");
    expect(b.params).toEqual([7, 2, "0.20"]);
  });

  it("Feldwerte: Parameter immer in Spaltenreihenfolge, egal wie das Objekt sortiert ist (KAN-289)", () => {
    const b = feldWerte.setzen({ wert: "x", feld_id: 2, position_id: 7 });
    expect(b.params).toEqual([7, 2, "x"]);
  });

  it("Feldwerte: ein fehlender Wert wird zu null statt zu einem fehlenden Parameter (KAN-289)", () => {
    expect(feldWerte.setzen({ position_id: 7, feld_id: 2, wert: undefined as never }).params).toEqual([7, 2, null]);
  });

  it("speichern schickt zusammengehörige Befehle in einem Aufruf (eine Transaktion)", async () => {
    ausfuehren.mockResolvedValue([]);
    const w = wertstaende.anlegen({ position_id: 2, datum: "2026-12-31", stueckzahl: "15", kurs: "10.5", betrag: null, umrechnungskurs: null });
    const b = buchungen.anlegen({ position_id: 2, datum: "2026-12-31", art: "einzahlung", stueckzahl: null, betrag: 5250 });
    await speichern(w, b);
    expect(ausfuehren).toHaveBeenCalledTimes(1);
    expect(ausfuehren).toHaveBeenCalledWith([w, b]);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Befehl } from "../db";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));

const { rueckgaengig, verlaufLeeren } = await import("./aenderungen");
const { gedaechtnisLeeren, gemerkt, karteSpeichern, laufBeenden, laufLesen, laufStarten, ohneEigeneZeilen } = await import("./aktualisieren");
const { LEERE_KARTE } = await import("../aktualisieren");
import type { AnlageDaten, KartenErgebnis } from "../aktualisieren";

const HEUTE = "2026-12-08";

const positionZeile = {
  id: 5,
  konto_id: 1,
  typ_id: 4,
  name: "Festgeld 1 Jahr",
  isin: null,
  waehrung: "EUR",
  erfassung: "einfach",
  zinssatz: "3",
  beginn: "2025-12-01",
  faellig_am: "2026-12-01",
  notiz: null,
  reihenfolge: 0,
  im_papierkorb: 0,
  beendet_am: null,
};

const anlage: AnlageDaten = {
  position: { ...positionZeile, erfassung: "einfach", im_papierkorb: false },
  typ: { id: 4, name: "Festgeld", eingabeart: "betrag_zins_laufzeit" },
  konto: { id: 1, bank: "Bank", name: "Konto", reihenfolge: 0 },
  klasse: null,
  staende: [{ id: 10, position_id: 5, datum: "2025-12-01", stueckzahl: null, kurs: null, betrag: 1000000, umrechnungskurs: null }],
  buchungen: [{ id: 20, position_id: 5, datum: "2025-12-01", art: "einzahlung", stueckzahl: null, betrag: 1000000 }],
};

const ausgezahlt: KartenErgebnis = {
  wertstand: { datum: HEUTE, stueckzahl: null, kurs: null, betrag: 0, umrechnungskurs: null },
  buchungen: [{ datum: HEUTE, art: "auszahlung", stueckzahl: null, betrag: 1030000 }],
  position: { beendet_am: HEUTE },
  ziel: { position_id: 9, buchung: { datum: HEUTE, art: "einzahlung", stueckzahl: null, betrag: 1030000 } },
  text: "Umgebucht",
};

const letzteBefehle = () => ausfuehren.mock.calls[ausfuehren.mock.calls.length - 1][0] as Befehl[];

/** Antworten der Datenbank je SQL: Position lesen, gemerkte Zeilen prüfen. */
function datenbank(zeilen: { wertstand?: unknown[]; buchung?: Record<number, unknown> } = {}) {
  abfrage.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes("FROM position WHERE id = ?")) return [positionZeile];
    if (sql.includes("FROM wertstand WHERE id = ?")) return zeilen.wertstand ?? [];
    if (sql.includes("FROM buchung WHERE id = ?")) {
      const z = zeilen.buchung?.[params[0] as number];
      return z ? [z] : [];
    }
    if (sql.includes("MAX(id)")) return [{ max: 41 }];
    if (sql.includes("FROM einstellung")) return [{ wert: JSON.stringify({ begonnen: HEUTE, wertstand_ab: 41 }) }];
    throw new Error(`unerwartet: ${sql}`);
  });
}

beforeEach(() => {
  abfrage.mockReset();
  ausfuehren.mockReset();
  verlaufLeeren();
  gedaechtnisLeeren();
});

describe("Lauf (KAN-48)", () => {
  it("merkt Start und größte Wertstand-id; Abschluss merkt das Datum und vergisst den Lauf", async () => {
    datenbank();
    ausfuehren.mockResolvedValue([{ aenderungen: 1, letzte_id: 0 }]);
    expect(await laufStarten(HEUTE)).toEqual({ begonnen: HEUTE, wertstand_ab: 41 });
    expect(letzteBefehle()[0].params).toEqual(["aktualisierung_lauf", '{"begonnen":"2026-12-08","wertstand_ab":41}']);
    expect(await laufLesen()).toEqual({ begonnen: HEUTE, wertstand_ab: 41 });
    await laufBeenden(HEUTE);
    expect(letzteBefehle().map((b) => b.params)).toEqual([["letzte_aktualisierung", HEUTE], ["aktualisierung_lauf"]]);
  });

  it("ein kaputter Eintrag gilt als kein Lauf", async () => {
    abfrage.mockResolvedValue([{ wert: "{kaputt" }]);
    expect(await laufLesen()).toBeNull();
  });
});

describe("Karte speichern (KAN-44, KAN-46)", () => {
  it("eine Änderung: Anlage beendet, Wertstand, Auszahlung, Einzahlung im Ziel; Rückgängig nimmt alles zurück", async () => {
    datenbank();
    ausfuehren.mockResolvedValueOnce([{}, { letzte_id: 50 }, { letzte_id: 60 }, { letzte_id: 61 }]);
    await karteSpeichern(anlage, "festgeld", { ...LEERE_KARTE, festgeld: "umgebucht", ziel: 9 }, ausgezahlt);

    const [pos, ws, aus, ein] = letzteBefehle();
    expect(pos).toEqual({ sql: "UPDATE position SET beendet_am = ? WHERE id = ?", params: [HEUTE, 5] });
    expect(ws).toEqual({
      sql: "INSERT INTO wertstand (position_id, datum, stueckzahl, kurs, betrag, umrechnungskurs) VALUES (?, ?, ?, ?, ?, ?)",
      params: [5, HEUTE, null, null, 0, null],
    });
    expect(aus.params).toEqual([5, HEUTE, "auszahlung", null, 1030000]);
    expect(ein.params).toEqual([9, HEUTE, "einzahlung", null, 1030000]);
    expect(gemerkt(5)).toMatchObject({ wertstand: { id: 50 }, buchungen: [{ id: 60 }], ziel: { id: 61, position_id: 9 }, positionVorher: { beendet_am: null } });

    ausfuehren.mockResolvedValue([]);
    await rueckgaengig();
    expect(letzteBefehle()).toEqual([
      { sql: "DELETE FROM wertstand WHERE id = ?", params: [50] },
      { sql: "DELETE FROM buchung WHERE id = ?", params: [60] },
      { sql: "DELETE FROM buchung WHERE id = ?", params: [61] },
      { sql: "UPDATE position SET beendet_am = ? WHERE id = ?", params: [null, 5] },
    ]);
  });

  it("Korrektur nach „Zurück“: ersetzt die eigenen Zeilen und stellt die Anlage zuerst wieder her", async () => {
    datenbank();
    ausfuehren.mockResolvedValueOnce([{}, { letzte_id: 50 }, { letzte_id: 60 }, { letzte_id: 61 }]);
    await karteSpeichern(anlage, "festgeld", { ...LEERE_KARTE, festgeld: "umgebucht", ziel: 9 }, ausgezahlt);
    const g = gemerkt(5)!;

    // Grundlage der Korrektur: ohne die eigenen Zeilen, mit den Angaben von vor dem Lauf
    const basis = ohneEigeneZeilen({ ...anlage, staende: [...anlage.staende, g.wertstand], buchungen: [...anlage.buchungen, ...g.buchungen] });
    expect(basis.staende.map((s) => s.id)).toEqual([10]);
    expect(basis.buchungen.map((b) => b.id)).toEqual([20]);

    // Jetzt doch verlängert
    datenbank({ wertstand: [g.wertstand], buchung: { 60: g.buchungen[0], 61: g.ziel } });
    ausfuehren.mockResolvedValueOnce([{}, {}, {}, {}, { letzte_id: 70 }]);
    await karteSpeichern(anlage, "festgeld", { ...LEERE_KARTE, festgeld: "verlaengert" }, {
      wertstand: { datum: HEUTE, stueckzahl: null, kurs: null, betrag: 1030000, umrechnungskurs: null },
      buchungen: [],
      position: { beginn: "2026-12-01", faellig_am: "2027-12-01", zinssatz: "2.5" },
      ziel: null,
      text: "Verlängert",
    });
    const befehle = letzteBefehle();
    expect(befehle.slice(0, 3)).toEqual([
      { sql: "DELETE FROM wertstand WHERE id = ?", params: [50] },
      { sql: "DELETE FROM buchung WHERE id = ?", params: [60] },
      { sql: "DELETE FROM buchung WHERE id = ?", params: [61] },
    ]);
    // beendet_am zurück auf leer, dazu die neue Laufzeit
    expect(befehle[3]).toEqual({
      sql: "UPDATE position SET beendet_am = ?, beginn = ?, faellig_am = ?, zinssatz = ? WHERE id = ?",
      params: [null, "2026-12-01", "2027-12-01", "2.5", 5],
    });
    expect(befehle[4].params).toEqual([5, HEUTE, null, null, 1030000, null]);
    expect(gemerkt(5)).toMatchObject({ wertstand: { id: 70 }, buchungen: [], ziel: null, positionVorher: { beendet_am: null } });

    // Rückgängig stellt die erste Fassung mit ihren ids wieder her
    ausfuehren.mockResolvedValue([]);
    await rueckgaengig();
    const zurueck = letzteBefehle();
    expect(zurueck[0]).toEqual({ sql: "DELETE FROM wertstand WHERE id = ?", params: [70] });
    expect(zurueck.slice(2).map((b) => b.params?.[0])).toEqual([50, 60, 61]);
    expect(zurueck[2].sql).toContain("INSERT INTO wertstand (id, position_id");
  });

  it("hat „Rückgängig“ die Karte schon zurückgenommen, wird nichts gelöscht", async () => {
    datenbank();
    ausfuehren.mockResolvedValueOnce([{}, { letzte_id: 50 }, { letzte_id: 60 }, { letzte_id: 61 }]);
    await karteSpeichern(anlage, "festgeld", { ...LEERE_KARTE, festgeld: "umgebucht", ziel: 9 }, ausgezahlt);
    datenbank({ wertstand: [] });
    ausfuehren.mockResolvedValueOnce([{}, { letzte_id: 50 }, { letzte_id: 60 }, { letzte_id: 61 }]);
    await karteSpeichern(anlage, "festgeld", { ...LEERE_KARTE, festgeld: "umgebucht", ziel: 9 }, ausgezahlt);
    expect(letzteBefehle().some((b) => b.sql.startsWith("DELETE"))).toBe(false);
  });
});

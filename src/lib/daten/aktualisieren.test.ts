import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Befehl } from "../db";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));

const { rueckgaengig, verlaufLeeren } = await import("./aenderungen");
const { gedaechtnisAbgleichen, gedaechtnisLeeren, gemerkt, karteSpeichern, laufBeenden, laufLesen, laufStarten, ohneEigeneZeilen } = await import("./aktualisieren");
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
  buchungen: [{ id: 20, position_id: 5, datum: "2025-12-01", art: "einzahlung", stueckzahl: null, betrag: 1000000, im_papierkorb: false }],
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
      // Wie aus SQLite: Ja/Nein als 0/1
      const z = zeilen.buchung?.[params[0] as number] as Record<string, unknown> | undefined;
      return z ? [{ ...z, im_papierkorb: z.im_papierkorb ? 1 : 0 }] : [];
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
      sql: "UPDATE position SET beginn = ?, faellig_am = ?, zinssatz = ?, beendet_am = ? WHERE id = ?",
      params: ["2026-12-01", "2027-12-01", "2.5", null, 5],
    });
    expect(befehle[4].params).toEqual([5, HEUTE, null, null, 1030000, null]);
    // Alle je geänderten Felder mit ihrem Stand vor dem Lauf (KAN-297)
    expect(gemerkt(5)).toMatchObject({
      wertstand: { id: 70 },
      buchungen: [],
      ziel: null,
      positionVorher: { beendet_am: null, beginn: "2025-12-01", faellig_am: "2026-12-01", zinssatz: "3" },
    });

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

  it("„Rückgängig“ oben, dann wieder Speichern: keine doppelten Buchungen (KAN-297)", async () => {
    const tagesgeld: AnlageDaten = {
      ...anlage,
      position: { ...anlage.position, id: 7, name: "Tagesgeld" },
      typ: { id: 6, name: "Tagesgeld", eingabeart: "betrag_zins" },
      staende: [{ id: 11, position_id: 7, datum: "2026-11-03", stueckzahl: null, kurs: null, betrag: 500000, umrechnungskurs: null }],
      buchungen: [],
    };
    const mit = (betrag: number): KartenErgebnis => ({
      wertstand: { datum: HEUTE, stueckzahl: null, kurs: null, betrag: 500000 + betrag, umrechnungskurs: null },
      buchungen: [{ datum: HEUTE, art: "einzahlung", stueckzahl: null, betrag }],
      position: null,
      ziel: null,
      text: "",
    });
    const geladen = (w: { id: number; betrag: number }, b: { id: number; betrag: number }): AnlageDaten => ({
      ...tagesgeld,
      staende: [...tagesgeld.staende, { id: w.id, position_id: 7, datum: HEUTE, stueckzahl: null, kurs: null, betrag: w.betrag, umrechnungskurs: null }],
      buchungen: [{ id: b.id, position_id: 7, datum: HEUTE, art: "einzahlung", stueckzahl: null, betrag: b.betrag, im_papierkorb: false }],
    });

    // 1. Speichern: eingezahlt 500 €
    datenbank();
    ausfuehren.mockResolvedValueOnce([{ letzte_id: 50 }, { letzte_id: 60 }]);
    await karteSpeichern(tagesgeld, "betrag", { ...LEERE_KARTE, bewegung: "ein", bewegungBetrag: "500" }, mit(50000));
    const erste = gemerkt(7)!;
    // 2. Korrektur auf 600 €: ersetzt 50/60 durch 51/61
    datenbank({ wertstand: [erste.wertstand], buchung: { 60: erste.buchungen[0] } });
    ausfuehren.mockResolvedValueOnce([{}, {}, { letzte_id: 51 }, { letzte_id: 61 }]);
    await karteSpeichern(tagesgeld, "betrag", { ...LEERE_KARTE, bewegung: "ein", bewegungBetrag: "600" }, mit(60000));
    expect(gemerkt(7)!.wertstand.id).toBe(51);
    // 3. „Rückgängig“ oben holt 50/60 zurück; nach dem Laden gilt wieder die erste Fassung
    gedaechtnisAbgleichen([geladen({ id: 50, betrag: 550000 }, { id: 60, betrag: 50000 })]);
    expect(gemerkt(7)).toBe(erste);
    // 4. Noch einmal korrigiert: ersetzt 50/60, statt zusätzlich zu buchen
    datenbank({ wertstand: [erste.wertstand], buchung: { 60: erste.buchungen[0] } });
    ausfuehren.mockResolvedValueOnce([{}, {}, { letzte_id: 52 }, { letzte_id: 62 }]);
    await karteSpeichern(tagesgeld, "betrag", { ...LEERE_KARTE, bewegung: "ein", bewegungBetrag: "700" }, mit(70000));
    expect(letzteBefehle().slice(0, 2)).toEqual([
      { sql: "DELETE FROM wertstand WHERE id = ?", params: [50] },
      { sql: "DELETE FROM buchung WHERE id = ?", params: [60] },
    ]);
    // 5. Auch das erste Speichern zurückgenommen: die Anlage ist vergessen, „Weiter“ speichert neu
    gedaechtnisAbgleichen([tagesgeld]);
    expect(gemerkt(7)).toBeNull();
  });
});

describe("Karte im genauen Weg: Bestand mit den Käufen und Verkäufen aus der Liste (KAN-298)", () => {
  const depot: AnlageDaten = {
    ...anlage,
    position: { ...anlage.position, erfassung: "genau" },
    typ: { id: 4, name: "ETF", eingabeart: "stueck_kurs" },
    staende: [],
    buchungen: [],
  };
  const verkauf5: KartenErgebnis = {
    wertstand: { datum: HEUTE, stueckzahl: "5", kurs: "100", betrag: null, umrechnungskurs: null },
    buchungen: [{ datum: HEUTE, art: "verkauf", stueckzahl: "5", betrag: 50000 }],
    position: null,
    ziel: null,
    text: "Kurs",
  };
  function mitBuchungen(liste: unknown[]) {
    abfrage.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM position WHERE id = ?")) return [{ ...positionZeile, erfassung: "genau" }];
      if (sql.includes("FROM buchung WHERE position_id = ?")) return liste;
      throw new Error(`unerwartet: ${sql}`);
    });
  }
  const kauf = (id: number, stueck: string) => ({ id, position_id: 5, datum: "2026-01-01", art: "kauf", stueckzahl: stueck, betrag: 1000, im_papierkorb: 0 });

  it("speichert, wenn der Verkauf gedeckt ist", async () => {
    mitBuchungen([kauf(1, "10")]);
    ausfuehren.mockResolvedValueOnce([{ letzte_id: 50 }, { letzte_id: 60 }]);
    await karteSpeichern(depot, "wertpapier", LEERE_KARTE, verkauf5);
    expect(ausfuehren).toHaveBeenCalledOnce();
  });

  it("lehnt ab, wenn danach mehr verkauft wäre als vorhanden", async () => {
    mitBuchungen([kauf(1, "3")]);
    await expect(karteSpeichern(depot, "wertpapier", LEERE_KARTE, verkauf5)).rejects.toThrow("5 Stück verkaufen, hattest aber nur 3 Stück");
    expect(ausfuehren).not.toHaveBeenCalled();
  });
});

import { describe, expect, it, vi } from "vitest";
import type { Param, Zeile } from "../db";

// Die offenen Daten dürfen beim Rechnen über eine Sicherung nicht gelesen werden
const abfrage = vi.fn(() => Promise.reject(new Error("offene Daten gelesen")));
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...(a as [])) } }));

const { gesamtvermoegenIn } = await import("./uebersicht");

/** Eine Sicherung als Tabellen; gelesen wird anhand von `FROM <tabelle>`. */
function sicherung(tabellen: Record<string, Zeile[]>) {
  const gelesen: string[] = [];
  const quelle = async (sql: string, _params: Param[] = []) => {
    const name = /FROM (\w+)/.exec(sql)![1];
    gelesen.push(name);
    return tabellen[name] ?? [];
  };
  return { quelle, gelesen };
}

const konto = { id: 1, profil_id: 1, bank: "Bank", name: "Konto", reihenfolge: 0, notiz: null, im_papierkorb: 0 };
const klasse = (id: number, zaehlt_als: string) => ({ id, name: `Klasse ${id}`, farbe: "#000", reihenfolge: id, topf_id: null, zaehlt_als, im_papierkorb: 0 });
const typ = (id: number, klasse_id: number) => ({ id, klasse_id, name: `Typ ${id}`, eingabeart: "betrag_zins", vorlage: null, reihenfolge: 0, im_papierkorb: 0 });
const position = (id: number, typ_id: number) => ({
  id,
  konto_id: 1,
  typ_id,
  name: `Anlage ${id}`,
  isin: null,
  waehrung: "EUR",
  erfassung: "einfach",
  zinssatz: null,
  beginn: null,
  faellig_am: null,
  notiz: null,
  reihenfolge: id,
  im_papierkorb: 0,
  beendet_am: null,
});
const stand = (id: number, position_id: number, datum: string, betrag: number) => ({
  id,
  position_id,
  datum,
  stueckzahl: null,
  kurs: null,
  betrag,
  umrechnungskurs: null,
});

describe("Gesamtvermögen in einer Sicherung (KAN-69)", () => {
  it("rechnet wie die Übersicht zum Tag der Sicherung: Vermögen minus Schulden, spätere Stände zählen nicht", async () => {
    const { quelle, gelesen } = sicherung({
      konto: [konto],
      klasse: [klasse(1, "vermoegen"), klasse(2, "schuld")],
      typ: [typ(1, 1), typ(2, 2)],
      position: [position(1, 1), position(2, 2)],
      wertstand: [stand(1, 1, "2026-11-30", 100_000), stand(2, 1, "2026-12-20", 999_999), stand(3, 2, "2026-11-30", 20_000)],
      buchung: [],
    });
    expect(await gesamtvermoegenIn(quelle, "2026-12-01")).toBe(80_000);
    expect(abfrage).not.toHaveBeenCalled();
    expect(new Set(gelesen)).toEqual(new Set(["konto", "position", "typ", "klasse", "wertstand", "buchung"]));
  });

  it("leere Sicherung: 0 €", async () => {
    expect(await gesamtvermoegenIn(sicherung({}).quelle, "2026-12-01")).toBe(0);
  });
});

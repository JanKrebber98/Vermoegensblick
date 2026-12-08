import { describe, expect, it } from "vitest";
import { VORLAGEN } from "./vorlagen";
import sql from "../../src-tauri/migrations/0003_vorlagen_felder.sql?raw";

// Migration 0003 legt die Vorlagen-Felder der Startvorschläge an; sie muss zu vorlagen.ts passen.
const ZEILE =
  /SELECT t\.id, '([^']+)', '([^']+)', '([^']+)', (NULL|'[^']*'), ([01]), (\d+) FROM typ t\s+WHERE t\.vorlage = '([^']+)'/g;
const ausMigration = [...sql.matchAll(ZEILE)].map((m) => ({
  vorlage: m[7],
  schluessel: m[1],
  name: m[2],
  feldart: m[3],
  auswahlwerte: m[4] === "NULL" ? undefined : (JSON.parse(m[4].slice(1, -1)) as string[]),
  in_tabelle_zeigen: m[5] === "1",
  reihenfolge: Number(m[6]),
}));

describe("Vorlagen (KAN-43)", () => {
  it("Migration 0003 und vorlagen.ts haben dieselben Felder", () => {
    const ausCode = VORLAGEN.flatMap((v) => v.felder.map((f, i) => ({ vorlage: v.id, ...f, reihenfolge: i })));
    expect(ausMigration).toEqual(ausCode);
  });

  it("die Vorlagen der Startvorschläge gibt es", () => {
    for (const id of ["etf_fonds", "aktie", "festgeld", "tagesgeld"]) expect(VORLAGEN.some((v) => v.id === id)).toBe(true);
  });

  it("Schlüssel sind je Vorlage eindeutig und Auswahlfelder haben Werte", () => {
    for (const v of VORLAGEN) {
      expect(new Set(v.felder.map((f) => f.schluessel)).size).toBe(v.felder.length);
      for (const f of v.felder) if (f.feldart === "auswahl") expect(f.auswahlwerte?.length).toBeGreaterThan(1);
    }
  });
});

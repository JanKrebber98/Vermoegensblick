import { describe, expect, it } from "vitest";
import type { AnlageDaten } from "./aktualisieren";
import type { Position } from "./daten/tabellen";
import { betragZelle, type ExportDaten, exportCsv, textZelle, zahlZelle, zelle } from "./export";

const HEUTE = "2026-12-15";

function anlage(id: number, typId: number, name: string, staende: [string, number][], p: Partial<Position> = {}): AnlageDaten {
  return {
    position: {
      id, konto_id: 1, typ_id: typId, name, isin: null, waehrung: "EUR", erfassung: "einfach",
      zinssatz: null, beginn: null, faellig_am: null, notiz: null, reihenfolge: id, im_papierkorb: false, beendet_am: null, ...p,
    },
    typ: { id: typId, name: typId === 1 ? "Fonds" : typId === 2 ? "Festgeld" : "Kredit", eingabeart: "nur_betrag" },
    konto: { id: 1, bank: "Sparkasse", name: "Depot; privat", reihenfolge: 0 },
    klasse: { zaehlt_als: typId === 3 ? "schuld" : "vermoegen" },
    staende: staende.map(([datum, euro], i) => ({
      id: id * 100 + i, position_id: id, datum, stueckzahl: null, kurs: null, betrag: Math.round(euro * 100), umrechnungskurs: null,
    })),
    buchungen: [{ id: id * 100, position_id: id, datum: "2025-06-01", art: "einzahlung", stueckzahl: null, betrag: 100_000, im_papierkorb: false }],
  };
}

function daten(anlagen: AnlageDaten[]): ExportDaten {
  return {
    anlagen,
    klassen: [
      { id: 1, name: "Wertpapiere", farbe: "#00f", reihenfolge: 0, zaehlt_als: "vermoegen" },
      { id: 2, name: "Festgeld", farbe: "#0f0", reihenfolge: 1, zaehlt_als: "vermoegen" },
      { id: 3, name: "Kredite", farbe: "#f00", reihenfolge: 2, zaehlt_als: "schuld" },
    ],
    typen: [
      { id: 1, name: "Fonds", eingabeart: "nur_betrag", reihenfolge: 0, klasse_id: 1 },
      { id: 2, name: "Festgeld", eingabeart: "nur_betrag", reihenfolge: 0, klasse_id: 2 },
      { id: 3, name: "Kredit", eingabeart: "nur_betrag", reihenfolge: 0, klasse_id: 3 },
    ],
    felder: [
      { id: 10, typ_id: 1, name: "TER", feldart: "prozent", reihenfolge: 0, in_tabelle_zeigen: false },
      { id: 11, typ_id: 1, name: "Sparplan", feldart: "ja_nein", reihenfolge: 1, in_tabelle_zeigen: true },
      { id: 12, typ_id: 2, name: "Gebühr", feldart: "betrag", reihenfolge: 0, in_tabelle_zeigen: false },
    ],
    feldWerte: [
      { position_id: 1, feld_id: 10, wert: "0.2" },
      { position_id: 1, feld_id: 11, wert: "1" },
      { position_id: 2, feld_id: 12, wert: "150000" },
    ],
    ertraege: [],
  };
}

const zerlegen = (csv: string) => csv.split("\n").map((z) => z.split(";"));

describe("CSV-Export (KAN-70)", () => {
  it("Zellen: deutsche Zahlen ohne Tausenderpunkte, Trenner und Formeln entschärft", () => {
    expect(betragZelle(123_456_78)).toBe("123456,78");
    expect(betragZelle(-5)).toBe("-0,05");
    expect(zahlZelle("12.5")).toBe("12,5");
    expect(zahlZelle("3,25")).toBe("3,25");
    expect(zelle('Depot; "privat"')).toBe('"Depot; ""privat"""');
    expect(zelle("zwei\nZeilen")).toBe('"zwei\nZeilen"');
    // Formel-Anfänge und zahlähnlicher Text als ="…": Excel zeigt den Text, rechnet nichts und wandelt nichts um
    expect(textZelle("=HYPERLINK(1)")).toBe('"=""=HYPERLINK(1)"""');
    expect(textZelle("- Sparplan monatlich")).toBe('"=""- Sparplan monatlich"""');
    expect(textZelle("0012345678")).toBe('"=""0012345678"""');
    expect(textZelle("1234567890123456")).toBe('"=""1234567890123456"""');
    expect(textZelle("1-2")).toBe('"=""1-2"""');
    // Gewöhnlicher Text bleibt, wie er ist
    expect(textZelle("MSCI World 2")).toBe("MSCI World 2");
    expect(textZelle("Sparkasse")).toBe("Sparkasse");
    // Zu lang oder mehrzeilig für eine Formel: dann ein ' davor
    expect(textZelle(`=${"x".repeat(300)}`)).toBe(`'=${"x".repeat(300)}`);
    expect(textZelle("+a\nb")).toBe(`"'+a\nb"`);
    expect(textZelle(null)).toBe("");
  });

  it("eine Zeile je Anlage mit Klasse, Art, Bank, Konto, Werten und allen eigenen Feldern", () => {
    const fonds = anlage(1, 1, "MSCI World", [["2025-12-31", 1_100], ["2026-12-01", 1_320]]);
    const fest = anlage(2, 2, "Festgeld 1 Jahr", [["2025-12-31", 1_000]], { zinssatz: "3.5", faellig_am: "2027-06-01" });
    const kredit = anlage(3, 3, "Autokredit", [["2025-12-31", 500]]);
    const aus = anlage(4, 2, "Altes Festgeld", [["2025-12-31", 1_000], ["2026-03-01", 0]], { beendet_am: "2026-03-01" });
    const csv = exportCsv(daten([fonds, fest, kredit, aus]), HEUTE);
    const [kopf, ...zeilen] = csv.split("\n");
    const k = kopf.split(";");
    // Eigene Felder hinten, auch ohne „in Tabelle zeigen“
    // In der Reihenfolge der Arten, darin der Felder
    expect(k.slice(-3)).toEqual(["TER (%)", "Sparplan", "Gebühr (€)"]);
    expect(zeilen).toHaveLength(4);

    const spalte = (zeile: string, titel: string) => {
      // Konto „Depot; privat“ steht in Anführungszeichen; zum Prüfen das Semikolon darin ersetzen
      const teile = zeile.replace('"Depot; privat"', "Depot privat").split(";");
      return teile[k.indexOf(titel)];
    };
    const [z1, z2, z3, z4] = zeilen;
    expect(spalte(z1, "Klasse")).toBe("Wertpapiere");
    expect(spalte(z1, "Art")).toBe("Fonds");
    expect(spalte(z1, "Bank")).toBe("Sparkasse");
    expect(spalte(z1, "Konto")).toBe("Depot privat");
    expect(spalte(z1, "Anlage")).toBe("MSCI World");
    expect(spalte(z1, "Wert (€)")).toBe("1320,00");
    expect(spalte(z1, "Stand vom")).toBe("01.12.2026");
    expect(spalte(z1, "Eingezahlt (€)")).toBe("1000,00");
    expect(spalte(z1, "Seit Kauf (€)")).toBe("320,00");
    expect(spalte(z1, "Seit Kauf (%)")).toBe("32,00");
    expect(spalte(z1, "Seit Jahresbeginn (€)")).toBe("220,00");
    expect(spalte(z1, "TER (%)")).toBe("0,2");
    expect(spalte(z1, "Sparplan")).toBe("Ja");
    expect(spalte(z1, "Gebühr (€)")).toBe("");

    expect(spalte(z2, "Zinssatz (%)")).toBe("3,5");
    expect(spalte(z2, "Fällig am")).toBe("01.06.2027");
    expect(spalte(z2, "Gebühr (€)")).toBe("1500,00");
    expect(spalte(z2, "TER (%)")).toBe("");

    expect(spalte(z3, "Klasse")).toBe("Kredite");
    expect(spalte(z3, "Zählt als")).toBe("Schulden");
    expect(spalte(z3, "Wert (€)")).toBe("500,00");

    // Beendete Anlagen am Ende, ohne Wert, mit Datum
    expect(spalte(z4, "Anlage")).toBe("Altes Festgeld");
    expect(spalte(z4, "Beendet am")).toBe("01.03.2026");
    expect(spalte(z4, "Wert (€)")).toBe("");
  });

  it("Konto mit Semikolon zerreißt keine Zeile: jede Zeile hat so viele Zellen wie der Kopf", () => {
    const csv = exportCsv(daten([anlage(1, 1, 'Fonds "A"; B', [["2025-12-31", 1]], { notiz: "Zeile 1;\nZeile 2" })]), HEUTE);
    // Zum Zählen die Zellen in Anführungszeichen entfernen
    const ohneZitate = csv.replace(/"(?:[^"]|"")*"/g, "X");
    const [kopf, ...zeilen] = zerlegen(ohneZitate);
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0]).toHaveLength(kopf.length);
  });

  it("gleich benannte Felder teilen eine Spalte, eigene Namen wie feste Spalten werden unterscheidbar, Köpfe geschützt", () => {
    const d = daten([anlage(1, 1, "Fonds", [["2025-12-31", 1]]), anlage(2, 2, "Fest", [["2025-12-31", 1]])]);
    d.felder = [
      { id: 20, typ_id: 1, name: "Depotnummer", feldart: "text", reihenfolge: 0, in_tabelle_zeigen: false },
      { id: 21, typ_id: 2, name: " depotnummer ", feldart: "text", reihenfolge: 0, in_tabelle_zeigen: false },
      { id: 22, typ_id: 1, name: "Notiz", feldart: "text", reihenfolge: 1, in_tabelle_zeigen: false },
      { id: 23, typ_id: 1, name: "+Rendite", feldart: "zahl", reihenfolge: 2, in_tabelle_zeigen: false },
    ];
    d.feldWerte = [
      { position_id: 1, feld_id: 20, wert: "0012345" },
      { position_id: 2, feld_id: 21, wert: "ABC-1" },
    ];
    const [kopf, z1, z2] = exportCsv(d, HEUTE).split("\n");
    const k = kopf.split(";");
    expect(k.slice(-3)).toEqual(["Depotnummer", "Notiz (eigenes Feld)", '"=""+Rendite"""']);
    expect(k.filter((x) => x === "Notiz")).toHaveLength(1);
    const zelleIn = (z: string, t: string) => z.replace('"Depot; privat"', "x").split(";")[k.indexOf(t)];
    expect(zelleIn(z1, "Depotnummer")).toBe('"=""0012345"""');
    expect(zelleIn(z2, "Depotnummer")).toBe("ABC-1");
  });

  it("Festgeld mit Zinsen bis heute, bis Fälligkeit und Endbetrag wie in „Meine Anlagen“", () => {
    const fest = anlage(2, 2, "Festgeld", [["2026-01-01", 1_000]], { zinssatz: "3.65", beginn: "2026-01-01", faellig_am: "2027-01-01" });
    fest.typ = { ...fest.typ, eingabeart: "betrag_zins_laufzeit" };
    const [kopf, z] = exportCsv(daten([fest]), HEUTE).split("\n");
    const k = kopf.split(";");
    const spalte = (t: string) => z.replace('"Depot; privat"', "x").split(";")[k.indexOf(t)];
    expect(spalte("Zinssatz (%)")).toBe("3,65");
    expect(spalte("Zinsen bis Fälligkeit (€)")).toBe("36,50");
    expect(spalte("Endbetrag (€)")).toBe("1036,50");
    expect(Number(spalte("Zinsen bis heute (€)").replace(",", "."))).toBeGreaterThan(30);
  });
});

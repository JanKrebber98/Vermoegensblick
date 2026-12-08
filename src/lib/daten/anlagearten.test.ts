import { beforeEach, describe, expect, it, vi } from "vitest";

const abfrage = vi.fn();
const ausfuehren = vi.fn();
vi.mock("../db", () => ({ db: { abfrage: (...a: unknown[]) => abfrage(...a), ausfuehren: (...a: unknown[]) => ausfuehren(...a) } }));

const { aendern, rueckgaengig, verlaufLeeren } = await import("./aenderungen");
const a = await import("./anlagearten");
const { klassen } = await import("./tabellen");
const { VORLAGEN } = await import("../vorlagen");

beforeEach(() => {
  abfrage.mockReset();
  ausfuehren.mockReset();
  ausfuehren.mockResolvedValue([{ aenderungen: 1, letzte_id: 0 }]);
  verlaufLeeren();
});

/** SQL und Parameter aller Befehle des letzten `ausfuehren`-Aufrufs */
const letzteBefehle = () => ausfuehren.mock.calls[ausfuehren.mock.calls.length - 1][0] as { sql: string; params: unknown[] }[];

describe("Reihenfolge (KAN-40/41/42)", () => {
  const liste = [
    { id: 10, reihenfolge: 0 },
    { id: 11, reihenfolge: 1 },
    { id: 12, reihenfolge: 2 },
  ];

  it("tauscht mit dem Nachbarn und schreibt nur, was sich ändert", () => {
    const x = a.reihenfolgeVerschieben(klassen, liste, 2, -1, "nach oben")!;
    expect(x.befehle).toEqual([
      { sql: "UPDATE klasse SET reihenfolge = ? WHERE id = ?", params: [1, 12] },
      { sql: "UPDATE klasse SET reihenfolge = ? WHERE id = ?", params: [2, 11] },
    ]);
    expect(x.rueckgaengig).toEqual([
      { sql: "UPDATE klasse SET reihenfolge = ? WHERE id = ?", params: [2, 12] },
      { sql: "UPDATE klasse SET reihenfolge = ? WHERE id = ?", params: [1, 11] },
    ]);
  });

  it("macht Lücken und doppelte Werte lückenlos", () => {
    const x = a.reihenfolgeVerschieben(klassen, [{ id: 1, reihenfolge: 5 }, { id: 2, reihenfolge: 5 }], 0, 1, "nach unten")!;
    expect(x.befehle.map((b) => b.params)).toEqual([[0, 2], [1, 1]]);
  });

  it("am Rand passiert nichts", () => {
    expect(a.reihenfolgeVerschieben(klassen, liste, 0, -1, "x")).toBeNull();
    expect(a.reihenfolgeVerschieben(klassen, liste, 2, 1, "x")).toBeNull();
  });

  it("ans Ende: eins hinter der größten Reihenfolge", () => {
    expect(a.ansEnde([])).toBe(0);
    expect(a.ansEnde([{ reihenfolge: 0 }, { reihenfolge: 4 }])).toBe(5);
  });
});

describe("Klassen (KAN-40)", () => {
  it("neue Klasse in einem vorhandenen Topf", async () => {
    await aendern(a.klasseAnlegen({ name: "Gold", farbe: "#fab005", zaehlt_als: "vermoegen", topf: 1, reihenfolge: 3 }));
    expect(letzteBefehle()).toEqual([
      { sql: "INSERT INTO klasse (name, farbe, reihenfolge, topf_id, zaehlt_als) VALUES (?, ?, ?, ?, ?)", params: ["Gold", "#fab005", 3, 1, "vermoegen"] },
    ]);
  });

  it("neue Klasse ohne Topf (zählt nicht beim Rebalancing)", () => {
    const x = a.klasseAnlegen({ name: "Kredit", farbe: "#fa5252", zaehlt_als: "schuld", topf: null, reihenfolge: 0 });
    expect(x.befehle).toEqual([
      { sql: "INSERT INTO klasse (name, farbe, reihenfolge, topf_id, zaehlt_als) VALUES (?, ?, ?, ?, ?)", params: ["Kredit", "#fa5252", 0, null, "schuld"] },
    ]);
  });

  it("neue Klasse mit eigenem Topf in einer Transaktion; Rückgängig entfernt beide", async () => {
    ausfuehren.mockResolvedValueOnce([{ aenderungen: 1, letzte_id: 7 }, { aenderungen: 1, letzte_id: 9 }]);
    await aendern(a.klasseAnlegen({ name: "Kredit", farbe: "#fa5252", zaehlt_als: "schuld", topf: { neu: "Schulden" }, reihenfolge: 4 }));
    const [topf, klasse] = letzteBefehle();
    expect(topf.sql).toMatch(/^INSERT INTO topf /);
    expect(klasse.sql).toContain("last_insert_rowid()");
    expect(klasse.params).toEqual(["Kredit", "#fa5252", 4, "schuld"]);
    await rueckgaengig();
    expect(letzteBefehle()).toEqual([
      { sql: "DELETE FROM klasse WHERE id = ?", params: [9] },
      { sql: "DELETE FROM topf WHERE id = ?", params: [7] },
    ]);
  });

  it("Entfernen mit Ziel-Klasse: die Typen wandern mit, Rückgängig holt sie zurück", async () => {
    abfrage.mockResolvedValueOnce([
      { id: 1, klasse_id: 1, name: "ETF", eingabeart: "stueck_kurs", vorlage: null, reihenfolge: 0, im_papierkorb: 0 },
      { id: 4, klasse_id: 1, name: "APO", eingabeart: "stueck_kurs", vorlage: null, reihenfolge: 1, im_papierkorb: 0 },
    ]);
    await aendern(a.klasseEntfernen({ id: 1, name: "Wertpapiere" }, { klasse_id: 5 }));
    expect(letzteBefehle()).toEqual([
      { sql: "UPDATE typ SET klasse_id = ? WHERE id IN (?, ?)", params: [5, 1, 4] },
      { sql: "UPDATE klasse SET im_papierkorb = ? WHERE id = ?", params: [1, 1] },
    ]);
    await rueckgaengig();
    expect(letzteBefehle()).toEqual([
      { sql: "UPDATE klasse SET im_papierkorb = ? WHERE id = ?", params: [0, 1] },
      { sql: "UPDATE typ SET klasse_id = ? WHERE id IN (?, ?)", params: [1, 1, 4] },
    ]);
  });

  it("Entfernen in den Papierkorb: die Anlagen kommen mit", async () => {
    abfrage
      .mockResolvedValueOnce([{ id: 1, klasse_id: 1, name: "ETF", eingabeart: "stueck_kurs", vorlage: null, reihenfolge: 0, im_papierkorb: 0 }])
      .mockResolvedValueOnce([{ id: 30, typ_id: 1 }, { id: 31, typ_id: 1 }]);
    await aendern(a.klasseEntfernen({ id: 1, name: "Wertpapiere" }, "papierkorb"));
    expect(letzteBefehle()[0]).toEqual({ sql: "UPDATE position SET im_papierkorb = ? WHERE id IN (?, ?)", params: [1, 30, 31] });
  });

  it("eine leere Klasse wird einfach entfernt", async () => {
    abfrage.mockResolvedValueOnce([]);
    await aendern(a.klasseEntfernen({ id: 3, name: "Tagesgeld" }, "papierkorb"));
    expect(letzteBefehle()).toEqual([{ sql: "UPDATE klasse SET im_papierkorb = ? WHERE id = ?", params: [1, 3] }]);
  });
});

describe("Typen (KAN-41)", () => {
  it("legt den Typ mit den angehakten Vorlage-Feldern in einer Transaktion an", async () => {
    ausfuehren.mockResolvedValueOnce([{ aenderungen: 1, letzte_id: 12 }, { aenderungen: 1, letzte_id: 40 }]);
    const etf = VORLAGEN.find((v) => v.id === "etf_fonds")!;
    await aendern(
      a.typAnlegen({ klasse_id: 1, name: "Anleihen-ETF", eingabeart: "stueck_kurs", vorlage: "etf_fonds", felder: [etf.felder[1]], reihenfolge: 5 }),
    );
    const [typ, feld] = letzteBefehle();
    expect(typ.params).toEqual([1, "Anleihen-ETF", "stueck_kurs", "etf_fonds", 5]);
    expect(feld.sql).toContain("(SELECT MAX(id) FROM typ)");
    expect(feld.params).toEqual(["ter", "TER (laufende Kosten)", "prozent", null, 1, 0]);
    await rueckgaengig();
    expect(letzteBefehle()).toEqual([
      { sql: "DELETE FROM feld_definition WHERE typ_id = ?", params: [12] },
      { sql: "DELETE FROM typ WHERE id = ?", params: [12] },
    ]);
  });

  it("Auswahlwerte der Vorlage werden als JSON gespeichert", () => {
    const etf = VORLAGEN.find((v) => v.id === "etf_fonds")!;
    const x = a.typAnlegen({ klasse_id: 1, name: "ETF 2", eingabeart: "stueck_kurs", vorlage: "etf_fonds", felder: [etf.felder[0]], reihenfolge: 0 });
    expect(x.befehle[1].params![3]).toBe('["ausschüttend","thesaurierend"]');
  });

  it("die Eingabeart bleibt fest, sobald es Anlagen gibt (auch im Papierkorb)", async () => {
    abfrage.mockResolvedValueOnce([{ typ_id: 3, alle: 1, aktiv: 0 }]);
    await expect(aendern(a.typBearbeiten({ id: 3, eingabeart: "stueck_kurs" }, { eingabeart: "nur_betrag" }, "x"))).rejects.toThrow(
      "Die Eingabeart lässt sich nicht mehr ändern",
    );
    // Der Hinweis verweist auf keinen Weg, den es nicht gibt: Anlagen wandern nur bei gleicher Eingabeart (KAN-294).
    expect(a.EINGABEART_FEST).not.toContain("verschiebe");
    expect(ausfuehren).not.toHaveBeenCalled();
  });

  it("ohne Anlagen lässt sich die Eingabeart ändern", async () => {
    abfrage
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 3, klasse_id: 1, name: "APO", eingabeart: "stueck_kurs", vorlage: null, reihenfolge: 0, im_papierkorb: 0 }]);
    await aendern(a.typBearbeiten({ id: 3, eingabeart: "stueck_kurs" }, { eingabeart: "nur_betrag" }, "Eingabeart geändert"));
    expect(letzteBefehle()).toEqual([{ sql: "UPDATE typ SET eingabeart = ? WHERE id = ?", params: ["nur_betrag", 3] }]);
  });

  it("Entfernen: Anlagen wandern in einen Typ mit gleicher Eingabeart", async () => {
    abfrage.mockResolvedValueOnce([{ id: 30, typ_id: 4 }]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await aendern(a.typEntfernen({ id: 4, name: "APO", eingabeart: "stueck_kurs" }, { id: 2, eingabeart: "stueck_kurs" }));
    expect(letzteBefehle()).toEqual([
      { sql: "UPDATE position SET typ_id = ? WHERE id IN (?)", params: [2, 30] },
      { sql: "UPDATE typ SET im_papierkorb = ? WHERE id = ?", params: [1, 4] },
    ]);
  });

  it("Entfernen: kein Wechsel in eine andere Eingabeart", async () => {
    abfrage.mockResolvedValueOnce([{ id: 30, typ_id: 4 }]);
    await expect(
      aendern(a.typEntfernen({ id: 4, name: "APO", eingabeart: "stueck_kurs" }, { id: 6, eingabeart: "betrag_zins" })),
    ).rejects.toThrow("derselben Eingabeart");
  });
});

describe("Feldwerte beim Verschieben (KAN-294)", () => {
  const feld = (id: number, typ_id: number, name: string, feldart: string, schluessel: string | null = null) => ({
    id, typ_id, schluessel, name, feldart, auswahlwerte: null, in_tabelle_zeigen: 0, reihenfolge: 0, im_papierkorb: 0,
  });

  it("ordnet über Schlüssel, sonst über den Namen zu, nur bei gleicher Feldart", () => {
    const { paare, ohneGegenstueck } = a.feldZuordnung(
      [
        { id: 1, name: "TER", schluessel: "ter", feldart: "prozent" },
        { id: 2, name: "Depotnummer", schluessel: null, feldart: "text" },
        { id: 3, name: "Risiko", schluessel: null, feldart: "text" },
      ],
      [
        { id: 11, name: "Laufende Kosten", schluessel: "ter", feldart: "prozent" },
        { id: 12, name: " depotnummer ", schluessel: null, feldart: "text" },
        { id: 13, name: "Risiko", schluessel: null, feldart: "zahl" },
      ],
    );
    expect(paare).toEqual([{ von: 1, nach: 11 }, { von: 2, nach: 12 }]);
    expect(ohneGegenstueck.map((f) => f.id)).toEqual([3]);
  });

  it("ein Schlüssel-Treffer geht einem Namens-Treffer vor, auch wenn das Namensfeld vorne steht", () => {
    const { paare } = a.feldZuordnung(
      [
        { id: 1, name: "TER", schluessel: null, feldart: "prozent" },
        { id: 2, name: "Kosten", schluessel: "ter", feldart: "prozent" },
      ],
      [{ id: 11, name: "TER", schluessel: "ter", feldart: "prozent" }],
    );
    expect(paare).toEqual([{ von: 2, nach: 11 }]);
  });

  it("hängt die Werte der verschobenen Anlagen um; ein schon vorhandener Wert im Zielfeld bleibt", async () => {
    abfrage
      .mockResolvedValueOnce([{ id: 30, typ_id: 4 }, { id: 31, typ_id: 4 }])
      .mockResolvedValueOnce([feld(7, 4, "TER", "prozent", "ter")])
      .mockResolvedValueOnce([feld(9, 2, "TER (laufende Kosten)", "prozent", "ter")])
      .mockResolvedValueOnce([
        { position_id: 30, feld_id: 7 },
        { position_id: 31, feld_id: 7 },
        { position_id: 31, feld_id: 9 },
      ]);
    await aendern(a.typEntfernen({ id: 4, name: "APO", eingabeart: "stueck_kurs" }, { id: 2, eingabeart: "stueck_kurs" }));
    const befehle = letzteBefehle();
    expect(befehle).toContainEqual({ sql: "UPDATE feld_wert SET feld_id = ? WHERE position_id = ? AND feld_id = ?", params: [9, 30, 7] });
    expect(befehle.filter((b) => b.sql.startsWith("UPDATE feld_wert"))).toHaveLength(1);
    await rueckgaengig();
    expect(letzteBefehle()).toContainEqual({ sql: "UPDATE feld_wert SET feld_id = ? WHERE position_id = ? AND feld_id = ?", params: [7, 30, 9] });
  });
});

describe("Reihenfolge mit frisch gelesener Liste (KAN-294)", () => {
  it("rechnet mit dem gespeicherten Stand, nicht mit der Liste vom Zeichnen", async () => {
    // Gespeichert ist schon: 12 vor 11. „11 nach oben“ tauscht deshalb 11 und 12 wieder.
    const x = await a.verschieben(klassen, async () => [{ id: 10, reihenfolge: 0 }, { id: 12, reihenfolge: 1 }, { id: 11, reihenfolge: 2 }], 11, -1, "x")();
    expect(x.befehle.map((b) => b.params)).toEqual([[1, 11], [2, 12]]);
  });

  it("am Rand: nichts gespeichert, nichts im Verlauf", async () => {
    await aendern(a.verschieben(klassen, async () => [{ id: 10, reihenfolge: 0 }], 10, -1, "x"));
    expect(ausfuehren).not.toHaveBeenCalled();
    expect(await rueckgaengig()).toBeNull();
  });
});

describe("Felder (KAN-42)", () => {
  it("eigenes Feld ohne Schlüssel", () => {
    const x = a.feldAnlegen({ typ_id: 1, name: "Depotnummer", feldart: "text", auswahlwerte: null, in_tabelle_zeigen: false, reihenfolge: 4 });
    expect(x.befehle[0]).toEqual({
      sql: "INSERT INTO feld_definition (typ_id, name, feldart, auswahlwerte, in_tabelle_zeigen, reihenfolge, schluessel) VALUES (?, ?, ?, ?, ?, ?, ?)",
      params: [1, "Depotnummer", "text", null, 0, 4, null],
    });
  });

  it("eine Auswahlliste braucht mindestens zwei Werte", () => {
    expect(() =>
      a.feldAnlegen({ typ_id: 1, name: "Risiko", feldart: "auswahl", auswahlwerte: ["hoch"], in_tabelle_zeigen: false, reihenfolge: 0 }),
    ).toThrow("mindestens zwei Werte");
  });

  it("Entfernen legt das Feld in den Papierkorb, die Werte bleiben", () => {
    expect(a.feldEntfernen({ id: 8, name: "TER" }).befehle).toEqual([
      { sql: "UPDATE feld_definition SET im_papierkorb = ? WHERE id = ?", params: [1, 8] },
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { lies, schreib, spalte } from "./spalten";

const ORT = "test.spalte";

describe("Beträge in Cent", () => {
  it("liest und schreibt ganze Cent", () => {
    expect(lies(spalte.cent(), 123456, ORT)).toBe(123456);
    expect(schreib(spalte.cent(), -4210, ORT)).toBe(-4210);
  });

  it("lehnt Kommazahlen ab, beim Lesen und beim Schreiben", () => {
    expect(() => schreib(spalte.cent(), 12.5, ORT)).toThrow("test.spalte: Betrag in ganzen Cent erwartet, bekam 12.5");
    expect(() => lies(spalte.cent(), 12.5, ORT)).toThrow();
  });

  it("lehnt negative Beträge ab, wo sie immer positiv sind", () => {
    expect(() => schreib(spalte.cent({ nichtNegativ: true }), -1, ORT)).toThrow("Betrag ≥ 0");
    expect(schreib(spalte.cent({ nichtNegativ: true }), 0, ORT)).toBe(0);
  });

  it("lehnt Beträge außerhalb des sicheren Ganzzahlbereichs ab", () => {
    expect(() => schreib(spalte.cent(), 2 ** 53, ORT)).toThrow();
  });
});

describe("Dezimaltext", () => {
  it("nimmt Stückzahl mit bis zu 6 und Kurs mit bis zu 4 Nachkommastellen", () => {
    expect(schreib(spalte.dezimal(6), "3.452118", ORT)).toBe("3.452118");
    expect(schreib(spalte.dezimal(4), "98.4", ORT)).toBe("98.4");
    expect(schreib(spalte.dezimal(4), "150", ORT)).toBe("150");
  });

  it("lehnt zu viele Nachkommastellen ab", () => {
    expect(() => schreib(spalte.dezimal(4), "1.12345", ORT)).toThrow("höchstens 4 Nachkommastellen");
  });

  it.each(["1,5", "1e-7", "", "abc", "1.", ".5", " 1"])("lehnt „%s“ ab", (s) => {
    expect(() => schreib(spalte.dezimal(6), s, ORT)).toThrow();
  });

  it("lehnt Zahlen statt Text ab, damit keine Kommazahl in die Datenbank gelangt", () => {
    expect(() => schreib(spalte.dezimal(6), 3.5, ORT)).toThrow();
  });
});

describe("Dezimaltext nicht negativ (KAN-290)", () => {
  it("lehnt negative Werte ab, wo sie nicht erlaubt sind", () => {
    expect(() => schreib(spalte.dezimal(6, { nichtNegativ: true }), "-1", ORT)).toThrow("Wert ≥ 0");
    expect(schreib(spalte.dezimal(6, { nichtNegativ: true }), "0", ORT)).toBe("0");
    expect(schreib(spalte.dezimal(4), "-0.5", ORT)).toBe("-0.5");
  });
});

describe("Datum", () => {
  it("nimmt nur gültige ISO-Daten", () => {
    expect(schreib(spalte.datum(), "2028-02-29", ORT)).toBe("2028-02-29");
    expect(() => schreib(spalte.datum(), "2027-02-29", ORT)).toThrow();
    expect(() => schreib(spalte.datum(), "15.03.2027", ORT)).toThrow("ISO-Datum");
  });
});

describe("leere Werte", () => {
  it("sind nur erlaubt, wo die Spalte leer sein darf", () => {
    expect(lies(spalte.text(true), null, ORT)).toBeNull();
    expect(schreib(spalte.datum(true), null, ORT)).toBeNull();
    expect(schreib(spalte.datum(true), undefined, ORT)).toBeNull();
    expect(() => lies(spalte.text(), null, ORT)).toThrow("ein Wert erwartet");
    expect(() => schreib(spalte.cent(), null, ORT)).toThrow();
  });
});

describe("Ja/Nein", () => {
  it("wird als 0/1 gespeichert", () => {
    expect(lies(spalte.jaNein(), 1, ORT)).toBe(true);
    expect(lies(spalte.jaNein(), 0, ORT)).toBe(false);
    expect(schreib(spalte.jaNein(), true, ORT)).toBe(1);
    expect(schreib(spalte.jaNein(), false, ORT)).toBe(0);
  });

  it("lehnt andere Werte ab", () => {
    expect(() => lies(spalte.jaNein(), 2, ORT)).toThrow();
    expect(() => schreib(spalte.jaNein(), 1, ORT)).toThrow();
  });
});

describe("Auswahl", () => {
  const art = spalte.auswahl("kauf", "verkauf");
  it("nimmt nur die erlaubten Werte", () => {
    expect(schreib(art, "kauf", ORT)).toBe("kauf");
    expect(() => schreib(art, "tausch", ORT)).toThrow("einer von kauf, verkauf");
    expect(() => lies(art, "tausch", ORT)).toThrow();
  });
});

describe("Liste", () => {
  it("wird als JSON-Text gespeichert", () => {
    expect(schreib(spalte.liste(true), ["ausschüttend", "thesaurierend"], ORT)).toBe('["ausschüttend","thesaurierend"]');
    expect(lies(spalte.liste(true), '["a","b"]', ORT)).toEqual(["a", "b"]);
  });

  it("lehnt kaputtes JSON und Nicht-Listen ab", () => {
    expect(() => lies(spalte.liste(), "[a", ORT)).toThrow("JSON-Liste");
    expect(() => lies(spalte.liste(), '{"a":1}', ORT)).toThrow("Liste von Texten");
    expect(() => schreib(spalte.liste(), [1, 2], ORT)).toThrow();
  });
});

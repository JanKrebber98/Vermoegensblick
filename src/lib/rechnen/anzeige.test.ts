import { describe, expect, it } from "vitest";
import { Big } from "./dezimal";
import { zeigeBetrag, zeigeDatum, zeigeProzent, zeigeZahl } from "./anzeige";

const NB = " "; // geschütztes Leerzeichen: „€“ und „%“ rutschen nie allein in die nächste Zeile
const MINUS = "−";

describe("zeigeBetrag", () => {
  it.each([
    [123456, `1.234,56${NB}€`],
    [0, `0,00${NB}€`],
    [1, `0,01${NB}€`],
    [100, `1,00${NB}€`],
    [123456789, `1.234.567,89${NB}€`],
    [-4210, `${MINUS}42,10${NB}€`],
  ])("%i Cent → %s", (cent, erwartet) => {
    expect(zeigeBetrag(cent)).toBe(erwartet);
  });

  it("zeigt Gewinne mit „+“ und Verluste mit echtem Minuszeichen", () => {
    expect(zeigeBetrag(500, { vorzeichen: true })).toBe(`+5,00${NB}€`);
    expect(zeigeBetrag(-500, { vorzeichen: true })).toBe(`${MINUS}5,00${NB}€`);
    expect(zeigeBetrag(0, { vorzeichen: true })).toBe(`0,00${NB}€`);
  });

  it("lehnt Kommazahlen ab, weil Beträge immer ganze Cent sind", () => {
    expect(() => zeigeBetrag(1.5)).toThrow();
  });
});

describe("zeigeZahl", () => {
  it("zeigt Stückzahl und Kurs mit Komma und Tausenderpunkt", () => {
    expect(zeigeZahl("3.452118", { max: 6 })).toBe("3,452118");
    expect(zeigeZahl("1500", { max: 6 })).toBe("1.500");
    expect(zeigeZahl("98.4", { min: 2, max: 4 })).toBe("98,40");
    expect(zeigeZahl("1234.5678", { min: 2, max: 4 })).toBe("1.234,5678");
  });

  it("rundet auf die höchste Stellenzahl kaufmännisch", () => {
    expect(zeigeZahl(Big("333.33335"), { max: 4 })).toBe("333,3334");
  });
});

describe("zeigeProzent", () => {
  it("zeigt Prozent mit Komma", () => {
    expect(zeigeProzent("5")).toBe(`5,0${NB}%`);
    expect(zeigeProzent("12.345", { stellen: 2 })).toBe(`12,35${NB}%`);
    expect(zeigeProzent("0.2")).toBe(`0,2${NB}%`);
  });

  it("zeigt Veränderungen mit Vorzeichen", () => {
    expect(zeigeProzent("5", { vorzeichen: true })).toBe(`+5,0${NB}%`);
    expect(zeigeProzent("-3.25", { vorzeichen: true })).toBe(`${MINUS}3,3${NB}%`);
  });

  it("zeigt keine negative Null nach dem Runden", () => {
    expect(zeigeProzent("-0.01", { vorzeichen: true })).toBe(`0,0${NB}%`);
  });
});

describe("zeigeDatum", () => {
  it("zeigt ISO-Datum deutsch", () => {
    expect(zeigeDatum("2027-03-15")).toBe("15.03.2027");
    expect(zeigeDatum("2026-01-05")).toBe("05.01.2026");
  });

  it("lehnt kein ISO-Datum ab", () => {
    expect(() => zeigeDatum("15.03.2027")).toThrow();
  });
});

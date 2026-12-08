import { describe, expect, it } from "vitest";
import { SCHRIFT_MAX, SCHRIFT_MIN, SCHRIFT_STANDARD, begrenzen, schriftAusText } from "./schrift";

describe("Schriftgröße", () => {
  it("liest die gespeicherte Größe", () => {
    expect(schriftAusText("20")).toBe(20);
  });

  it("nimmt bei fehlendem oder kaputtem Wert die Standardgröße", () => {
    expect(schriftAusText(null)).toBe(SCHRIFT_STANDARD);
    expect(schriftAusText("groß")).toBe(SCHRIFT_STANDARD);
    expect(schriftAusText("18.5")).toBe(SCHRIFT_STANDARD);
  });

  it("bleibt in den Grenzen", () => {
    expect(schriftAusText("99")).toBe(SCHRIFT_MAX);
    expect(begrenzen(2)).toBe(SCHRIFT_MIN);
  });
});

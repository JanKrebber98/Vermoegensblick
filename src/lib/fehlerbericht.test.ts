import { describe, expect, it } from "vitest";
import { anleitung, ortText } from "./fehlerbericht";

describe("Fehlerbericht-Anleitung", () => {
  it("nennt den Desktop und erklärt E-Mail und Stick", () => {
    const a = anleitung({ datei: "Fehlerbericht_2026-12-15.txt", ort: { art: "desktop" } });
    expect(a.bestaetigung).toBe(
      "Der Fehlerbericht liegt jetzt auf deinem Desktop (dem Bildschirm mit den Symbolen). Die Datei heißt „Fehlerbericht_2026-12-15.txt“.",
    );
    expect(a.schritte[0]).toBe("Schreib Jan eine E-Mail.");
    expect(a.schritte[1]).toContain("wähl links „Desktop“");
    expect(a.schritte).toHaveLength(3);
    expect(a.sonst).toContain("USB-Stick");
  });

  it("nennt den Stick mit Namen und Buchstaben und schlägt zuerst vor, ihn Jan zu geben", () => {
    const a = anleitung({ datei: "Fehlerbericht_2026-12-15_2.txt", ort: { art: "stick", buchstabe: "E:", name: "PAPA" } });
    expect(a.bestaetigung).toContain("auf dem USB-Stick „PAPA“ (E:)");
    expect(a.bestaetigung).toContain("„Fehlerbericht_2026-12-15_2.txt“");
    expect(a.schritte[0]).toBe("Zieh den USB-Stick ab.");
    expect(a.sonst).toContain("wähl links den USB-Stick");
  });

  it("Stick ohne Namen", () => {
    expect(ortText({ art: "stick", buchstabe: "F:", name: "" })).toBe("auf dem USB-Stick (F:)");
  });
});

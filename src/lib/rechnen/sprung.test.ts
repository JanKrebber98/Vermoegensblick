import { describe, expect, it } from "vitest";
import { auffaelligerSprung } from "./sprung";

describe("auffällige Sprünge", () => {
  it("fragt nach, wenn der Kurs 10-mal höher ist (vergessenes Komma)", () => {
    expect(auffaelligerSprung("Kurs", "10.5", "1050")).toBe("Kurs 100-mal höher als zuletzt. Tippfehler?");
    expect(auffaelligerSprung("Kurs", "10", "100")).toBe("Kurs 10-mal höher als zuletzt. Tippfehler?");
  });

  it("fragt auch bei 10-mal niedriger nach", () => {
    expect(auffaelligerSprung("Betrag", "5000", "500")).toBe("Betrag 10-mal niedriger als zuletzt. Tippfehler?");
  });

  it("schweigt bei normalen Schwankungen", () => {
    expect(auffaelligerSprung("Kurs", "10", "99.99")).toBeNull();
    expect(auffaelligerSprung("Kurs", "100", "10.01")).toBeNull();
  });

  it("schweigt ohne Vergleichswert, bei 0 und bei Vorzeichenwechsel", () => {
    expect(auffaelligerSprung("Kurs", null, "100")).toBeNull();
    expect(auffaelligerSprung("Kurs", "0", "100")).toBeNull();
    expect(auffaelligerSprung("Betrag", "100", "0")).toBeNull();
    expect(auffaelligerSprung("Betrag", "-100", "5000")).toBeNull();
  });

  it("wirft nicht bei ungültigem Text (KAN-292)", () => {
    expect(auffaelligerSprung("Kurs", "10", "")).toBeNull();
    expect(auffaelligerSprung("Kurs", "10,5", "100")).toBeNull();
  });
});

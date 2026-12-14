import { describe, expect, it } from "vitest";
import { MAX_TOLERANZ, prozentPruefen, summePruefen } from "./zielquoten";

describe("Zielquoten: Eingaben prüfen (KAN-66, KAN-195)", () => {
  it("nimmt ganze Zahlen, Komma und Prozentzeichen", () => {
    expect(prozentPruefen("60", 100, "die Zielquote")).toEqual({ ok: true, wert: "60" });
    expect(prozentPruefen(" 2,5 % ", MAX_TOLERANZ, "den Spielraum")).toEqual({ ok: true, wert: "2.5" });
    expect(prozentPruefen(40, 100, "die Zielquote")).toEqual({ ok: true, wert: "40" });
    expect(prozentPruefen("0", 100, "die Zielquote")).toEqual({ ok: true, wert: "0" });
    expect(prozentPruefen("33,33", 100, "die Zielquote")).toEqual({ ok: true, wert: "33.33" });
  });

  it("lehnt Leeres, Text, zu Großes und zu viele Nachkommastellen verständlich ab", () => {
    expect(prozentPruefen("", 100, "die Zielquote")).toEqual({ ok: false, fehler: "Bitte gib die Zielquote ein, z. B. 60." });
    expect(prozentPruefen("sechzig", 100, "die Zielquote")).toEqual({ ok: false, fehler: "Die Zielquote muss eine Zahl sein, z. B. 60." });
    expect(prozentPruefen("-5", 100, "die Zielquote")).toMatchObject({ ok: false });
    expect(prozentPruefen("120", 100, "die Zielquote")).toEqual({ ok: false, fehler: "Die Zielquote darf höchstens 100 % sein." });
    expect(prozentPruefen("60", MAX_TOLERANZ, "der Spielraum")).toEqual({ ok: false, fehler: "Der Spielraum darf höchstens 50 % sein." });
    expect(prozentPruefen("1,234", 100, "die Zielquote")).toMatchObject({ ok: false });
  });
});

describe("Zielquoten: Summenprüfung (KAN-196)", () => {
  it("100 % passt", () => {
    expect(summePruefen(["60", "40"])).toEqual({ ok: true, text: "Zusammen 100 %. Das passt." });
    expect(summePruefen(["33.33", "33.33", "33.34"]).ok).toBe(true);
  });

  it("sagt, wie viel fehlt oder zu viel ist", () => {
    expect(summePruefen(["60", "30"])).toEqual({ ok: false, text: "Zusammen 90 %. Es fehlen noch 10 %." });
    expect(summePruefen(["60", "45,5".replace(",", ".")])).toEqual({ ok: false, text: "Zusammen 105,5 %. Das sind 5,5 % zu viel." });
    expect(summePruefen([])).toEqual({ ok: false, text: "Zusammen 0 %. Es fehlen noch 100 %." });
  });
});

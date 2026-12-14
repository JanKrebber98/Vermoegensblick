import { describe, expect, it } from "vitest";
import { aktuellePeriode, grenzen, kurzName, langName, vergleichen, verschieben } from "./zeitraum";

const HEUTE = "2026-12-14";

describe("Zeitraum Jahr | Monat (KAN-178, KAN-179)", () => {
  it("Standard: laufendes Jahr bzw. aktueller Monat, bis heute", () => {
    expect(grenzen(aktuellePeriode("jahr", HEUTE), HEUTE)).toEqual({ vortag: "2025-12-31", stichtag: HEUTE, laufend: true });
    expect(grenzen(aktuellePeriode("monat", HEUTE), HEUTE)).toEqual({ vortag: "2026-11-30", stichtag: HEUTE, laufend: true });
  });

  it("Blättern über den Jahreswechsel; vergangene Zeiträume enden am letzten Tag", () => {
    const jan = verschieben(aktuellePeriode("monat", HEUTE), -11);
    expect(langName(jan)).toBe("Januar 2026");
    expect(grenzen(jan, HEUTE)).toEqual({ vortag: "2025-12-31", stichtag: "2026-01-31", laufend: false });
    const dez = verschieben(jan, -1);
    expect(kurzName(dez)).toBe("Dez. 2025");
    expect(grenzen(verschieben(jan, 1), HEUTE).stichtag).toBe("2026-02-28");
    expect(grenzen(verschieben(aktuellePeriode("jahr", HEUTE), -1), HEUTE)).toEqual({ vortag: "2024-12-31", stichtag: "2025-12-31", laufend: false });
  });

  it("Vergleich früher/später", () => {
    const jetzt = aktuellePeriode("monat", HEUTE);
    expect(vergleichen(verschieben(jetzt, -1), jetzt)).toBeLessThan(0);
    expect(vergleichen(jetzt, jetzt)).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { Big } from "./dezimal";

describe("Big im Rechenkern", () => {
  it("rechnet Dezimalzahlen ohne Rundungsfehler", () => {
    expect(Big("0.1").plus("0.2").eq("0.3")).toBe(true);
  });

  it("teilt mit genug Nachkommastellen für Kaufkurse", () => {
    // 1.000,00 € für 3 Stück
    expect(Big("1000").div(3).toFixed(10)).toBe("333.3333333333");
  });

  it("rundet kaufmännisch, auch negative Werte", () => {
    expect(Big("2.345").round(2).toFixed(2)).toBe("2.35");
    expect(Big("-2.345").round(2).toFixed(2)).toBe("-2.35");
  });
});

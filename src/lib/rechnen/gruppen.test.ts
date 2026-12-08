import { describe, expect, it } from "vitest";
import { Big, type Dezimal } from "./dezimal";
import { bilanz, nachGruppe } from "./gruppen";

interface P {
  wert: Dezimal | null;
  schuld: boolean;
  klasse: string;
  konto: string;
}
const p = (wert: string | null, klasse: string, konto: string, schuld = false): P => ({
  wert: wert === null ? null : Big(wert),
  schuld,
  klasse,
  konto,
});

const posten: P[] = [
  p("6000", "Wertpapiere", "Comdirect"),
  p("3000", "Festgeld", "Sparkasse"),
  p("1000", "Tagesgeld", "Comdirect"),
  p("2500", "Kredite", "Sparkasse", true),
  p(null, "Wertpapiere", "Comdirect"),
];

describe("bilanz", () => {
  it("Gesamtvermögen ohne Schulden, Nettovermögen = Vermögen − Schulden", () => {
    const b = bilanz(posten);
    expect(b.vermoegen.toString()).toBe("10000");
    expect(b.schulden.toString()).toBe("2500");
    expect(b.netto.toString()).toBe("7500");
  });

  it("zählt nicht erfasste Werte, statt sie als 0 zu verschweigen", () => {
    expect(bilanz(posten).nichtErfasst).toBe(1);
  });

  it("ohne Posten ist alles 0", () => {
    const b = bilanz([]);
    expect([b.vermoegen, b.schulden, b.netto].map(String)).toEqual(["0", "0", "0"]);
  });
});

describe("nachGruppe", () => {
  it("summiert je Klasse und berechnet den Anteil am Gesamtvermögen", () => {
    const g = nachGruppe(posten, (x) => x.klasse);
    expect([...g.keys()]).toEqual(["Wertpapiere", "Festgeld", "Tagesgeld", "Kredite"]);
    expect(g.get("Wertpapiere")?.vermoegen.toString()).toBe("6000");
    expect(g.get("Wertpapiere")?.anteil?.toString()).toBe("60");
    expect(g.get("Wertpapiere")?.nichtErfasst).toBe(1);
    expect(g.get("Festgeld")?.anteil?.toString()).toBe("30");
  });

  it("Schulden bekommen keinen Anteil am Vermögen", () => {
    const g = nachGruppe(posten, (x) => x.klasse);
    expect(g.get("Kredite")?.schulden.toString()).toBe("2500");
    expect(g.get("Kredite")?.anteil).toBeNull();
  });

  it("je Konto: Vermögen und Schulden getrennt, Anteil nur vom Vermögen", () => {
    const g = nachGruppe(posten, (x) => x.konto);
    const sparkasse = g.get("Sparkasse")!;
    expect(sparkasse.vermoegen.toString()).toBe("3000");
    expect(sparkasse.schulden.toString()).toBe("2500");
    expect(sparkasse.anteil?.toString()).toBe("30");
  });

  it("Anteile summieren sich auf 100 %, Rundungsdifferenz nur in der Anzeige", () => {
    const drittel = [p("100", "A", "x"), p("100", "B", "x"), p("100", "C", "x")];
    const g = nachGruppe(drittel, (x) => x.klasse);
    const summe = [...g.values()].reduce((s, e) => s.plus(e.anteil!), Big(0));
    expect(summe.minus(100).abs().lt("1e-15")).toBe(true);
  });

  it("Gesamtvermögen ≤ 0: kein Anteil statt negativer oder riesiger Werte (KAN-287)", () => {
    const g = nachGruppe([p("1000", "A", "x"), p("-1500", "B", "x")], (x) => x.klasse);
    expect(g.get("A")?.anteil).toBeNull();
    expect(g.get("B")?.anteil).toBeNull();
  });

  it("negative Gruppe bekommt keinen Anteil (KAN-287)", () => {
    const g = nachGruppe([p("2000", "A", "x"), p("-500", "B", "x")], (x) => x.klasse);
    expect(g.get("A")?.anteil?.toFixed(2)).toBe("133.33");
    expect(g.get("B")?.anteil).toBeNull();
  });

  it("ohne Vermögen ist kein Anteil berechenbar", () => {
    const g = nachGruppe([p("500", "Kredite", "x", true)], (x) => x.klasse);
    expect(g.get("Kredite")?.anteil).toBeNull();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

const { fehlerMelden, fehlerTeile, protokollStarten } = await import("./protokoll");

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
});

describe("Fehlerprotokoll der Oberfläche (KAN-279)", () => {
  it("Meldung und Stapel aus allem, was geworfen wird", () => {
    const e = new TypeError(["x ist undefined", "at 12 € zweite Zeile"].join("\n"));
    const t = fehlerTeile(e);
    expect(t.meldung).toBe(["TypeError: x ist undefined", "at 12 € zweite Zeile"].join("\n"));
    // Die Meldung steht nicht noch einmal im Stapel (sonst bliebe „at 12 €“ als Stapelzeile stehen)
    expect(t.stapel).not.toContain("12 €");
    expect(fehlerTeile("kaputt")).toEqual({ meldung: "kaputt", stapel: null });
    expect(fehlerTeile({ code: 1 })).toEqual({ meldung: '{"code":1}', stapel: null });
    expect(fehlerTeile(undefined)).toEqual({ meldung: "undefined", stapel: null });
  });

  it("geht an Rust; der Komponentenstapel hängt am Stapel", () => {
    fehlerMelden("oberflaeche", "Absturz A", "\n    in Liste\n    in App");
    expect(invoke).toHaveBeenCalledWith("fehler_melden", { quelle: "oberflaeche", meldung: "Absturz A", stapel: "\n    in Liste\n    in App" });
  });

  it("dieselbe Meldung in einer Schleife nur ein paar Mal", () => {
    for (let i = 0; i < 50; i++) fehlerMelden("fenster", "Schleife B");
    expect(invoke).toHaveBeenCalledTimes(4);
    // Auch abwechselnd: je Meldung nur ein paar Mal
    for (let i = 0; i < 50; i++) fehlerMelden("fenster", i % 2 ? "X" : "Y");
    expect(invoke).toHaveBeenCalledTimes(12);
  });

  it("scheitert nie, auch wenn Rust nicht antwortet", async () => {
    invoke.mockRejectedValue(new Error("weg"));
    expect(() => fehlerMelden("promise", "D")).not.toThrow();
    await Promise.resolve();
  });

  it("fängt Fensterfehler und unbehandelte Promises", () => {
    const horcher: Record<string, (e: Event) => void> = {};
    protokollStarten({ addEventListener: ((typ: string, f: (e: Event) => void) => (horcher[typ] = f)) as Window["addEventListener"] });
    horcher.error({ error: new Error("E"), message: "E" } as unknown as Event);
    horcher.unhandledrejection({ reason: "F" } as unknown as Event);
    expect(invoke.mock.calls.map((c) => [c[1].quelle, c[1].meldung])).toEqual([
      ["fenster", "Error: E"],
      ["promise", "F"],
    ]);
  });
});

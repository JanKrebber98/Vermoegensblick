// Fehlerprotokoll der Oberfläche (KAN-276, KAN-279): Abstürze, Fehler außerhalb von React und
// unbehandelte Promises gehen an Rust, das sie bereinigt (ohne Zahlen und Namen) in die
// Protokolldatei schreibt. Erwartete Fehler (Eingabe falsch, Passwort falsch) gehören nicht hierher:
// Die zeigt die Oberfläche selbst an.
import { invoke } from "@tauri-apps/api/core";

export type Quelle = "oberflaeche" | "fenster" | "promise";

/** Meldung und Aufrufstapel aus irgendetwas, das geworfen wurde. */
export function fehlerTeile(fehler: unknown): { meldung: string; stapel: string | null } {
  if (fehler instanceof Error) {
    const meldung = `${fehler.name}: ${fehler.message}`;
    // Der Stapel beginnt mit der Meldung (auch mehrzeilig); die steht schon oben und bleibt draußen
    const stapel = fehler.stack?.startsWith(meldung) ? fehler.stack.slice(meldung.length) : (fehler.stack ?? null);
    return { meldung, stapel };
  }
  if (typeof fehler === "string") return { meldung: fehler, stapel: null };
  try {
    return { meldung: JSON.stringify(fehler) ?? String(fehler), stapel: null };
  } catch {
    return { meldung: String(fehler), stapel: null };
  }
}

// Dieselbe Meldung nicht in einer Schleife hundertfach schreiben: je Meldung höchstens 4-mal, insgesamt
// höchstens 200 Meldungen je Sitzung (auch wenn sich mehrere Fehler abwechseln).
const JE_MELDUNG = 4;
const INSGESAMT = 200;
const gezaehlt = new Map<string, number>();
let insgesamt = 0;

/** Schreibt einen Fehler ins Protokoll; scheitert nie. `zusatz` hängt z. B. den React-Komponentenstapel an. */
export function fehlerMelden(quelle: Quelle, fehler: unknown, zusatz?: string | null): void {
  const { meldung, stapel } = fehlerTeile(fehler);
  const n = gezaehlt.get(meldung) ?? 0;
  if (n >= JE_MELDUNG || insgesamt >= INSGESAMT) return;
  gezaehlt.set(meldung, n + 1);
  insgesamt++;
  const ganzerStapel = [stapel, zusatz].filter(Boolean).join("\n") || null;
  invoke("fehler_melden", { quelle, meldung, stapel: ganzerStapel }).catch(() => {});
}

/** Fehler außerhalb von React und unbehandelte Promises mitschreiben (einmal beim Start). */
export function protokollStarten(fenster: Pick<Window, "addEventListener"> = window): void {
  fenster.addEventListener("error", (e: Event) => {
    const ev = e as ErrorEvent;
    fehlerMelden("fenster", ev.error ?? ev.message);
  });
  fenster.addEventListener("unhandledrejection", (e: Event) => {
    fehlerMelden("promise", (e as PromiseRejectionEvent).reason);
  });
}

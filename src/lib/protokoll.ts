// Fehlerprotokoll der Oberfläche (KAN-276, KAN-279): Abstürze, Fehler außerhalb von React und
// unbehandelte Promises gehen an Rust, das sie bereinigt (ohne Zahlen und Namen) in die
// Protokolldatei schreibt. Erwartete Fehler (Eingabe falsch, Passwort falsch) gehören nicht hierher:
// Die zeigt die Oberfläche selbst an.
import { invoke } from "@tauri-apps/api/core";

export type Quelle = "oberflaeche" | "fenster" | "promise";

/** Meldung und Aufrufstapel aus irgendetwas, das geworfen wurde. */
export function fehlerTeile(fehler: unknown): { meldung: string; stapel: string | null } {
  if (fehler instanceof Error) {
    return { meldung: `${fehler.name}: ${fehler.message}`, stapel: fehler.stack ?? null };
  }
  if (typeof fehler === "string") return { meldung: fehler, stapel: null };
  try {
    return { meldung: JSON.stringify(fehler) ?? String(fehler), stapel: null };
  } catch {
    return { meldung: String(fehler), stapel: null };
  }
}

// Dieselbe Meldung nicht in einer Schleife hundertfach schreiben
let letzte = "";
let wiederholt = 0;

/** Schreibt einen Fehler ins Protokoll; scheitert nie. `zusatz` hängt z. B. den React-Komponentenstapel an. */
export function fehlerMelden(quelle: Quelle, fehler: unknown, zusatz?: string | null): void {
  const { meldung, stapel } = fehlerTeile(fehler);
  if (meldung === letzte && ++wiederholt > 3) return;
  if (meldung !== letzte) {
    letzte = meldung;
    wiederholt = 0;
  }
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

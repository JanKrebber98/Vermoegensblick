// Sofort speichern und Rückgängig (KAN-49).
//
// Jede Änderung der Oberfläche läuft über `aendern`: Sie wird sofort als eine Transaktion gespeichert
// und bringt die Befehle mit, die sie wieder zurücknehmen. „Rückgängig“ führt die Umkehrbefehle der
// letzten Änderung aus (wieder als eine Transaktion). Der Verlauf lebt nur im Speicher und wird beim
// Sperren geleert. Jede Änderung und jedes Rückgängig erhöht `stand`: Ansichten laden dann neu.
import { useSyncExternalStore } from "react";
import type { Befehl, Ergebnis } from "../db";
import { speichern } from "./tabellen";

export interface Aenderung {
  /** Kurz für den Nutzer, z. B. „Konto „Depot“ umbenannt“ */
  beschreibung: string;
  befehle: Befehl[];
  /** Befehle, die die Änderung zurücknehmen; bei Neuanlagen aus den Ergebnissen (neue id). */
  rueckgaengig: Befehl[] | ((ergebnisse: Ergebnis[]) => Befehl[]);
}

interface Eintrag {
  beschreibung: string;
  befehle: Befehl[];
}

export interface Verlauf {
  /** Zählt jede Änderung und jedes Rückgängig */
  stand: number;
  /** Beschreibung der Änderung, die „Rückgängig“ zurücknehmen würde */
  letzte: string | null;
}

/** So viele Änderungen lassen sich nacheinander zurücknehmen. */
export const MAX_RUECKGAENGIG = 50;

let stapel: Eintrag[] = [];
let verlauf: Verlauf = { stand: 0, letzte: null };
let laeuft = false;
const hoerer = new Set<() => void>();

function melden() {
  verlauf = { stand: verlauf.stand + 1, letzte: stapel.length ? stapel[stapel.length - 1].beschreibung : null };
  hoerer.forEach((h) => h());
}

/** Speichert eine Änderung sofort und merkt sie sich für „Rückgängig“. */
export async function aendern(a: Aenderung): Promise<Ergebnis[]> {
  const ergebnisse = await speichern(...a.befehle);
  const zurueck = typeof a.rueckgaengig === "function" ? a.rueckgaengig(ergebnisse) : a.rueckgaengig;
  stapel.push({ beschreibung: a.beschreibung, befehle: zurueck });
  if (stapel.length > MAX_RUECKGAENGIG) stapel.shift();
  melden();
  return ergebnisse;
}

/**
 * Nimmt die letzte Änderung zurück und liefert ihre Beschreibung (null, wenn es nichts gibt oder
 * gerade schon ein Rückgängig läuft). Scheitert es, bleibt die Änderung im Verlauf.
 */
export async function rueckgaengig(): Promise<string | null> {
  if (laeuft || !stapel.length) return null;
  laeuft = true;
  try {
    const letzte = stapel[stapel.length - 1];
    await speichern(...letzte.befehle);
    stapel.pop();
    melden();
    return letzte.beschreibung;
  } finally {
    laeuft = false;
  }
}

/** Beim Sperren: nichts darf über das Sperren hinweg zurückgenommen werden. */
export function verlaufLeeren() {
  stapel = [];
  melden();
}

function abonnieren(h: () => void) {
  hoerer.add(h);
  return () => hoerer.delete(h);
}

/** Aktueller Verlauf; die Komponente zeichnet nach jeder Änderung neu. */
export function useVerlauf(): Verlauf {
  return useSyncExternalStore(abonnieren, () => verlauf);
}

// ---------------------------------------------------------------- Bausteine für die Tabellen

/** Neuanlage; Rückgängig entfernt die neue Zeile wieder. */
export function neuAnlegen<W>(tab: { tabelle: string; anlegen(werte: W): Befehl }, werte: W, beschreibung: string): Aenderung {
  return {
    beschreibung,
    befehle: [tab.anlegen(werte)],
    rueckgaengig: (ergebnisse) => [{ sql: `DELETE FROM ${tab.tabelle} WHERE id = ?`, params: [ergebnisse[0].letzte_id] }],
  };
}

/** Änderung einzelner Felder; Rückgängig setzt genau diese Felder auf die Werte von vorher. */
export async function bearbeiten<T extends { id: number }, A extends Partial<Omit<T, "id">>>(
  tab: { nachId(id: number): Promise<T | null>; aendern(id: number, aenderung: A): Befehl },
  id: number,
  aenderung: A,
  beschreibung: string,
): Promise<Aenderung> {
  const alt = await tab.nachId(id);
  if (!alt) throw new Error(`Eintrag ${id} nicht gefunden`);
  const vorher = Object.fromEntries(
    Object.keys(aenderung).map((k) => [k, (alt as Record<string, unknown>)[k]]),
  ) as A;
  return { beschreibung, befehle: [tab.aendern(id, aenderung)], rueckgaengig: [tab.aendern(id, vorher)] };
}

/** In den Papierkorb legen (`ja = false`: zurückholen); Rückgängig macht das Gegenteil. */
export function papierkorb(
  tab: { inPapierkorb(id: number, ja?: boolean): Befehl },
  id: number,
  ja: boolean,
  beschreibung: string,
): Aenderung {
  return { beschreibung, befehle: [tab.inPapierkorb(id, ja)], rueckgaengig: [tab.inPapierkorb(id, !ja)] };
}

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
  /** Was zuletzt passiert ist, z. B. für die kurze Bestätigung „Gespeichert“ */
  ereignis: "gespeichert" | "zurueckgenommen" | "geleert" | null;
}

/** So viele Änderungen lassen sich nacheinander zurücknehmen. */
export const MAX_RUECKGAENGIG = 50;

let stapel: Eintrag[] = [];
let verlauf: Verlauf = { stand: 0, letzte: null, ereignis: null };
/** Wird beim Leeren erhöht: Ergebnisse aus der Zeit davor kommen nicht mehr in den Verlauf. */
let generation = 0;
/** Alle Änderungen und Rückgängig laufen streng nacheinander (KAN-292). */
let warteschlange: Promise<unknown> = Promise.resolve();
let rueckgaengigWartet = false;
const hoerer = new Set<() => void>();

function melden(ereignis: Verlauf["ereignis"]) {
  verlauf = {
    stand: verlauf.stand + 1,
    letzte: stapel.length ? stapel[stapel.length - 1].beschreibung : null,
    ereignis,
  };
  hoerer.forEach((h) => h());
}

function nacheinander<E>(schritt: () => Promise<E>): Promise<E> {
  const ergebnis = warteschlange.then(schritt);
  warteschlange = ergebnis.catch(() => {});
  return ergebnis;
}

/** Ein Umkehrbefehl ließ sich nicht ausführen; die Änderung wurde aus dem Verlauf genommen. */
export class NichtZuruecknehmbar extends Error {}

/**
 * Speichert eine Änderung sofort und merkt sie sich für „Rückgängig“. Eine Funktion statt einer
 * fertigen Änderung wird erst in der Warteschlange aufgerufen (z. B. `bearbeiten`, das die alten
 * Werte liest), damit sie den Stand nach allen vorherigen Änderungen sieht.
 */
export function aendern(a: Aenderung | (() => Promise<Aenderung>)): Promise<Ergebnis[]> {
  // Generation beim Aufruf merken: eine vor dem Sperren angestoßene Änderung gehört zum alten Verlauf.
  const gen = generation;
  return nacheinander(async () => {
    const aenderung = typeof a === "function" ? await a() : a;
    // Nichts zu tun (z. B. schon am Rand): kein Eintrag im Verlauf.
    if (!aenderung.befehle.length) return [];
    const ergebnisse = await speichern(...aenderung.befehle);
    const zurueck = typeof aenderung.rueckgaengig === "function" ? aenderung.rueckgaengig(ergebnisse) : aenderung.rueckgaengig;
    if (gen === generation) {
      stapel.push({ beschreibung: aenderung.beschreibung, befehle: zurueck });
      if (stapel.length > MAX_RUECKGAENGIG) stapel.shift();
    }
    melden("gespeichert");
    return ergebnisse;
  });
}

/**
 * Nimmt die letzte Änderung zurück und liefert ihre Beschreibung (null, wenn es nichts gibt).
 * Scheitert es, wird die Änderung aus dem Verlauf genommen, damit die davor erreichbar bleiben,
 * und es kommt `NichtZuruecknehmbar` mit einem Text für den Nutzer.
 */
export function rueckgaengig(): Promise<string | null> {
  // Ein Doppelklick nimmt nur eine Änderung zurück: solange ein Rückgängig wartet, zählt kein zweites.
  if (rueckgaengigWartet) return Promise.resolve(null);
  rueckgaengigWartet = true;
  const gen = generation;
  return nacheinander(async () => {
    try {
      // Zwischendurch gesperrt: der alte Verlauf gilt nicht mehr.
      if (gen !== generation) return null;
      const letzte = stapel.pop();
      if (!letzte) return null;
      try {
        await speichern(...letzte.befehle);
        return letzte.beschreibung;
      } catch (e) {
        throw new NichtZuruecknehmbar(
          `„${letzte.beschreibung}“ lässt sich nicht zurücknehmen und bleibt, wie sie ist (${e instanceof Error ? e.message : String(e)}).`,
        );
      } finally {
        melden("zurueckgenommen");
      }
    } finally {
      rueckgaengigWartet = false;
    }
  });
}

/** Beim Sperren: nichts darf über das Sperren hinweg zurückgenommen werden. */
export function verlaufLeeren() {
  generation++;
  stapel = [];
  melden("geleert");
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
    rueckgaengig: (ergebnisse) => [
      {
        sql: `DELETE FROM ${tab.tabelle} WHERE id = ?`,
        params: [ergebnisse[0].letzte_id],
      },
    ],
  };
}

/** Änderung einzelner Felder; Rückgängig setzt genau diese Felder auf die Werte von vorher. Aufruf: `aendern(bearbeiten(…))`. */
export function bearbeiten<T extends { id: number }, A extends Partial<Omit<T, "id">>>(
  tab: {
    nachId(id: number): Promise<T | null>;
    aendern(id: number, aenderung: A): Befehl;
  },
  id: number,
  aenderung: A,
  beschreibung: string,
): () => Promise<Aenderung> {
  // Als Funktion: `aendern` ruft sie erst in der Warteschlange auf, die alten Werte sind dann aktuell.
  return async () => {
    const alt = await tab.nachId(id);
    if (!alt) throw new Error(`Eintrag ${id} nicht gefunden`);
    const vorher = Object.fromEntries(Object.keys(aenderung).map((k) => [k, (alt as Record<string, unknown>)[k]])) as A;
    return {
      beschreibung,
      befehle: [tab.aendern(id, aenderung)],
      rueckgaengig: [tab.aendern(id, vorher)],
    };
  };
}

/** In den Papierkorb legen (`ja = false`: zurückholen); Rückgängig macht das Gegenteil. */
export function papierkorb(
  tab: { inPapierkorb(id: number, ja?: boolean): Befehl },
  id: number,
  ja: boolean,
  beschreibung: string,
): Aenderung {
  return {
    beschreibung,
    befehle: [tab.inPapierkorb(id, ja)],
    rueckgaengig: [tab.inPapierkorb(id, !ja)],
  };
}

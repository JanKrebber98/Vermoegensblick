// Konten und Depots verwalten (KAN-26). Wie bei den Anlagearten liefert jede Funktion eine Änderung
// für `aendern(…)`; Entfernen heißt Papierkorb. Die Reihenfolge ist die Reihenfolge im Werte-Assistenten.
import { type Befehl, db } from "../db";
import { type Aenderung, bearbeiten, neuAnlegen, papierkorb } from "./aenderungen";
import { type Konto, konten } from "./tabellen";

export type NeuesKonto = Pick<Konto, "profil_id" | "bank" | "name" | "notiz" | "reihenfolge">;

/** „Comdirect – Depot“ */
export const kontoName = (k: Pick<Konto, "bank" | "name">) => `${k.bank} – ${k.name}`;

export function kontoAnlegen(k: NeuesKonto): Aenderung {
  return neuAnlegen(konten, k, `Konto „${kontoName(k)}“ angelegt`);
}

export function kontoBearbeiten(id: number, aenderung: Partial<Omit<Konto, "id" | "im_papierkorb">>, beschreibung: string) {
  return bearbeiten(konten, id, aenderung, beschreibung);
}

/** Anlagen je Konto, die nicht im Papierkorb liegen. */
export async function anlagenJeKonto(): Promise<Map<number, number>> {
  const zeilen = await db.abfrage<{ konto_id: number; anzahl: number }>(
    "SELECT konto_id, COUNT(*) AS anzahl FROM position WHERE im_papierkorb = 0 GROUP BY konto_id",
  );
  return new Map(zeilen.map((z) => [z.konto_id, z.anzahl]));
}

/**
 * Konto entfernen. Hat es Anlagen, muss vorher gefragt werden, wohin: in ein anderes Konto (z. B. nach
 * einem Depotwechsel) oder mit ihrer ganzen Historie in den Papierkorb. Die Historie bleibt immer erhalten.
 */
export function kontoEntfernen(konto: Pick<Konto, "id" | "bank" | "name">, ziel: { konto_id: number } | "papierkorb") {
  return async (): Promise<Aenderung> => {
    if (ziel !== "papierkorb" && ziel.konto_id === konto.id) throw new Error("Die Anlagen können nicht in dasselbe Konto wandern.");
    const ids = (
      await db.abfrage<{ id: number }>("SELECT id FROM position WHERE im_papierkorb = 0 AND konto_id = ? ORDER BY id", [konto.id])
    ).map((p) => p.id);
    const platz = ids.map(() => "?").join(", ");
    const befehle: Befehl[] = [];
    const rueckgaengig: Befehl[] = [];
    let beschreibung = `Konto „${kontoName(konto)}“ entfernt`;
    if (ids.length) {
      if (ziel === "papierkorb") {
        befehle.push({ sql: `UPDATE position SET im_papierkorb = ? WHERE id IN (${platz})`, params: [1, ...ids] });
        rueckgaengig.push({ sql: `UPDATE position SET im_papierkorb = ? WHERE id IN (${platz})`, params: [0, ...ids] });
        beschreibung += ` (mit ${ids.length} Anlage${ids.length === 1 ? "" : "n"})`;
      } else {
        befehle.push({ sql: `UPDATE position SET konto_id = ? WHERE id IN (${platz})`, params: [ziel.konto_id, ...ids] });
        rueckgaengig.push({ sql: `UPDATE position SET konto_id = ? WHERE id IN (${platz})`, params: [konto.id, ...ids] });
      }
    }
    const p = papierkorb(konten, konto.id, true, beschreibung);
    return { beschreibung, befehle: [...befehle, ...p.befehle], rueckgaengig: [...(p.rueckgaengig as Befehl[]), ...rueckgaengig] };
  };
}

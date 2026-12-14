// Töpfe für das Rebalancing verwalten (KAN-66): anlegen, umbenennen, Zielquote und Spielraum ändern,
// sortieren, entfernen. Jede Funktion liefert eine Änderung für `aendern(…)` (mit Rückgängig).
// Töpfe haben keinen Papierkorb: Entfernen löscht den Topf, seine Klassen haben danach keinen Topf mehr.
import { type Befehl, db } from "../db";
import { type Aenderung, bearbeiten, neuAnlegen } from "./aenderungen";
import { type Topf, toepfe } from "./tabellen";

export function topfAnlegen(name: string, reihenfolge: number): Aenderung {
  return neuAnlegen(toepfe, { name, ziel_prozent: "0", toleranz_prozent: "3", reihenfolge }, `Topf „${name}“ angelegt`);
}

export function topfBearbeiten(id: number, aenderung: Partial<Omit<Topf, "id">>, beschreibung: string) {
  return bearbeiten(toepfe, id, aenderung, beschreibung);
}

/**
 * Topf entfernen. Seine Klassen (auch die im Papierkorb) bekommen keinen Topf und zählen beim
 * Rebalancing nicht mehr mit. Rückgängig legt den Topf mit derselben id wieder an und ordnet sie neu zu.
 */
export function topfEntfernen(topf: Pick<Topf, "id" | "name">) {
  return async (): Promise<Aenderung> => {
    const alt = await toepfe.nachId(topf.id);
    if (!alt) throw new Error(`Der Topf „${topf.name}“ ist schon entfernt.`);
    const zeilen = await db.abfrage<{ id: number }>("SELECT id FROM klasse WHERE topf_id = ? ORDER BY id", [topf.id]);
    const ids = zeilen.map((z) => z.id);
    const platz = ids.map(() => "?").join(", ");
    const befehle: Befehl[] = [];
    const rueckgaengig: Befehl[] = [
      {
        sql: "INSERT INTO topf (id, name, ziel_prozent, toleranz_prozent, reihenfolge) VALUES (?, ?, ?, ?, ?)",
        params: [alt.id, alt.name, alt.ziel_prozent, alt.toleranz_prozent, alt.reihenfolge],
      },
    ];
    // Erst die Klassen lösen, dann löschen (Fremdschlüssel)
    if (ids.length) {
      befehle.push({ sql: `UPDATE klasse SET topf_id = NULL WHERE id IN (${platz})`, params: ids });
      rueckgaengig.push({ sql: `UPDATE klasse SET topf_id = ? WHERE id IN (${platz})`, params: [alt.id, ...ids] });
    }
    befehle.push(toepfe.entfernen(alt.id));
    return { beschreibung: `Topf „${alt.name}“ entfernt`, befehle, rueckgaengig };
  };
}

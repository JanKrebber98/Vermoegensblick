// Anlagen bearbeiten, verschieben, umstellen und entfernen (KAN-28). Jede Funktion liefert eine Änderung
// für `aendern(…)` und liest erst in der Warteschlange, was in der Datenbank steht. Rückgängig stellt
// jeweils den vorigen Stand wieder her (Buchungen mit ihrer alten id).
import type { Befehl } from "../db";
import { type GeaenderteAngaben, buchungenUmrechnen, kaeufeAusVerlauf, staendeUmrechnen, wechselArt } from "../position";
import { istWertpapier } from "../anlegen";
import type { Buchung } from "../rechnen/einstand";
import { type Aenderung, papierkorb } from "./aenderungen";
import { gemerkt, laufLesen } from "./aktualisieren";
import { schreib } from "./spalten";
import { Big } from "../rechnen/dezimal";
import { buchungen, feldWerte, positionen, type Position, schemata, typen, wertstaende } from "./tabellen";

const B = schemata.buchung;

function buchungEinfuegen(positionId: number, b: Buchung, id?: number): Befehl {
  const spalten = ["position_id", "datum", "art", "stueckzahl", "betrag"];
  const params = [
    positionId,
    schreib(B.datum, b.datum, "buchung.datum"),
    schreib(B.art, b.art, "buchung.art"),
    schreib(B.stueckzahl, b.stueckzahl, "buchung.stueckzahl"),
    schreib(B.betrag, b.betrag, "buchung.betrag"),
  ];
  if (id !== undefined) {
    spalten.unshift("id");
    params.unshift(id);
  }
  return { sql: `INSERT INTO buchung (${spalten.join(", ")}) VALUES (${spalten.map(() => "?").join(", ")})`, params };
}

async function laden(id: number): Promise<Position> {
  const p = await positionen.nachId(id);
  if (!p || p.im_papierkorb) throw new Error("Diese Anlage gibt es nicht mehr oder sie liegt im Papierkorb.");
  return p;
}

/** Umbauten an Wertständen und Buchungen nicht mitten in einem Durchgang von „Werte aktualisieren“. */
function nichtImLauf(p: Position) {
  if (gemerkt(p.id)) {
    throw new Error(`„${p.name}“ hast du gerade in „Werte aktualisieren“ geändert. Schließ das zuerst ab, dann kannst du das hier ändern.`);
  }
}

/** Name, ISIN, Zins, Laufzeit, Notiz und eigene Felder (KAN-148). Feldwert `null`: leeren. */
export function anlageBearbeiten(id: number, position: GeaenderteAngaben, feldwerte: { feld_id: number; wert: string | null }[]) {
  return async (): Promise<Aenderung> => {
    const alt = await laden(id);
    const altFelder = new Map((await feldWerte.fuerPosition(id, { mitPapierkorb: true })).map((f) => [f.feld_id, f.wert]));
    const befehle: Befehl[] = [];
    const rueckgaengig: Befehl[] = [];
    const schluessel = Object.keys(position) as (keyof GeaenderteAngaben)[];
    if (schluessel.length) {
      befehle.push(positionen.aendern(id, position));
      rueckgaengig.push(positionen.aendern(id, Object.fromEntries(schluessel.map((k) => [k, alt[k]]))));
    }
    const loeschen = (feld_id: number): Befehl => ({ sql: "DELETE FROM feld_wert WHERE position_id = ? AND feld_id = ?", params: [id, feld_id] });
    for (const f of feldwerte) {
      befehle.push(f.wert === null ? loeschen(f.feld_id) : feldWerte.setzen({ position_id: id, feld_id: f.feld_id, wert: f.wert }));
      const vorher = altFelder.get(f.feld_id);
      rueckgaengig.push(vorher === undefined ? loeschen(f.feld_id) : feldWerte.setzen({ position_id: id, feld_id: f.feld_id, wert: vorher }));
    }
    return { beschreibung: `Anlage „${alt.name}“ geändert`, befehle, rueckgaengig };
  };
}

/** In ein anderes Konto, dort ans Ende (Reihenfolge je Konto, KAN-149). */
export function anlageInKonto(id: number, kontoId: number, kontoText: string) {
  return async (): Promise<Aenderung> => {
    const p = await laden(id);
    if (p.konto_id === kontoId) throw new Error("Die Anlage liegt schon in diesem Konto.");
    const sql = "UPDATE position SET konto_id = ?, reihenfolge = (SELECT COALESCE(MAX(reihenfolge) + 1, 0) FROM position WHERE konto_id = ?) WHERE id = ?";
    return {
      beschreibung: `„${p.name}“ nach „${kontoText}“ verschoben`,
      befehle: [{ sql, params: [kontoId, kontoId, id] }],
      rueckgaengig: [positionen.aendern(id, { konto_id: p.konto_id, reihenfolge: p.reihenfolge })],
    };
  };
}

/** Einfach → genau: der Verlauf wird zu Käufen und Verkäufen (KAN-151). */
export function anlageZuGenau(id: number) {
  return async (): Promise<Aenderung> => {
    const p = await laden(id);
    const t = await typen.nachId(p.typ_id);
    if (!t || !istWertpapier(t.eingabeart)) throw new Error("Käufe und Verkäufe einzeln gibt es nur bei Wertpapieren.");
    if (p.erfassung === "genau") throw new Error("Bei dieser Anlage trägst du Käufe und Verkäufe schon einzeln ein.");
    nichtImLauf(p);
    const [staende, alt] = await Promise.all([wertstaende.alle({ wo: { position_id: id } }), buchungen.alle({ wo: { position_id: id } })]);
    const neu = kaeufeAusVerlauf(staende, alt);
    if (!neu.some((b) => b.art === "kauf")) {
      throw new Error(`Bei „${p.name}“ steht noch keine Stückzahl. Trag sie zuerst bei „Werte aktualisieren“ ein.`);
    }
    const befehle: Befehl[] = [
      ...alt.map((b) => ({ sql: "DELETE FROM buchung WHERE id = ?", params: [b.id] })),
      ...neu.map((b) => buchungEinfuegen(id, b)),
      positionen.aendern(id, { erfassung: "genau" }),
    ];
    const erste = alt.length;
    return {
      beschreibung: `„${p.name}“: Käufe und Verkäufe ab jetzt einzeln`,
      befehle,
      rueckgaengig: (e) => [
        ...neu.map((_, i) => ({ sql: "DELETE FROM buchung WHERE id = ?", params: [e[erste + i].letzte_id] })),
        ...alt.map((b) => buchungEinfuegen(id, b, b.id)),
        positionen.aendern(id, { erfassung: "einfach" }),
      ],
    };
  };
}

/**
 * In einen anderen Typ (KAN-150). Bei anderer Eingabeart werden Wertstände und Buchungen umgerechnet;
 * wird eine Betrags-Art zum Wertpapier, kommt `heute` (Stückzahl und Kurs) als neuer Wertstand dazu.
 */
export function anlageInTyp(id: number, typId: number, heute: { datum: string; stueckzahl: string; kurs: string } | null) {
  return async (): Promise<Aenderung> => {
    const p = await laden(id);
    if (p.typ_id === typId) throw new Error("Die Anlage hat schon diesen Typ.");
    const [von, nach] = await Promise.all([typen.nachId(p.typ_id), typen.nachId(typId)]);
    if (!von || !nach || nach.im_papierkorb) throw new Error("Diesen Typ gibt es nicht mehr.");
    const w = wechselArt(von.eingabeart, nach.eingabeart);
    if (w.art !== "gleich" && w.art !== "betrag") nichtImLauf(p);
    if (w.art === "zu_wertpapier" && !heute) throw new Error("Bitte gib Stückzahl und Kurs von heute ein.");
    // Der neue Wertstand würde die Anlage im offenen Lauf als erledigt zählen (KAN-300)
    if (w.art === "zu_wertpapier" && (await laufLesen()) !== null) {
      throw new Error("Schließ zuerst „Werte aktualisieren“ ab, dann kannst du die Art wechseln.");
    }

    const befehle: Befehl[] = [];
    const rueckgaengig: Befehl[] = [];
    const positionNeu: Partial<Position> = { typ_id: typId };
    const positionAlt: Partial<Position> = { typ_id: p.typ_id };
    if (w.art === "zu_betrag" && p.erfassung === "genau") {
      positionNeu.erfassung = "einfach";
      positionAlt.erfassung = "genau";
    }
    befehle.push(positionen.aendern(id, positionNeu));
    rueckgaengig.push(positionen.aendern(id, positionAlt));

    if (w.art === "wertpapier" || w.art === "zu_betrag") {
      const [staende, alt] = await Promise.all([wertstaende.alle({ wo: { position_id: id } }), buchungen.alle({ wo: { position_id: id } })]);
      const neueStaende = staendeUmrechnen(staende, von.eingabeart, w, p.erfassung === "genau" ? alt : undefined);
      const neueBuchungen = buchungenUmrechnen(alt, w);
      // Ein Nennwert hat höchstens 2 Nachkommastellen
      const mengen = [...neueStaende, ...neueBuchungen].map((x) => x?.stueckzahl).filter((x): x is string => typeof x === "string");
      if (w.art === "wertpapier" && w.faktor === "mal100" && mengen.some((m) => !Big(m).round(2).eq(Big(m)))) {
        throw new Error("Die Stückzahlen lassen sich nicht genau als Nennwert schreiben. Wähl eine andere Art.");
      }
      neueStaende.forEach((neu, i) => {
        if (!neu) return;
        const s = staende[i];
        befehle.push(wertstaende.aendern(s.id, { stueckzahl: neu.stueckzahl, betrag: neu.betrag }));
        rueckgaengig.push(wertstaende.aendern(s.id, { stueckzahl: s.stueckzahl, betrag: s.betrag }));
      });
      neueBuchungen.forEach((neu, i) => {
        if (!neu) return;
        const b = alt[i];
        befehle.push(buchungen.aendern(b.id, { art: neu.art, stueckzahl: neu.stueckzahl, betrag: neu.betrag }));
        rueckgaengig.push(buchungen.aendern(b.id, { art: b.art, stueckzahl: b.stueckzahl, betrag: b.betrag }));
      });
    }

    let neuerStand: number | null = null;
    if (w.art === "zu_wertpapier" && heute) {
      neuerStand = befehle.length;
      befehle.push(wertstaende.anlegen({ position_id: id, datum: heute.datum, stueckzahl: heute.stueckzahl, kurs: heute.kurs, betrag: null, umrechnungskurs: null }));
    }
    // Rückgängig in umgekehrter Reihenfolge der Änderungen: zuerst den neuen Stand entfernen
    return {
      beschreibung: `„${p.name}“ zu „${nach.name}“ verschoben`,
      befehle,
      rueckgaengig: (e) => [...(neuerStand === null ? [] : [{ sql: "DELETE FROM wertstand WHERE id = ?", params: [e[neuerStand].letzte_id] }]), ...rueckgaengig],
    };
  };
}

/** Mit ganzer Historie (Wertstände, Buchungen, Erträge, Felder) in den Papierkorb (KAN-152). */
export function anlageEntfernen(p: Pick<Position, "id" | "name">): Aenderung {
  return papierkorb(positionen, p.id, true, `Anlage „${p.name}“ entfernt`);
}

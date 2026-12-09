// Werte eigener Felder (KAN-42): Eingabe prüfen und als Text speichern, für die Anzeige zurückwandeln.
// Gespeichert wird je Feldart:
//   text → Text · zahl, prozent → Dezimaltext („0.2“) · betrag → ganze Cent („129900“)
//   datum → ISO („2027-03-15“) · auswahl → einer der Auswahlwerte · ja_nein → „1“ oder „0“
// Leere Eingabe ergibt null: alle eigenen Felder sind freiwillig.
import type { Feldart } from "./daten/tabellen";
import { type Eingabe, leseBetragCent, leseDatum, leseDezimal } from "./rechnen/eingabe";
import { zeigeBetrag, zeigeDatum, zeigeZahl } from "./rechnen/anzeige";
import { centZuEuro } from "./rechnen/dezimal";

export function feldWertLesen(
  feldart: Feldart,
  roh: string | boolean,
  auswahlwerte: readonly string[] | null = null,
  heute?: string,
): Eingabe<string | null> {
  if (feldart === "ja_nein") return { ok: true, wert: roh === true || roh === "1" ? "1" : "0" };
  const text = String(roh).trim();
  if (text === "") return { ok: true, wert: null };
  switch (feldart) {
    case "text":
      return { ok: true, wert: text };
    case "zahl":
    case "prozent": {
      const e = leseDezimal(text);
      return e.ok ? { ok: true, wert: e.wert.toFixed() } : e;
    }
    case "betrag": {
      const e = leseBetragCent(text);
      return e.ok ? { ok: true, wert: String(e.wert) } : e;
    }
    case "datum":
      return heute === undefined ? leseDatum(text) : leseDatum(text, heute);
    case "auswahl":
      return auswahlwerte?.includes(text)
        ? { ok: true, wert: text }
        : { ok: false, fehler: `Bitte einen der Werte wählen: ${(auswahlwerte ?? []).join(", ")}.` };
  }
}

/** Gespeicherter Wert → Text für Tabelle und Formular. Leer zeigt „–“. */
export function feldWertAnzeigen(feldart: Feldart, wert: string | null): string {
  if (wert === null || wert === "") return "–";
  switch (feldart) {
    case "text":
    case "auswahl":
      return wert;
    case "zahl":
      return zeigeZahl(wert, { max: 6 });
    case "prozent":
      return `${zeigeZahl(wert, { max: 4 })} %`;
    case "betrag":
      return zeigeBetrag(Number(wert));
    case "datum":
      return zeigeDatum(wert);
    case "ja_nein":
      return wert === "1" ? "Ja" : "Nein";
  }
}

/** Gespeicherter Wert → Text im Eingabefeld (zum Bearbeiten, KAN-148); `feldWertLesen` liest ihn wieder. */
export function feldWertAlsEingabe(feldart: Feldart, wert: string | null): string {
  if (wert === null) return "";
  switch (feldart) {
    case "zahl":
    case "prozent":
      return wert.replace(".", ",");
    case "betrag":
      return centZuEuro(Number(wert)).toFixed(2).replace(".", ",");
    case "datum":
      return zeigeDatum(wert);
    default:
      return wert;
  }
}

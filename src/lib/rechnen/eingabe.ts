// Eingaben aus Textfeldern lesen: deutsche Schreibweise zuerst, kopierte Werte mit Punkt gehen auch.
// Jede Funktion liefert entweder den Wert oder eine kurze Meldung für den Nutzer (Du-Form).
import { Big, type Dezimal, euroZuCent, nachkommastellen } from "./dezimal";

export type Eingabe<T> = { ok: true; wert: T } | { ok: false; fehler: string };

const gut = <T>(wert: T): Eingabe<T> => ({ ok: true, wert });
const schlecht = <T>(fehler: string): Eingabe<T> => ({ ok: false, fehler });

const KEINE_ZAHL = "Bitte gib eine Zahl ein.";
const UNKLARE_ZAHL = "Diese Zahl ist nicht eindeutig. Bitte schreib sie wie 1.234,56.";
const MIT_KOMMA = "Bitte schreib die Zahl mit Komma, z. B. 3,452.";

/** Tausendergruppen: erste Gruppe 1–3 Ziffern ohne führende Null, alle weiteren genau 3. */
function tausenderGruppen(teil: string, trenner: string): string | null {
  const gruppen = teil.split(trenner);
  if (!/^[1-9]\d{0,2}$/.test(gruppen[0])) return null;
  if (!gruppen.slice(1).every((g) => /^\d{3}$/.test(g))) return null;
  return gruppen.join("");
}

/**
 * Liest eine Zahl. Regeln für Komma und Punkt:
 * - Nur Komma: es trennt die Nachkommastellen („1234,5“); mehrere Kommas sind unklar.
 * - Komma und Punkt: das letzte Zeichen trennt die Nachkommastellen, das andere Tausender.
 * - Nur Punkt: „1.234“ und „1.234.567“ sind Tausenderpunkte (so schreibt man in Deutschland);
 *   jeder andere einzelne Punkt ist ein Dezimalpunkt („1234.56“, „98.40“).
 * Leerzeichen, „€“ und „%“ werden ignoriert, „−“ zählt wie „-“.
 *
 * `punktUnklar`: bei Stückzahl und Kurs ist „3.452“ meist 3,452 gemeint, nicht 3452. Dann wird
 * ein einzelner Punkt mit genau drei Ziffern dahinter abgelehnt, statt still Tausend zu lesen.
 */
export function leseDezimal(roh: string, { punktUnklar = false }: { punktUnklar?: boolean } = {}): Eingabe<Dezimal> {
  let s = roh.replace(/[\s€%]/g, "").replace(/−/g, "-");
  if (s === "") return schlecht(KEINE_ZAHL);

  let vorzeichen = "";
  if (s[0] === "+" || s[0] === "-") {
    vorzeichen = s[0] === "-" ? "-" : "";
    s = s.slice(1);
  }
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return schlecht(KEINE_ZAHL);

  const kommas = s.split(",").length - 1;
  const punkte = s.split(".").length - 1;
  let ganz: string | null;
  let bruch = "";

  if (kommas > 0 && punkte > 0) {
    const dez = s.lastIndexOf(",") > s.lastIndexOf(".") ? "," : ".";
    const grp = dez === "," ? "." : ",";
    if (s.split(dez).length - 1 !== 1) return schlecht(UNKLARE_ZAHL);
    const [vorne, hinten] = s.split(dez);
    if (hinten.includes(grp)) return schlecht(UNKLARE_ZAHL);
    ganz = tausenderGruppen(vorne, grp);
    bruch = hinten;
  } else if (kommas > 0) {
    if (kommas > 1) return schlecht(UNKLARE_ZAHL);
    [ganz, bruch] = s.split(",");
  } else if (punkte > 1) {
    ganz = tausenderGruppen(s, ".");
  } else if (punkte === 1) {
    const tausender = tausenderGruppen(s, ".");
    if (tausender !== null) {
      if (punktUnklar) return schlecht(MIT_KOMMA);
      ganz = tausender;
    } else {
      [ganz, bruch] = s.split(".");
    }
  } else {
    ganz = s;
  }

  if (ganz === null) return schlecht(UNKLARE_ZAHL);
  if (ganz === "" && bruch === "") return schlecht(KEINE_ZAHL);
  return gut(Big(`${vorzeichen}${ganz || "0"}.${bruch || "0"}`));
}

/** Euro-Betrag in ganze Cent; mehr als zwei Nachkommastellen werden kaufmännisch gerundet. */
export function leseBetragCent(roh: string): Eingabe<number> {
  const e = leseDezimal(roh);
  if (!e.ok) return e;
  const cent = euroZuCent(e.wert);
  if (cent === null) return schlecht("Dieser Betrag ist zu groß.");
  return gut(cent);
}

function leseNichtNegativ(roh: string, maxStellen: number, name: string): Eingabe<string> {
  const e = leseDezimal(roh, { punktUnklar: true });
  if (!e.ok) return e;
  if (e.wert.lt(0)) return schlecht(`${name} kann nicht negativ sein.`);
  if (nachkommastellen(e.wert) > maxStellen) {
    return schlecht(`Höchstens ${maxStellen} Stellen nach dem Komma.`);
  }
  return gut(e.wert.toString());
}

/** Stückzahl als Dezimaltext („3.452118“), höchstens 6 Nachkommastellen (Sparplan-Anteile). */
export const leseStueckzahl = (roh: string) => leseNichtNegativ(roh, 6, "Die Stückzahl");

/** Kurs als Dezimaltext („98.4“), höchstens 4 Nachkommastellen. */
export const leseKurs = (roh: string) => leseNichtNegativ(roh, 4, "Der Kurs");

function tageImMonat(jahr: number, monat: number): number {
  return new Date(Date.UTC(jahr, monat, 0)).getUTCDate();
}

export function heuteIso(): string {
  const d = new Date();
  const zwei = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
}

/**
 * Datum „15.03.2027“, „5.3.2027“, „15.03.27“ oder „2027-03-15“ → ISO-Text „2027-03-15“.
 * Zweistellige Jahre: bis 10 Jahre nach `heute` als 20xx, sonst 19xx („01.01.95“ → 1995).
 */
export function leseDatum(roh: string, heute: string = heuteIso()): Eingabe<string> {
  const s = roh.trim();
  let tag: number, monat: number, jahr: number;
  const deutsch = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/.exec(s);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (deutsch) {
    tag = Number(deutsch[1]);
    monat = Number(deutsch[2]);
    jahr = Number(deutsch[3]);
    if (deutsch[3].length === 2) {
      jahr += 2000;
      if (jahr > Number(heute.slice(0, 4)) + 10) jahr -= 100;
    }
  } else if (iso) {
    jahr = Number(iso[1]);
    monat = Number(iso[2]);
    tag = Number(iso[3]);
  } else {
    return schlecht("Bitte ein Datum wie 15.03.2027 eingeben.");
  }
  if (monat < 1 || monat > 12 || tag < 1 || tag > tageImMonat(jahr, monat)) {
    return schlecht("Dieses Datum gibt es nicht.");
  }
  const zwei = (n: number) => String(n).padStart(2, "0");
  return gut(`${jahr}-${zwei(monat)}-${zwei(tag)}`);
}

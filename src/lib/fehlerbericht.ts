// Texte zum Fehlerbericht (KAN-277): wo die Datei liegt und wie sie zu Jan kommt.
import type { BerichtGespeichert, BerichtOrt } from "./db";

export function ortText(ort: BerichtOrt): string {
  if (ort.art === "desktop") return "auf deinem Desktop (dem Bildschirm mit den Symbolen)";
  return ort.name ? `auf dem USB-Stick „${ort.name}“ (${ort.buchstabe})` : `auf dem USB-Stick (${ort.buchstabe})`;
}

/** Bestätigung, nummerierte Schritte und ein anderer Weg, wie der Bericht zu Jan kommt. */
export function anleitung(g: BerichtGespeichert): { bestaetigung: string; schritte: string[]; sonst: string } {
  const bestaetigung = `Der Fehlerbericht liegt jetzt ${ortText(g.ort)}. Die Datei heißt „${g.datei}“.`;
  if (g.ort.art === "stick") {
    return {
      bestaetigung,
      schritte: ["Zieh den USB-Stick ab.", "Gib ihn Jan. Er sieht sich den Bericht an seinem Rechner an."],
      sonst: `Du kannst die Datei „${g.datei}“ auch per E-Mail an Jan schicken: Klick in der E-Mail auf „Anhängen“ (oft eine Büroklammer) und wähl links den USB-Stick.`,
    };
  }
  return {
    bestaetigung,
    schritte: [
      "Schreib Jan eine E-Mail.",
      `Häng die Datei „${g.datei}“ an: Klick in der E-Mail auf „Anhängen“ (oft eine Büroklammer), wähl links „Desktop“ und klick die Datei doppelt an.`,
      "Schick die E-Mail ab. Ein kurzer Satz dazu reicht.",
    ],
    sonst: "Ohne E-Mail: Steck einen USB-Stick ein und melde den Fehler noch einmal. Dann kommt der Bericht auf den Stick, und du gibst ihn Jan.",
  };
}

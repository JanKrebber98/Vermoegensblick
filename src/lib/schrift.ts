// Schriftgröße (KAN-51): Grundschrift in px, gespeichert in der Einstellung `schriftgroesse_px`.
// Alle Mantine-Größen sind in rem und wachsen mit der Grundschrift des <html>-Elements mit.
import { useCallback, useEffect, useRef, useState } from "react";
import { einstellungLesen, einstellungSchreiben } from "./einstellungen";

export const SCHRIFTGROESSE = "schriftgroesse_px";
export const SCHRIFT_STANDARD = 18;
export const SCHRIFT_MIN = 14;
export const SCHRIFT_MAX = 28;
const SCHRITT = 2;

/** Gespeicherten Text in eine erlaubte Größe umwandeln; Unsinn ergibt die Standardgröße. */
export function schriftAusText(wert: string | null): number {
  if (wert === null || !/^\d+$/.test(wert)) return SCHRIFT_STANDARD;
  const px = Number(wert);
  return begrenzen(px);
}

export function begrenzen(px: number): number {
  return Math.min(SCHRIFT_MAX, Math.max(SCHRIFT_MIN, px));
}

function anwenden(px: number) {
  document.documentElement.style.fontSize = `${px}px`;
}

/**
 * Liest die Schriftgröße, wendet sie an und hört auf Strg + Mausrad sowie Strg + Plus/Minus/0.
 * Jede Änderung wird sofort gespeichert. Nur im entsperrten Hauptfenster verwenden (braucht die Datenbank).
 */
export function useSchriftgroesse() {
  const [px, setPx] = useState(SCHRIFT_STANDARD);
  // Aktueller Wert auch für die Tasten- und Mausrad-Handler, ohne sie neu zu binden.
  const aktuell = useRef(SCHRIFT_STANDARD);
  // Hat der Nutzer schon selbst verstellt, darf der (spätere) gespeicherte Wert das nicht überschreiben (KAN-292).
  const selbstVerstellt = useRef(false);
  const speicherZeit = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    einstellungLesen(SCHRIFTGROESSE)
      .then((w) => {
        if (selbstVerstellt.current) return;
        const gelesen = schriftAusText(w);
        aktuell.current = gelesen;
        setPx(gelesen);
        anwenden(gelesen);
      })
      .catch(() => anwenden(SCHRIFT_STANDARD));
  }, []);

  const setzen = useCallback((neu: number) => {
    const wert = begrenzen(neu);
    selbstVerstellt.current = true;
    if (wert === aktuell.current) return;
    aktuell.current = wert;
    setPx(wert);
    anwenden(wert);
    // Erst speichern, wenn das Mausrad kurz ruht: nicht bei jeder Raste. Speichern darf scheitern,
    // ohne die Bedienung zu stören; die Größe gilt dann nur bis zum Neustart.
    if (speicherZeit.current) clearTimeout(speicherZeit.current);
    speicherZeit.current = setTimeout(() => {
      einstellungSchreiben(SCHRIFTGROESSE, String(aktuell.current)).catch(() => {});
    }, 400);
  }, []);

  const groesser = useCallback(() => setzen(aktuell.current + SCHRITT), [setzen]);
  const kleiner = useCallback(() => setzen(aktuell.current - SCHRITT), [setzen]);
  const zuruecksetzen = useCallback(() => setzen(SCHRIFT_STANDARD), [setzen]);

  useEffect(() => {
    function rad(e: WheelEvent) {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (e.deltaY < 0) groesser();
      else if (e.deltaY > 0) kleiner();
    }
    function taste(e: KeyboardEvent) {
      if (!e.ctrlKey) return;
      if (e.key === "+" || e.key === "=") groesser();
      else if (e.key === "-") kleiner();
      else if (e.key === "0") zuruecksetzen();
      else return;
      e.preventDefault();
    }
    window.addEventListener("wheel", rad, { passive: false });
    window.addEventListener("keydown", taste);
    return () => {
      window.removeEventListener("wheel", rad);
      window.removeEventListener("keydown", taste);
    };
  }, [groesser, kleiner, zuruecksetzen]);

  return { px, groesser, kleiner, zuruecksetzen, kannGroesser: px < SCHRIFT_MAX, kannKleiner: px > SCHRIFT_MIN };
}

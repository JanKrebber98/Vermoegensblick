// Gemeinsame Bedienbausteine der Verwaltungsseiten (Anlagearten, Konten).
import { useState } from "react";
import { ActionIcon, Button, Group } from "@mantine/core";
import { fehlertext } from "../lib/db";
import { type Aenderung, aendern } from "../lib/daten/aenderungen";
import { Fehlermeldung } from "./FehlerMelden";

export type Erzeugen = () => Aenderung | (() => Promise<Aenderung>) | null;

/** Führt eine Änderung aus; Fehler (auch beim Zusammenstellen, z. B. ungültige Eingaben) werfen. */
export async function ausfuehren(erzeugen: Erzeugen) {
  const a = erzeugen();
  if (a) await aendern(a);
}

/** Für Dialoge: abschicken, bei Erfolg schließen, sonst den Fehler im Dialog zeigen. */
export function useAbschicken(schliessen: () => void) {
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  async function abschicken(erzeugen: Erzeugen) {
    if (laeuft) return;
    setFehler(null);
    setLaeuft(true);
    try {
      await ausfuehren(erzeugen);
      schliessen();
    } catch (e) {
      setFehler(fehlertext(e));
    } finally {
      setLaeuft(false);
    }
  }
  return { fehler, setFehler, laeuft, abschicken };
}

export function Pfeile({ oben, unten, name }: { oben: (() => void) | null; unten: (() => void) | null; name: string }) {
  return (
    <Group gap={4} wrap="nowrap">
      <ActionIcon className="sortier-pfeil" variant="default" size="lg" disabled={!oben} onClick={oben ?? undefined} aria-label={`${name} nach oben`} title="Nach oben">
        ↑
      </ActionIcon>
      <ActionIcon className="sortier-pfeil" variant="default" size="lg" disabled={!unten} onClick={unten ?? undefined} aria-label={`${name} nach unten`} title="Nach unten">
        ↓
      </ActionIcon>
    </Group>
  );
}

export function Fuss({ fehler, laeuft, ok, okText, schliessen }: { fehler: string | null; laeuft: boolean; ok: () => void; okText: string; schliessen: () => void }) {
  return (
    <>
      {fehler && <Fehlermeldung>{fehler}</Fehlermeldung>}
      <Group justify="flex-end">
        <Button variant="default" onClick={schliessen}>Abbrechen</Button>
        <Button loading={laeuft} onClick={ok}>{okText}</Button>
      </Group>
    </>
  );
}

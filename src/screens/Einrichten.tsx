import { useRef, useState } from "react";
import { Button, Code, Paper, PasswordInput, Stack, Text, Title } from "@mantine/core";
import { db, fehlertext } from "../lib/db";
import { CodeAnzeige } from "./CodeAnzeige";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

/** Erster Start: Passwort festlegen, dann den Wiederherstellungscode zeigen und ausdrucken. */
export function Einrichten({ datenOrdner, fertig }: { datenOrdner: string; fertig: () => void }) {
  const [passwort, setPasswort] = useState("");
  const [wiederholung, setWiederholung] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  // Zusätzlich zum State: verhindert doppelte Aufrufe durch gehaltenes Enter,
  // bevor React den neuen State gerendert hat.
  const aktiv = useRef(false);

  async function anlegen() {
    if (aktiv.current) return;
    setFehler(null);
    if (passwort.length < 6) return setFehler("Das Passwort muss mindestens 6 Zeichen haben.");
    if (passwort !== wiederholung) return setFehler("Die beiden Passwörter stimmen nicht überein.");
    aktiv.current = true;
    setLaeuft(true);
    try {
      setCode(await db.einrichten(passwort));
    } catch (e) {
      setFehler(fehlertext(e));
    } finally {
      aktiv.current = false;
      setLaeuft(false);
    }
  }

  if (code) {
    return (
      <Paper withBorder p="xl" maw={640} mx="auto" mt="xl">
        <CodeAnzeige code={code} fertig={fertig} />
      </Paper>
    );
  }

  return (
    <Paper withBorder p="xl" maw={560} mx="auto" mt="xl">
      <Stack>
        <Title order={2}>Willkommen bei Vermögensblick</Title>
        <Text>Lege ein Passwort fest. Ohne Passwort kann niemand deine Daten lesen.</Text>
        <PasswordInput size="lg" label="Passwort" value={passwort} onChange={(e) => setPasswort(e.currentTarget.value)} autoFocus />
        <PasswordInput
          size="lg"
          label="Passwort wiederholen"
          value={wiederholung}
          onChange={(e) => setWiederholung(e.currentTarget.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.repeat && anlegen()}
        />
        {fehler && <Fehlermeldung>{fehler}</Fehlermeldung>}
        <Button size="lg" loading={laeuft} onClick={anlegen}>
          Passwort festlegen
        </Button>
        <Text size="sm" c="dimmed">
          Deine Daten werden hier gespeichert: <Code>{datenOrdner}</Code>
        </Text>
      </Stack>
    </Paper>
  );
}

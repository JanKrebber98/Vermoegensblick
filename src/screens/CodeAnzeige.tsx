import { useState } from "react";
import { Button, Checkbox, Code, Stack, Text, Title } from "@mantine/core";
import { CODE_BESTAETIGT, einstellungSchreiben } from "../lib/einstellungen";
import { fehlertext } from "../lib/db";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

/**
 * Zeigt einen frisch erzeugten Wiederherstellungscode zum Ausdrucken. Erst nach der
 * Bestätigung gilt er als gesichert; bis dahin erinnert das Hauptfenster daran.
 */
export function CodeAnzeige({ code, fertig }: { code: string; fertig: () => void }) {
  const [bestaetigt, setBestaetigt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function weiter() {
    try {
      await einstellungSchreiben(CODE_BESTAETIGT, new Date().toISOString().slice(0, 10));
      fertig();
    } catch (e) {
      setFehler(fehlertext(e));
    }
  }

  return (
    <Stack>
      <Title order={2}>Wiederherstellungscode</Title>
      <Text>
        Mit diesem Code kommst du an deine Daten, falls du das Passwort vergisst. Bitte ausdrucken und an einem
        sicheren Ort aufbewahren. Ein älterer Code gilt ab jetzt nicht mehr.
      </Text>
      <div className="nur-drucken">
        <Title order={3} mb="sm">Vermögensblick: Wiederherstellungscode</Title>
        <Code block fz="xl" ta="center" p="lg">{code}</Code>
        <Text size="sm" mt="sm">Erstellt am {new Date().toLocaleDateString("de-DE")}</Text>
      </div>
      <Button size="lg" variant="light" onClick={() => window.print()}>
        Code ausdrucken
      </Button>
      <Checkbox
        size="md"
        label="Ich habe den Code ausgedruckt oder aufgeschrieben."
        checked={bestaetigt}
        onChange={(e) => setBestaetigt(e.currentTarget.checked)}
      />
      {fehler && <Fehlermeldung>{fehler}</Fehlermeldung>}
      <Button size="lg" disabled={!bestaetigt} onClick={weiter}>
        Weiter
      </Button>
    </Stack>
  );
}

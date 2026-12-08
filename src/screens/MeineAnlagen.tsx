// Reiter „Meine Anlagen“. Die Liste kommt mit Phase 3; bis dahin der Einstieg „Neue Anlage anlegen“ (KAN-27).
import { useEffect, useState } from "react";
import { Button, Group, Stack, Text, Title } from "@mantine/core";
import { db } from "../lib/db";
import { useVerlauf } from "../lib/daten/aenderungen";
import { NeueAnlage } from "./NeueAnlage";

export function MeineAnlagen() {
  const { stand } = useVerlauf();
  const [neu, setNeu] = useState(false);
  const [anzahl, setAnzahl] = useState<number | null>(null);

  useEffect(() => {
    db.abfrage<{ n: number }>("SELECT COUNT(*) AS n FROM position WHERE im_papierkorb = 0")
      .then(([z]) => setAnzahl(z.n))
      .catch(() => setAnzahl(null));
  }, [stand]);

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{neu ? "Neue Anlage anlegen" : "Meine Anlagen"}</Title>
        {!neu && (
          <Button size="md" onClick={() => setNeu(true)}>
            Neue Anlage anlegen
          </Button>
        )}
      </Group>
      {neu ? (
        <NeueAnlage fertig={() => setNeu(false)} />
      ) : (
        <Text c="dimmed">
          {anzahl !== null && `Du hast ${anzahl === 1 ? "1 Anlage" : `${anzahl} Anlagen`} angelegt. `}
          Die Liste deiner Anlagen kommt mit einer der nächsten Versionen.
        </Text>
      )}
    </Stack>
  );
}

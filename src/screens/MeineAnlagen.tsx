// Reiter „Meine Anlagen“. Die Liste kommt mit Phase 3; bis dahin der Einstieg „Neue Anlage anlegen“ (KAN-27)
// und die Käufe und Verkäufe der Anlagen im genauen Weg (KAN-30).
import { useEffect, useState } from "react";
import { Button, Group, Paper, Stack, Table, Text, Title } from "@mantine/core";
import { db } from "../lib/db";
import { useVerlauf } from "../lib/daten/aenderungen";
import { kontoName } from "../lib/daten/konten";
import { type Konto, konten, type Position, positionen } from "../lib/daten/tabellen";
import { Buchungen } from "./Buchungen";
import { NeueAnlage } from "./NeueAnlage";

type Ansicht = { art: "liste" } | { art: "neu" } | { art: "buchungen"; positionId: number };

export function MeineAnlagen() {
  const { stand } = useVerlauf();
  const [ansicht, setAnsicht] = useState<Ansicht>({ art: "liste" });
  const [anzahl, setAnzahl] = useState<number | null>(null);
  const [genau, setGenau] = useState<{ anlagen: Position[]; konten: Konto[] }>({ anlagen: [], konten: [] });

  useEffect(() => {
    db.abfrage<{ n: number }>("SELECT COUNT(*) AS n FROM position WHERE im_papierkorb = 0")
      .then(([z]) => setAnzahl(z.n))
      .catch(() => setAnzahl(null));
    Promise.all([positionen.alle({ wo: { erfassung: "genau" } }), konten.alle()])
      .then(([anlagen, k]) => setGenau({ anlagen, konten: k }))
      .catch(() => setGenau({ anlagen: [], konten: [] }));
  }, [stand]);

  if (ansicht.art === "buchungen") return <Buchungen positionId={ansicht.positionId} zurueck={() => setAnsicht({ art: "liste" })} />;

  const neu = ansicht.art === "neu";
  // Nur Anlagen, deren Konto zu sehen ist; ungenutzte Funktionen bleiben unsichtbar
  const mitBuchungen = genau.anlagen.filter((p) => genau.konten.some((k) => k.id === p.konto_id));
  const konto = (id: number) => genau.konten.find((k) => k.id === id);

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{neu ? "Neue Anlage anlegen" : "Meine Anlagen"}</Title>
        {!neu && (
          <Button size="md" onClick={() => setAnsicht({ art: "neu" })}>
            Neue Anlage anlegen
          </Button>
        )}
      </Group>
      {neu ? (
        <NeueAnlage fertig={() => setAnsicht({ art: "liste" })} />
      ) : (
        <>
          <Text c="dimmed">
            {anzahl !== null && `Du hast ${anzahl === 1 ? "1 Anlage" : `${anzahl} Anlagen`} angelegt. `}
            Die Liste deiner Anlagen kommt mit einer der nächsten Versionen.
          </Text>
          {mitBuchungen.length > 0 && (
            <Paper withBorder p="lg">
              <Title order={3} mb="xs">
                Käufe und Verkäufe
              </Title>
              <Text c="dimmed" mb="md">
                Bei diesen Anlagen trägst du jeden Kauf und Verkauf einzeln ein.
              </Text>
              <Table fz="md">
                <Table.Tbody>
                  {mitBuchungen.map((p) => (
                    <Table.Tr key={p.id}>
                      <Table.Td>{p.name}</Table.Td>
                      <Table.Td>{konto(p.konto_id) ? kontoName(konto(p.konto_id)!) : ""}</Table.Td>
                      <Table.Td ta="right">
                        <Button variant="light" onClick={() => setAnsicht({ art: "buchungen", positionId: p.id })}>
                          Käufe und Verkäufe ansehen
                        </Button>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Paper>
          )}
        </>
      )}
    </Stack>
  );
}

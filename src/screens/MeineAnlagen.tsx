// Reiter „Meine Anlagen“. Das ganze Blatt wie auf der Skizze kommt mit Phase 3 (KAN-55); bis dahin
// „Neue Anlage anlegen“ (KAN-27) und eine schlichte Liste je Konto mit „Bearbeiten“ (KAN-28) und, im
// genauen Weg, „Käufe und Verkäufe“ (KAN-30).
import { useEffect, useState } from "react";
import { Button, Group, Paper, Stack, Table, Text, Title } from "@mantine/core";
import { useVerlauf } from "../lib/daten/aenderungen";
import { kontoName } from "../lib/daten/konten";
import { type Klasse, klassen, type Konto, konten, type Position, positionen, type Typ, typen } from "../lib/daten/tabellen";
import { AnlageBearbeiten } from "./AnlageBearbeiten";
import { Buchungen } from "./Buchungen";
import { NeueAnlage } from "./NeueAnlage";

type Ansicht = { art: "liste" } | { art: "neu" } | { art: "buchungen"; positionId: number } | { art: "bearbeiten"; positionId: number };

interface Daten {
  anlagen: Position[];
  konten: Konto[];
  typen: Typ[];
  klassen: Klasse[];
}

/** `startNeu`: gleich mit „Neue Anlage anlegen“ beginnen (aus der leeren Übersicht, KAN-173). */
export function MeineAnlagen({ startNeu = false }: { startNeu?: boolean }) {
  const { stand } = useVerlauf();
  const [ansicht, setAnsicht] = useState<Ansicht>({ art: startNeu ? "neu" : "liste" });
  const [daten, setDaten] = useState<Daten | null>(null);

  useEffect(() => {
    Promise.all([positionen.alle(), konten.alle(), typen.alle(), klassen.alle()])
      .then(([anlagen, k, t, kl]) => setDaten({ anlagen, konten: k, typen: t, klassen: kl }))
      .catch(() => setDaten(null));
  }, [stand]);

  const zurListe = () => setAnsicht({ art: "liste" });
  if (ansicht.art === "buchungen") return <Buchungen positionId={ansicht.positionId} zurueck={zurListe} />;
  if (ansicht.art === "bearbeiten") return <AnlageBearbeiten positionId={ansicht.positionId} zurueck={zurListe} />;

  const neu = ansicht.art === "neu";
  // Nur Anlagen, die zu sehen sind: Konto, Typ und Klasse nicht im Papierkorb (KAN-298)
  const typ = (p: Position) => daten?.typen.find((t) => t.id === p.typ_id);
  const sichtbar = (daten?.anlagen ?? []).filter((p) => {
    const t = typ(p);
    return t !== undefined && daten!.klassen.some((k) => k.id === t.klasse_id) && daten!.konten.some((k) => k.id === p.konto_id);
  });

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
        <NeueAnlage fertig={zurListe} />
      ) : (
        <>
          {daten && sichtbar.length === 0 && <Text>Du hast noch keine Anlagen angelegt.</Text>}
          {daten?.konten.map((k) => {
            const liste = sichtbar.filter((p) => p.konto_id === k.id);
            if (!liste.length) return null;
            return (
              <Paper withBorder p="lg" key={k.id}>
                <Title order={3} mb="sm">
                  {kontoName(k)}
                </Title>
                <Table fz="md">
                  <Table.Tbody>
                    {liste.map((p) => (
                      <Table.Tr key={p.id}>
                        <Table.Td>
                          {p.name}
                          {p.beendet_am && (
                            <Text size="sm" c="dimmed">
                              beendet
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>{typ(p)?.name}</Table.Td>
                        <Table.Td>
                          <Group gap="xs" justify="flex-end" wrap="nowrap">
                            {p.erfassung === "genau" && (
                              <Button variant="light" onClick={() => setAnsicht({ art: "buchungen", positionId: p.id })}>
                                Käufe und Verkäufe
                              </Button>
                            )}
                            <Button variant="default" onClick={() => setAnsicht({ art: "bearbeiten", positionId: p.id })}>
                              Bearbeiten
                            </Button>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Paper>
            );
          })}
          <Text c="dimmed">Die ausführliche Übersicht mit Werten und Gewinnen kommt mit einer der nächsten Versionen.</Text>
        </>
      )}
    </Stack>
  );
}

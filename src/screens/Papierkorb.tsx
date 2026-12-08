import { useEffect, useState } from "react";
import { Alert, Button, Paper, Table, Text, Title } from "@mantine/core";
import { fehlertext } from "../lib/db";
import { aendern, papierkorb, useVerlauf } from "../lib/daten/aenderungen";
import { feldDefinitionen, klassen, konten, positionen, typen } from "../lib/daten/tabellen";
import { Erklaerung } from "../komponenten/Erklaerung";

type Tab = typeof konten | typeof klassen | typeof typen | typeof feldDefinitionen | typeof positionen;

interface Eintrag {
  tab: Tab;
  id: number;
  art: string;
  name: string;
}

const NUR_PAPIERKORB = { wo: { im_papierkorb: true }, mitPapierkorb: true } as const;

/** Alles, was entfernt wurde, mit „Zurückholen“ (KAN-50). Gelöscht wird nie etwas. */
export function Papierkorb() {
  const { stand } = useVerlauf();
  const [eintraege, setEintraege] = useState<Eintrag[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let aktiv = true;
    Promise.all([
      positionen.alle(NUR_PAPIERKORB).then((l) => l.map((p) => ({ tab: positionen, id: p.id, art: "Anlage", name: p.name }))),
      konten.alle(NUR_PAPIERKORB).then((l) => l.map((k) => ({ tab: konten, id: k.id, art: "Konto", name: `${k.bank} – ${k.name}` }))),
      klassen.alle(NUR_PAPIERKORB).then((l) => l.map((k) => ({ tab: klassen, id: k.id, art: "Klasse", name: k.name }))),
      typen.alle(NUR_PAPIERKORB).then((l) => l.map((t) => ({ tab: typen, id: t.id, art: "Typ", name: t.name }))),
      feldDefinitionen
        .alle(NUR_PAPIERKORB)
        .then((l) => l.map((f) => ({ tab: feldDefinitionen, id: f.id, art: "Feld", name: f.name }))),
    ])
      .then((teile) => aktiv && setEintraege(teile.flat() as Eintrag[]))
      .catch((e) => aktiv && setFehler(fehlertext(e)));
    return () => {
      aktiv = false;
    };
  }, [stand]);

  async function zurueckholen(e: Eintrag) {
    setFehler(null);
    try {
      await aendern(papierkorb(e.tab, e.id, false, `${e.art} „${e.name}“ zurückgeholt`));
    } catch (err) {
      setFehler(fehlertext(err));
    }
  }

  return (
    <Paper withBorder p="lg">
      <Title order={3} mb="xs">
        Papierkorb <Erklaerung wort="papierkorb" />
      </Title>
      <Text c="dimmed" mb="md">
        Hier liegt alles, was du entfernt hast. Die Werte und der Verlauf bleiben erhalten.
      </Text>
      {fehler && <Alert color="red" mb="md">{fehler}</Alert>}
      {eintraege && eintraege.length === 0 && <Text>Der Papierkorb ist leer.</Text>}
      {eintraege && eintraege.length > 0 && (
        <Table fz="md">
          <Table.Tbody>
            {eintraege.map((e) => (
              <Table.Tr key={`${e.art}-${e.id}`}>
                <Table.Td>{e.art}</Table.Td>
                <Table.Td>{e.name}</Table.Td>
                <Table.Td ta="right">
                  <Button variant="light" onClick={() => zurueckholen(e)}>Zurückholen</Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Paper>
  );
}

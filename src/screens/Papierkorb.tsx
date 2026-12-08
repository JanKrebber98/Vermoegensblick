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
  /** Hinweis, wenn der Eintrag nach dem Zurückholen noch nicht zu sehen ist */
  hinweis?: string;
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
      // Eine Anlage ist erst wieder zu sehen, wenn auch ihr Konto und ihr Typ zurückgeholt sind (KAN-292).
      Promise.all([
        positionen.alle(NUR_PAPIERKORB),
        konten.alle(NUR_PAPIERKORB),
        typen.alle(NUR_PAPIERKORB),
      ]).then(([l, k, t]) =>
        l.map((p) => {
          const kontoWeg = k.find((x) => x.id === p.konto_id);
          const typWeg = t.find((x) => x.id === p.typ_id);
          const fehlt = [kontoWeg && `das Konto „${kontoWeg.bank} – ${kontoWeg.name}“`, typWeg && `den Typ „${typWeg.name}“`].filter(Boolean);
          return {
            tab: positionen,
            id: p.id,
            art: "Anlage",
            name: p.name,
            hinweis: fehlt.length ? `Hol auch ${fehlt.join(" und ")} zurück, sonst bleibt die Anlage unsichtbar.` : undefined,
          };
        }),
      ),
      konten.alle(NUR_PAPIERKORB).then((l) => l.map((k) => ({ tab: konten, id: k.id, art: "Konto", name: `${k.bank} – ${k.name}` }))),
      klassen.alle(NUR_PAPIERKORB).then((l) => l.map((k) => ({ tab: klassen, id: k.id, art: "Klasse", name: k.name }))),
      typen.alle(NUR_PAPIERKORB).then((l) => l.map((t) => ({ tab: typen, id: t.id, art: "Typ", name: t.name }))),
      feldDefinitionen
        .alle(NUR_PAPIERKORB)
        .then((l) => l.map((f) => ({ tab: feldDefinitionen, id: f.id, art: "Feld", name: f.name }))),
    ])
      .then((teile) => {
        if (!aktiv) return;
        const liste = teile.flat() as Eintrag[];
        setEintraege(liste);
      })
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
                <Table.Td>
                  {e.name}
                  {e.hinweis && (
                    <Text size="sm" c="orange.8">
                      {e.hinweis}
                    </Text>
                  )}
                </Table.Td>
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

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
      positionen.alle(NUR_PAPIERKORB),
      konten.alle(NUR_PAPIERKORB),
      klassen.alle(NUR_PAPIERKORB),
      // Alle Typen (auch sichtbare): eine sichtbare Anlage ist unsichtbar, wenn die Klasse ihres Typs fehlt.
      typen.alle({ mitPapierkorb: true }),
      feldDefinitionen.alle(NUR_PAPIERKORB),
    ]).then(([anlagen, k, kl, alleTypen, felder]) => {
      // Ein Eintrag ist erst wieder zu sehen, wenn auch alles darüber zurückgeholt ist (KAN-292, KAN-25).
      const typWeg = (id: number) => alleTypen.find((t) => t.id === id && t.im_papierkorb);
      const klasseZuTyp = (id: number) => kl.find((x) => x.id === alleTypen.find((t) => t.id === id)?.klasse_id);
      const hinweis = (fehlt: (string | false | undefined)[], was: string) => {
        const liste = fehlt.filter(Boolean);
        return liste.length ? `Hol auch ${liste.join(" und ")} zurück, sonst bleibt ${was} unsichtbar.` : undefined;
      };
      return [
        ...anlagen.map((p) => {
          const kontoWeg = k.find((x) => x.id === p.konto_id);
          const t = typWeg(p.typ_id);
          const klasseWeg = klasseZuTyp(p.typ_id);
          return {
            tab: positionen,
            id: p.id,
            art: "Anlage",
            name: p.name,
            hinweis: hinweis(
              [kontoWeg && `das Konto „${kontoWeg.bank} – ${kontoWeg.name}“`, t && `den Typ „${t.name}“`, klasseWeg && `die Klasse „${klasseWeg.name}“`],
              "die Anlage",
            ),
          };
        }),
        ...k.map((x) => ({ tab: konten, id: x.id, art: "Konto", name: `${x.bank} – ${x.name}` })),
        ...kl.map((x) => ({ tab: klassen, id: x.id, art: "Klasse", name: x.name })),
        ...alleTypen
          .filter((t) => t.im_papierkorb)
          .map((t) => {
            const klasseWeg = klasseZuTyp(t.id);
            return { tab: typen, id: t.id, art: "Typ", name: t.name, hinweis: hinweis([klasseWeg && `die Klasse „${klasseWeg.name}“`], "der Typ") };
          }),
        ...felder.map((f) => {
          const t = typWeg(f.typ_id);
          const klasseWeg = klasseZuTyp(f.typ_id);
          return {
            tab: feldDefinitionen,
            id: f.id,
            art: "Feld",
            name: f.name,
            hinweis: hinweis([t && `den Typ „${t.name}“`, klasseWeg && `die Klasse „${klasseWeg.name}“`], "das Feld"),
          };
        }),
      ];
    })
      .then((teile) => {
        if (!aktiv) return;
        setEintraege(teile as Eintrag[]);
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
                    <Text size="sm" fw={600}>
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

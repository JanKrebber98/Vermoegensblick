import { useEffect, useState } from "react";
import { Button, Paper, Table, Text, Title } from "@mantine/core";
import { fehlertext } from "../lib/db";
import { buchungText } from "../lib/buchungen";
import { type Aenderung, aendern, papierkorb, useVerlauf } from "../lib/daten/aenderungen";
import { buchungZurueckholen } from "../lib/daten/buchungen";
import { buchungen, feldDefinitionen, klassen, konten, positionen, typen } from "../lib/daten/tabellen";
import { Erklaerung } from "../komponenten/Erklaerung";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

interface Eintrag {
  /** Zurückholen; eine Buchung prüft dabei, ob danach noch alle Verkäufe gedeckt sind (KAN-30) */
  zurueck: Aenderung | (() => Promise<Aenderung>);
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
      buchungen.alle(NUR_PAPIERKORB),
      // Alle Anlagen (auch sichtbare): eine Buchung nennt ihre Anlage
      positionen.alle({ mitPapierkorb: true }),
    ]).then(([anlagen, k, kl, alleTypen, felder, b, allePositionen]) => {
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
            zurueck: papierkorb(positionen, p.id, false, `Anlage „${p.name}“ zurückgeholt`),
            id: p.id,
            art: "Anlage",
            name: p.name,
            hinweis: hinweis(
              [kontoWeg && `das Konto „${kontoWeg.bank} – ${kontoWeg.name}“`, t && `den Typ „${t.name}“`, klasseWeg && `die Klasse „${klasseWeg.name}“`],
              "die Anlage",
            ),
          };
        }),
        ...k.map((x) => ({ zurueck: papierkorb(konten, x.id, false, `Konto „${x.bank} – ${x.name}“ zurückgeholt`), id: x.id, art: "Konto", name: `${x.bank} – ${x.name}` })),
        ...kl.map((x) => ({ zurueck: papierkorb(klassen, x.id, false, `Klasse „${x.name}“ zurückgeholt`), id: x.id, art: "Klasse", name: x.name })),
        ...alleTypen
          .filter((t) => t.im_papierkorb)
          .map((t) => {
            const klasseWeg = klasseZuTyp(t.id);
            return { zurueck: papierkorb(typen, t.id, false, `Typ „${t.name}“ zurückgeholt`), id: t.id, art: "Typ", name: t.name, hinweis: hinweis([klasseWeg && `die Klasse „${klasseWeg.name}“`], "der Typ") };
          }),
        ...felder.map((f) => {
          const t = typWeg(f.typ_id);
          const klasseWeg = klasseZuTyp(f.typ_id);
          return {
            zurueck: papierkorb(feldDefinitionen, f.id, false, `Feld „${f.name}“ zurückgeholt`),
            id: f.id,
            art: "Feld",
            name: f.name,
            hinweis: hinweis([t && `den Typ „${t.name}“`, klasseWeg && `die Klasse „${klasseWeg.name}“`], "das Feld"),
          };
        }),
        ...b.map((x) => {
          const p = allePositionen.find((y) => y.id === x.position_id);
          const typ = alleTypen.find((y) => y.id === p?.typ_id);
          return {
            zurueck: buchungZurueckholen(x.id),
            id: x.id,
            art: "Kauf/Verkauf",
            name: `${typ ? buchungText(typ.eingabeart, x) : x.datum} bei „${p?.name ?? "?"}“`,
            hinweis: hinweis([p?.im_papierkorb && `die Anlage „${p.name}“`], "der Eintrag"),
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
      await aendern(e.zurueck);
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
      {fehler && <Fehlermeldung mb="md">{fehler}</Fehlermeldung>}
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

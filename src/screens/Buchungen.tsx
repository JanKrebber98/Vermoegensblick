// Käufe und Verkäufe einer Anlage im genauen Weg (KAN-30): Liste, eintragen, ändern, in den Papierkorb.
// Stückzahl, Einstand, Kaufkurs und realisierter Gewinn kommen immer aus den Buchungen.
import { useEffect, useState } from "react";
import { Alert, Button, Group, Modal, Paper, SegmentedControl, SimpleGrid, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { fehlertext } from "../lib/db";
import {
  type BuchungEingabe,
  type BuchungFehler,
  buchungPruefen,
  eingabeAus,
  type Handelsart,
  preisJeStueck,
  weichtAb,
  zeigeMenge,
  zeigeStueck,
  zusammenfassen,
} from "../lib/buchungen";
import { useVerlauf } from "../lib/daten/aenderungen";
import { vomAssistenten } from "../lib/daten/aktualisieren";
import { buchungAendern, buchungAnlegen, buchungEntfernen, buchungenDerAnlage, VOM_ASSISTENTEN } from "../lib/daten/buchungen";
import { type BuchungZeile, type Position, positionen, typen, wertstaende } from "../lib/daten/tabellen";
import { zeigeBetrag, zeigeDatum, zeigeZahl } from "../lib/rechnen/anzeige";
import { type Dezimal, euroZuCent } from "../lib/rechnen/dezimal";
import { heuteIso } from "../lib/rechnen/eingabe";
import { type Eingabeart, massgeblicherStand, type Wertstand } from "../lib/rechnen/wert";
import { ausfuehren, type Erzeugen, Fuss, useAbschicken } from "../komponenten/Bedienung";
import { Erklaerung } from "../komponenten/Erklaerung";

interface Daten {
  position: Position;
  eingabeart: Eingabeart;
  buchungen: BuchungZeile[];
  letzterStand: Wertstand | null;
}

type Dialog = { buchung: BuchungZeile | null; art: Handelsart };

const euro = (d: Dezimal) => zeigeBetrag(euroZuCent(d) ?? 0);
const istHandel = (b: BuchungZeile): b is BuchungZeile & { art: Handelsart } => b.art === "kauf" || b.art === "verkauf";
const ART_TEXT: Record<BuchungZeile["art"], string> = { kauf: "Kauf", verkauf: "Verkauf", einzahlung: "Einzahlung", auszahlung: "Auszahlung" };

export function Buchungen({ positionId, zurueck }: { positionId: number; zurueck: () => void }) {
  const { stand } = useVerlauf();
  const [daten, setDaten] = useState<Daten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  useEffect(() => {
    let aktiv = true;
    (async () => {
      const position = await positionen.nachId(positionId);
      const typ = position && (await typen.nachId(position.typ_id));
      if (!position || !typ) throw new Error("Diese Anlage gibt es nicht mehr.");
      const [buchungen, staende] = await Promise.all([buchungenDerAnlage(positionId), wertstaende.alle({ wo: { position_id: positionId } })]);
      return { position, eingabeart: typ.eingabeart, buchungen, letzterStand: massgeblicherStand(staende, heuteIso()) };
    })()
      .then((d) => aktiv && setDaten(d))
      .catch((e) => aktiv && setFehler(fehlertext(e)));
    return () => {
      aktiv = false;
    };
  }, [positionId, stand]);

  async function los(erzeugen: Erzeugen) {
    setFehler(null);
    try {
      await ausfuehren(erzeugen);
    } catch (e) {
      setFehler(fehlertext(e));
    }
  }

  const kopf = (
    <Group justify="space-between">
      <Title order={2}>{daten ? `Käufe und Verkäufe: ${daten.position.name}` : "Käufe und Verkäufe"}</Title>
      <Button variant="default" size="md" onClick={zurueck}>
        Zurück zu Meine Anlagen
      </Button>
    </Group>
  );
  if (!daten) return <Stack>{kopf}{fehler && <Alert color="red">{fehler}</Alert>}</Stack>;

  const heute = heuteIso();
  const art = daten.eingabeart;
  const anleihe = art === "nennwert_kurs_prozent";
  const anlage = { id: daten.position.id, name: daten.position.name, eingabeart: art };
  const zusammen = zusammenfassen(daten.buchungen, heute);
  // Eine Anlage im Papierkorb lässt sich ansehen, aber nicht bebuchen (KAN-298)
  const bebuchbar = !daten.position.im_papierkorb;
  // Neueste oben, wie auf dem Kontoauszug; am selben Tag die zuletzt eingetragene oben
  const liste = [...daten.buchungen].reverse();

  return (
    <Stack>
      {kopf}
      {fehler && (
        <Alert color="red" withCloseButton onClose={() => setFehler(null)}>
          {fehler}
        </Alert>
      )}

      {!bebuchbar && <Alert color="yellow">Diese Anlage liegt im Papierkorb. Hol sie zuerst zurück, dann kannst du hier wieder etwas eintragen.</Alert>}
      {!zusammen && (
        <Alert color="red">
          Die Käufe und Verkäufe gehen nicht auf: Irgendwann ist mehr verkauft, als vorhanden war. Prüf bitte Datum und Menge der Einträge unten.
        </Alert>
      )}
      {zusammen && (
        <Paper withBorder p="lg">
          <SimpleGrid cols={{ base: 2, md: zusammen.mitVerkauf ? 4 : 3 }}>
            <Kennzahl titel={anleihe ? "Nennwert" : "Stückzahl"} wort={anleihe ? "nennwert" : "stueckzahl"} wert={zeigeStueck(art, zusammen.stueck)} />
            <Kennzahl titel="Einstand" wort="einstand" wert={euro(zusammen.einstand)} />
            <Kennzahl
              titel="Kaufkurs"
              wort="kaufkurs"
              wert={zusammen.kaufkurs === null ? "–" : anleihe ? `${zeigeZahl(zusammen.kaufkurs.times(100), { min: 2, max: 4 })} %` : euro(zusammen.kaufkurs)}
            />
            {zusammen.mitVerkauf && <Kennzahl titel="Realisierter Gewinn" wort="realisiert" wert={zeigeBetrag(euroZuCent(zusammen.realisiert) ?? 0, { vorzeichen: true })} />}
          </SimpleGrid>
        </Paper>
      )}

      {weichtAb(zusammen, daten.letzterStand?.stueckzahl ?? null) && daten.letzterStand && zusammen && (
        <Alert color="yellow">
          Laut deinen Käufen und Verkäufen hast du {zeigeMenge(art, zusammen.stueck)}. Beim letzten Aktualisieren am {zeigeDatum(daten.letzterStand.datum)} waren
          es {zeigeMenge(art, daten.letzterStand.stueckzahl!)}. Der Wert der Anlage richtet sich bis zum nächsten „Werte aktualisieren“ nach dem letzten Stand;
          dort ist dann {zeigeMenge(art, zusammen.stueck)} vorgeschlagen.
        </Alert>
      )}

      <Paper withBorder p="lg">
        <Group mb="md" display={bebuchbar ? undefined : "none"}>
          <Button size="md" onClick={() => setDialog({ buchung: null, art: "kauf" })}>
            Kauf eintragen
          </Button>
          <Button size="md" variant="light" onClick={() => setDialog({ buchung: null, art: "verkauf" })}>
            Verkauf eintragen
          </Button>
        </Group>
        {liste.length === 0 ? (
          <Text>Für diese Anlage sind noch keine Käufe eingetragen.</Text>
        ) : (
          <Table fz="md">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Datum</Table.Th>
                <Table.Th>Art</Table.Th>
                <Table.Th ta="right">{anleihe ? "Nennwert" : "Stück"}</Table.Th>
                <Table.Th ta="right">Betrag laut Abrechnung</Table.Th>
                <Table.Th ta="right">{anleihe ? "Kurs" : "Preis je Stück"}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {liste.map((b) => {
                const preis = preisJeStueck(art, b);
                return (
                  <Table.Tr key={b.id}>
                    <Table.Td>{zeigeDatum(b.datum)}</Table.Td>
                    <Table.Td>{ART_TEXT[b.art]}</Table.Td>
                    <Table.Td ta="right">{b.stueckzahl === null ? "" : zeigeStueck(art, b.stueckzahl)}</Table.Td>
                    <Table.Td ta="right">{zeigeBetrag(b.betrag)}</Table.Td>
                    <Table.Td ta="right">{preis === null ? "" : anleihe ? `${zeigeZahl(preis, { min: 2, max: 4 })} %` : euro(preis)}</Table.Td>
                    <Table.Td>
                      {istHandel(b) && bebuchbar && vomAssistenten(b.id) && (
                        <Text size="sm" c="dimmed" maw={320}>
                          {VOM_ASSISTENTEN}
                        </Text>
                      )}
                      {istHandel(b) && bebuchbar && !vomAssistenten(b.id) && (
                        <Group gap="xs" justify="flex-end" wrap="nowrap">
                          <Button variant="default" onClick={() => setDialog({ buchung: b, art: b.art })}>
                            Ändern
                          </Button>
                          <Button variant="subtle" color="red" onClick={() => los(() => buchungEntfernen(anlage, b.id))}>
                            Entfernen
                          </Button>
                        </Group>
                      )}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        )}
        <Text c="dimmed" mt="md">
          Entfernte Käufe und Verkäufe liegen im Papierkorb. Von dort kannst du sie zurückholen.
        </Text>
      </Paper>

      {dialog && <BuchungDialog dialog={dialog} daten={daten} schliessen={() => setDialog(null)} />}
    </Stack>
  );
}

function Kennzahl({ titel, wort, wert }: { titel: string; wort: Parameters<typeof Erklaerung>[0]["wort"]; wert: string }) {
  return (
    <div>
      <Text c="dimmed">
        {titel} <Erklaerung wort={wort} />
      </Text>
      <Text fz="xl" fw={600}>
        {wert}
      </Text>
    </div>
  );
}

function BuchungDialog({ dialog, daten, schliessen }: { dialog: Dialog; daten: Daten; schliessen: () => void }) {
  const { fehler, laeuft, abschicken } = useAbschicken(schliessen);
  const art = daten.eingabeart;
  const anleihe = art === "nennwert_kurs_prozent";
  const alt = dialog.buchung && istHandel(dialog.buchung) ? dialog.buchung : null;
  const [e, setE] = useState<BuchungEingabe>(
    alt ? eingabeAus(alt) : { art: dialog.art, datum: zeigeDatum(heuteIso()), stueck: "", betrag: "" },
  );
  const [feldFehler, setFeldFehler] = useState<BuchungFehler>({});
  const setze = (feld: keyof BuchungEingabe) => (wert: string) => setE((x) => ({ ...x, [feld]: wert }));
  const kauf = e.art === "kauf";

  function ok() {
    const r = buchungPruefen(e, art, daten.buchungen, alt?.id ?? null, heuteIso());
    if (!r.ok) return setFeldFehler(r.fehler);
    setFeldFehler({});
    const anlage = { id: daten.position.id, name: daten.position.name, eingabeart: art };
    abschicken(() => (alt ? buchungAendern(anlage, alt.id, r.buchung) : buchungAnlegen(anlage, r.buchung)));
  }

  return (
    <Modal opened onClose={schliessen} title={alt ? "Kauf oder Verkauf ändern" : kauf ? "Kauf eintragen" : "Verkauf eintragen"} size="lg">
      <Stack>
        <SegmentedControl
          size="md"
          value={e.art}
          onChange={(x) => setze("art")(x)}
          data={[
            { value: "kauf", label: "Kauf" },
            { value: "verkauf", label: "Verkauf" },
          ]}
        />
        <TextInput
          label="Datum laut Abrechnung"
          placeholder="z. B. 15.03.2026"
          value={e.datum}
          onChange={(x) => setze("datum")(x.currentTarget.value)}
          error={feldFehler.datum}
          data-autofocus
        />
        <TextInput
          label={anleihe ? "Nennwert in Euro" : "Stückzahl"}
          description={kauf ? (anleihe ? "Wie viel Nennwert du gekauft hast." : "Wie viele Anteile du gekauft hast.") : anleihe ? "Wie viel Nennwert du verkauft hast." : "Wie viele Anteile du verkauft hast."}
          value={e.stueck}
          onChange={(x) => setze("stueck")(x.currentTarget.value)}
          error={feldFehler.stueck}
        />
        <TextInput
          label="Betrag in Euro laut Abrechnung"
          description={kauf ? "Was du insgesamt bezahlt hast, mit Gebühren." : "Was dir gutgeschrieben wurde, nach Abzug der Gebühren."}
          value={e.betrag}
          onChange={(x) => setze("betrag")(x.currentTarget.value)}
          error={feldFehler.betrag}
        />
        <Fuss fehler={fehler} laeuft={laeuft} ok={ok} okText={alt ? "Speichern" : "Eintragen"} schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

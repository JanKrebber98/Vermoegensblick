// Reiter „Übersicht“ (KAN-54): Gesamtvermögen, Veränderung, Kacheln je Klasse, Ringdiagramm, Hinweise.
import { useEffect, useState } from "react";
import { DonutChart } from "@mantine/charts";
import { Alert, Box, Button, Group, Paper, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { useVerlauf } from "../lib/daten/aenderungen";
import { uebersichtLaden } from "../lib/daten/uebersicht";
import { fehlertext } from "../lib/db";
import { zeigeBetrag, zeigeDatum, zeigeProzent } from "../lib/rechnen/anzeige";
import { heuteIso } from "../lib/rechnen/eingabe";
import { type FestgeldHinweis, type Hinweis, type Uebersicht as Daten, uebersichtBerechnen, type Veraenderung } from "../lib/uebersicht";
import { Erklaerung } from "../komponenten/Erklaerung";

interface Props {
  /** Zu „Meine Anlagen“ › „Neue Anlage anlegen“ */
  neueAnlage: () => void;
  /** Werte-Assistent öffnen */
  aktualisieren: () => void;
}

export function Uebersicht({ neueAnlage, aktualisieren }: Props) {
  const { stand } = useVerlauf();
  const [daten, setDaten] = useState<Daten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    uebersichtLaden()
      .then(({ anlagen, letzteAktualisierung }) => {
        setDaten(uebersichtBerechnen(anlagen, heuteIso(), letzteAktualisierung));
        setFehler(null);
      })
      .catch((e) => setFehler(fehlertext(e)));
  }, [stand]);

  if (fehler) return <Alert color="red">Die Übersicht ließ sich nicht laden: {fehler}</Alert>;
  if (!daten) return null;

  if (daten.leer) {
    return (
      <Stack>
        <Title order={2}>Übersicht</Title>
        <Paper withBorder p="xl">
          <Stack align="flex-start">
            <Text size="lg">Hier siehst du bald dein ganzes Vermögen auf einen Blick. Leg dazu deine erste Anlage an.</Text>
            <Button size="lg" onClick={neueAnlage}>
              Erste Anlage anlegen
            </Button>
          </Stack>
        </Paper>
      </Stack>
    );
  }

  const ring = daten.kacheln
    .filter((k) => k.anteil !== null && k.cent > 0)
    .map((k) => ({ name: k.klasse.name, value: k.cent / 100, color: k.klasse.farbe }));

  return (
    <Stack gap="lg">
      <Title order={2}>Übersicht</Title>

      {daten.hinweise.map((h) => (
        <HinweisAnzeige key={hinweisSchluessel(h)} h={h} aktualisieren={aktualisieren} />
      ))}

      <Paper withBorder p="lg">
        <Text c="dimmed">Gesamtvermögen</Text>
        <Text fz="2.5rem" fw={700} lh={1.2}>
          {zeigeBetrag(daten.gesamtCent)}
        </Text>
        <Stack gap={4} mt="sm">
          <VeraenderungZeile titel="Seit der letzten Aktualisierung" v={daten.seitPflege} />
          <VeraenderungZeile titel="Seit Jahresbeginn" v={daten.seitJahresbeginn} />
        </Stack>
        {daten.ohneWert > 0 && (
          <Text c="dimmed" mt="sm">
            {daten.ohneWert === 1 ? "Eine Anlage fehlt" : `${daten.ohneWert} Anlagen fehlen`} in der Summe, weil eine Angabe fehlt.
          </Text>
        )}
      </Paper>

      {daten.kacheln.length > 0 && (
        <Group align="flex-start" gap="xl" wrap="wrap">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" style={{ flex: "1 1 24rem" }}>
            {daten.kacheln.map((k) => (
              <Paper key={k.klasse.id} withBorder p="md" style={{ borderLeft: `0.5rem solid ${k.klasse.farbe}` }}>
                <Text fw={700} size="lg">
                  {k.klasse.name}
                  {k.klasse.zaehlt_als === "schuld" && (
                    <Text span c="dimmed" fw={400}>
                      {" "}
                      (Schulden)
                    </Text>
                  )}
                </Text>
                <Text fz="1.5rem" fw={600}>
                  {zeigeBetrag(k.cent)}
                </Text>
                {k.anteil !== null && (
                  <Text c="dimmed">
                    {zeigeProzent(k.anteil)} deines Vermögens <Erklaerung wort="anteil" />
                  </Text>
                )}
              </Paper>
            ))}
          </SimpleGrid>
          {ring.length > 0 && (
            <Box>
              <DonutChart
                data={ring}
                size={240}
                thickness={44}
                withTooltip
                tooltipDataSource="segment"
                valueFormatter={(v) => zeigeBetrag(Math.round(v * 100))}
                aria-label="Aufteilung deines Vermögens nach Klasse"
              />
            </Box>
          )}
        </Group>
      )}
    </Stack>
  );
}

function VeraenderungZeile({ titel, v }: { titel: string; v: Veraenderung | null }) {
  if (v === null) return null;
  const farbe = v.cent > 0 ? "teal.9" : v.cent < 0 ? "red.9" : undefined;
  return (
    <Text size="lg">
      {titel}:{" "}
      <Text span fw={700} c={farbe}>
        {zeigeBetrag(v.cent, { vorzeichen: true })}
        {v.prozent !== null && ` (${zeigeProzent(v.prozent, { vorzeichen: true })})`}
      </Text>{" "}
      <Erklaerung wort="veraenderung" />
    </Text>
  );
}

function hinweisSchluessel(h: Hinweis): string {
  return h.art === "festgeld_faellig" || h.art === "festgeld_bald" ? `${h.art}-${h.positionId}` : h.art === "einlagensicherung" ? `${h.art}-${h.bank}` : h.art;
}

/** „Angelegt: 30.000,00 €, mit Zinsen 30.900,00 €.“ (KAN-59) */
function FestgeldBetrag({ h }: { h: FestgeldHinweis }) {
  if (h.betragCent === null) return null;
  return (
    <>
      Angelegt: {zeigeBetrag(h.betragCent)}
      {h.endbetragCent !== null && <>, mit Zinsen {zeigeBetrag(h.endbetragCent)}</>}.
    </>
  );
}

function HinweisAnzeige({ h, aktualisieren }: { h: Hinweis; aktualisieren: () => void }) {
  switch (h.art) {
    case "festgeld_faellig":
      return (
        <Alert color="red" title={`Festgeld „${h.name}“ bei „${h.bank}“ ist fällig`}>
          <Stack gap="sm" align="flex-start">
            <Text>
              Es war am {zeigeDatum(h.faelligAm)} fällig. <FestgeldBetrag h={h} />
            </Text>
            <Text>Trag unter „Werte aktualisieren“ ein, ob es ausgezahlt, umgebucht oder verlängert wurde.</Text>
            <Button onClick={aktualisieren}>Werte aktualisieren</Button>
          </Stack>
        </Alert>
      );
    case "festgeld_bald":
      return (
        <Alert color="yellow" title={`Festgeld „${h.name}“ bei „${h.bank}“ wird bald fällig`}>
          <Text inherit>
            Es wird am {zeigeDatum(h.faelligAm)} fällig, in {h.tage === 1 ? "einem Tag" : `${h.tage} Tagen`}. <FestgeldBetrag h={h} />
          </Text>
          <Text inherit>
            Überleg dir, ob du es verlängern möchtest. <Erklaerung wort="faelligkeit" />
          </Text>
        </Alert>
      );
    case "aktualisierung":
      return (
        <Alert color="blue" title="Zeit für neue Werte">
          <Stack gap="sm" align="flex-start">
            <Text>
              Du hast zuletzt am {zeigeDatum(h.seit)} aktualisiert, vor {h.tage} Tagen. Leg deine neuen Auszüge bereit.
            </Text>
            <Button onClick={aktualisieren}>Werte aktualisieren</Button>
          </Stack>
        </Alert>
      );
    case "einlagensicherung":
      return (
        <Alert color="yellow" title={`Mehr als 100.000 € bei „${h.bank}“`}>
          Dort liegen {zeigeBetrag(h.cent)} als Fest- und Tagesgeld. Die Einlagensicherung schützt nur bis 100.000 € pro Person und Bank.{" "}
          <Erklaerung wort="einlagensicherung" />
        </Alert>
      );
  }
}

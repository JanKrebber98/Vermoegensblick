// Reiter „Rebalancing“ (KAN-65): Ist und Ziel je Topf, Umschichtbetrag in Euro.
// Rechner „Ich lege X € an, wohin?“ (KAN-67).
// Nur Beträge je Topf, keine Kauf- oder Verkaufsempfehlung für einzelne Papiere (Plan).
import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Group, Paper, Stack, Text, TextInput, Title } from "@mantine/core";
import { useVerlauf } from "../lib/daten/aenderungen";
import { rebalancingLaden } from "../lib/daten/rebalancing";
import { fehlertext } from "../lib/db";
import { neuesGeldVerteilen, type Rebalancing as RebalancingDaten, rebalancingBerechnen, type TopfZeile } from "../lib/rebalancing";
import { zeigeBetrag, zeigeProzent, zeigeZahl } from "../lib/rechnen/anzeige";
import { Big } from "../lib/rechnen/dezimal";
import { heuteIso, leseBetragCent } from "../lib/rechnen/eingabe";
import { zeigeQuote } from "../lib/zielquoten";
import { Erklaerung } from "../komponenten/Erklaerung";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

export function Rebalancing({ einstellen }: { einstellen: () => void }) {
  const { stand } = useVerlauf();
  const [geladen, setGeladen] = useState<Awaited<ReturnType<typeof rebalancingLaden>> | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const heute = heuteIso();

  useEffect(() => {
    rebalancingLaden()
      .then((g) => {
        setGeladen(g);
        setFehler(null);
      })
      .catch((e) => setFehler(fehlertext(e)));
  }, [stand]);

  const r = useMemo(() => (geladen ? rebalancingBerechnen(geladen.anlagen, geladen.toepfe, heute) : null), [geladen, heute]);

  const titel = (
    <Title order={2}>
      Rebalancing <Erklaerung wort="rebalancing" />
    </Title>
  );
  if (fehler) return <Fehlermeldung>Das Rebalancing ließ sich nicht laden: {fehler}</Fehlermeldung>;
  if (!r) return null;

  if (r.zeilen.length === 0) {
    return (
      <Stack>
        {titel}
        <Text size="lg">Es gibt noch keinen Topf. Ein Topf fasst Anlagearten zusammen, z. B. alle Wertpapiere.</Text>
        <Group>
          <Button size="md" onClick={einstellen}>
            Zielquoten und Töpfe einstellen
          </Button>
        </Group>
      </Stack>
    );
  }

  const zuWeit = r.zeilen.filter((z) => z.ausserhalb);
  const summe100 = r.zielSumme.eq(100);

  return (
    <Stack gap="lg">
      {titel}
      <Text size="lg">
        Hier siehst du, ob deine Aufteilung noch zu deinem Ziel passt, und wie viel du umschichten müsstest. Gezählt wird der Wert von heute.
      </Text>

      {!summe100 && (
        <Alert color="orange" title="Die Zielquoten ergeben nicht 100 %">
          <Stack gap="sm" align="flex-start">
            <Text inherit>Zusammen sind es {zeigeQuote(r.zielSumme)}. Die Ziele in Euro stimmen deshalb nicht ganz.</Text>
            <Button onClick={einstellen}>Zielquoten einstellen</Button>
          </Stack>
        </Alert>
      )}

      {r.gesamtCent <= 0 ? (
        <Alert color="blue">In den Töpfen liegt noch kein Geld. Sobald du Anlagen mit Werten hast, steht hier die Aufteilung.</Alert>
      ) : zuWeit.length === 0 ? (
        <Alert color="teal" title="Deine Aufteilung passt">
          Alle Töpfe liegen innerhalb ihres Spielraums um das Ziel. Du musst nichts umschichten. <Erklaerung wort="toleranz" />
        </Alert>
      ) : (
        <Alert color="orange" title={zuWeit.length === 1 ? `Der Topf „${zuWeit[0].topf.name}“ weicht vom Ziel ab` : "Die Aufteilung weicht vom Ziel ab"}>
          <Stack gap={4}>
            <Text inherit>Damit die Aufteilung wieder genau stimmt, müsstest du:</Text>
            {r.zeilen
              .filter((z) => z.differenzCent !== 0)
              .map((z) => (
                <Text inherit key={z.topf.id}>
                  • {umschichtText(z)}
                </Text>
              ))}
          </Stack>
        </Alert>
      )}

      {/* Eine Karte je Topf statt einer breiten Tabelle: passt auch bei großer Schrift (KAN-310) */}
      <Group align="stretch" gap="md" wrap="wrap">
        {r.zeilen.map((z) => (
          <TopfKarte key={z.topf.id} z={z} mitGeld={r.gesamtCent > 0} />
        ))}
      </Group>
      <Text size="lg">
        Alle Töpfe zusammen: <b>{zeigeBetrag(r.gesamtCent)}</b>
      </Text>

      <NeuesGeld r={r} />

      <Group>
        <Button variant="default" size="md" onClick={einstellen}>
          Zielquoten und Töpfe ändern
        </Button>
      </Group>

      <Stack gap={4}>
        <Text c="dimmed">Das Programm nennt nur Beträge je Topf. Welche Anlage du kaufst oder verkaufst, entscheidest du selbst.</Text>
        <Text c="dimmed">Schulden zählen hier nicht mit.</Text>
        {r.ohneTopfCent !== 0 && (
          <Text c="dimmed">{zeigeBetrag(r.ohneTopfCent)} liegen in Anlagearten ohne Topf und zählen hier nicht mit.</Text>
        )}
        {r.ohneWert > 0 && (
          <Text c="dimmed">
            {r.ohneWert === 1 ? "Eine Anlage fehlt" : `${r.ohneWert} Anlagen fehlen`} in der Rechnung, weil eine Angabe fehlt.
          </Text>
        )}
      </Stack>
    </Stack>
  );
}

function TopfKarte({ z, mitGeld }: { z: TopfZeile; mitGeld: boolean }) {
  return (
    <Paper
      withBorder
      p="lg"
      bg={z.ausserhalb ? "orange.0" : undefined}
      style={{ flex: "1 1 20rem", minWidth: 0 }}
      aria-label={`Topf „${z.topf.name}“`}
    >
      <Stack gap="sm">
        <Group gap="sm" wrap="wrap">
          <Title order={3}>{z.topf.name}</Title>
          {z.ausserhalb && (
            <Badge color="orange" variant="light" size="lg" tt="none">
              {z.differenzCent < 0 ? "zu viel" : "zu wenig"}
            </Badge>
          )}
        </Group>
        <Wert titel="Heute" betrag={zeigeBetrag(z.istCent)} zusatz={z.istProzent === null ? null : zeigeProzent(z.istProzent)} />
        <Wert
          titel={
            <>
              Ziel <Erklaerung wort="zielquote" />
            </>
          }
          betrag={zeigeBetrag(z.zielCent)}
          zusatz={zeigeQuote(z.zielProzent)}
        />
        <Wert
          titel={
            <>
              Umschichten <Erklaerung wort="umschichten" />
            </>
          }
          betrag={z.differenzCent === 0 ? "nichts" : zeigeBetrag(z.differenzCent, { vorzeichen: true })}
          zusatz={z.differenzCent === 0 ? null : z.differenzCent > 0 ? "dazulegen" : "herausnehmen"}
        />
        {mitGeld && (
          <Text c="dimmed">
            {z.ausserhalb ? "Liegt außerhalb" : "Passt, liegt innerhalb"} des Spielraums von ±{zeigeZahl(z.toleranz, { max: 2 })} Prozentpunkten.{" "}
            <Erklaerung wort="toleranz" />
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

/** Beschriftung über dem Betrag; Zusatz (Prozent, „dazulegen“) darf in die nächste Zeile umbrechen. */
function Wert({ titel, betrag, zusatz }: { titel: React.ReactNode; betrag: string; zusatz: string | null }) {
  return (
    <div>
      <Text c="dimmed">{titel}</Text>
      <Text size="xl" fw={700}>
        <span style={{ whiteSpace: "nowrap" }}>{betrag}</span>
        {zusatz && (
          <Text span c="dimmed" fw={400} size="lg">
            {" "}
            ({zusatz})
          </Text>
        )}
      </Text>
    </div>
  );
}

/** Rechner „Ich lege X € an, wohin?“ (KAN-67): verteilt neues Geld, ohne dass etwas verkauft werden muss. */
function NeuesGeld({ r }: { r: RebalancingDaten }) {
  const [eingabe, setEingabe] = useState("");
  const gelesen = eingabe.trim() === "" ? null : leseBetragCent(eingabe);
  const fehler = gelesen && !gelesen.ok ? gelesen.fehler : gelesen?.ok && gelesen.wert <= 0 ? "Bitte gib einen Betrag über 0 € ein." : null;
  const betrag = gelesen?.ok && gelesen.wert > 0 ? gelesen.wert : null;
  const teile = betrag === null ? null : neuesGeldVerteilen(r.zeilen, betrag);
  const nachher = betrag === null ? 0 : r.gesamtCent + betrag;

  return (
    <Paper withBorder p="lg">
      <Stack gap="md">
        <Title order={3}>Ich lege Geld an – wohin?</Title>
        <Text>
          Gib ein, wie viel du neu anlegen möchtest. Das Programm verteilt es so auf die Töpfe, dass deine Aufteilung näher ans Ziel rückt, ohne
          dass du etwas verkaufen musst.
        </Text>
        <TextInput
          size="md"
          maw="20rem"
          label="Neues Geld"
          placeholder="z. B. 5.000"
          inputMode="decimal"
          rightSection="€"
          value={eingabe}
          error={fehler}
          onChange={(e) => setEingabe(e.currentTarget.value)}
        />
        {betrag !== null && teile === null && (
          <Text>Dafür braucht mindestens ein Topf eine Zielquote über 0 %.</Text>
        )}
        {betrag !== null && teile !== null && (
          <Stack gap="xs" aria-live="polite">
            <Text fw={700}>So könntest du {zeigeBetrag(betrag)} verteilen:</Text>
            {r.zeilen.map((z, i) => {
              const danach = nachher > 0 ? Big(z.istCent + teile[i]).div(nachher).times(100) : null;
              return (
                <Text key={z.topf.id} size="lg">
                  • „{z.topf.name}“: <b style={{ whiteSpace: "nowrap" }}>{zeigeBetrag(teile[i])}</b>
                  {danach !== null && (
                    <Text span c="dimmed">
                      {" "}
                      (danach {zeigeProzent(danach)}, Ziel {zeigeQuote(z.zielProzent)})
                    </Text>
                  )}
                </Text>
              );
            })}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}

/** „„Wertpapiere“: 14.000,00 € herausnehmen“ */
function umschichtText(z: TopfZeile): string {
  const betrag = zeigeBetrag(Math.abs(z.differenzCent));
  return z.differenzCent > 0 ? `in „${z.topf.name}“ ${betrag} dazulegen` : `aus „${z.topf.name}“ ${betrag} herausnehmen`;
}

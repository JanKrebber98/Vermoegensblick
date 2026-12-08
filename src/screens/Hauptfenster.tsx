import { useCallback, useEffect, useState } from "react";
import { Alert, AppShell, Button, Group, NavLink, Stack, Text, Title } from "@mantine/core";
import { useIdle } from "@mantine/hooks";
import { EINSTELLUNGS_SEITEN, Einstellungen, type EinstellungsSeite } from "./Einstellungen";
import { CODE_BESTAETIGT, einstellungLesen } from "../lib/einstellungen";

const REITER = [
  { id: "uebersicht", name: "Übersicht" },
  { id: "anlagen", name: "Meine Anlagen" },
  { id: "verlauf", name: "Verlauf" },
  { id: "rebalancing", name: "Rebalancing" },
] as const;
type ReiterId = (typeof REITER)[number]["id"];

/** Was rechts angezeigt wird: einer der vier Reiter oder eine Einstellungs-Unterseite. */
type Ansicht = { reiter: ReiterId } | { einstellung: EinstellungsSeite };

/** Nach so vielen Minuten ohne Maus oder Tastatur sperrt sich das Programm selbst. */
const AUTO_SPERRE_MINUTEN = 15;

/**
 * Ein Fenster (KAN-23): oben immer „Werte aktualisieren“ und „Sperren“, links vier große Reiter,
 * unten links klein die Einstellungen. Keine Rechtsklick-Menüs, nichts Verstecktes.
 */
export function Hauptfenster({ abmelden, warnung }: { abmelden: () => void; warnung: string | null }) {
  const [ansicht, setAnsicht] = useState<Ansicht>({ reiter: "uebersicht" });
  const [codeFehlt, setCodeFehlt] = useState(false);

  // Jede Eingabe wird sofort gespeichert, daher kann jederzeit gesperrt werden.
  const untaetig = useIdle(AUTO_SPERRE_MINUTEN * 60 * 1000, {
    initialState: false,
    events: ["mousemove", "mousedown", "keydown", "wheel", "touchstart"],
  });
  useEffect(() => {
    if (untaetig) abmelden();
  }, [untaetig, abmelden]);

  const codePruefen = useCallback(() => {
    einstellungLesen(CODE_BESTAETIGT).then((w) => setCodeFehlt(!w)).catch(() => setCodeFehlt(true));
  }, []);
  useEffect(codePruefen, [codePruefen]);

  const inEinstellungen = "einstellung" in ansicht;
  const reiter = "reiter" in ansicht ? REITER.find((r) => r.id === ansicht.reiter) : undefined;

  return (
    <AppShell header={{ height: 72 }} navbar={{ width: 260, breakpoint: 0 }} padding="lg">
      <AppShell.Header px="lg">
        <Group h="100%" justify="space-between">
          <Title order={3}>Vermögensblick</Title>
          <Group>
            {/* Der Werte-Assistent folgt in einer eigenen Story; der Knopf bleibt trotzdem immer an seinem Platz. */}
            <Button size="lg" disabled title="Kommt mit einer der nächsten Versionen">
              Werte aktualisieren
            </Button>
            <Button size="lg" variant="default" onClick={abmelden} title={`Sperrt sich auch selbst nach ${AUTO_SPERRE_MINUTEN} Minuten ohne Bedienung`}>
              Sperren
            </Button>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="md">
        <Stack h="100%" justify="space-between">
          <Stack gap="xs">
            {REITER.map((r) => (
              <NavLink
                key={r.id}
                label={r.name}
                active={!inEinstellungen && ansicht.reiter === r.id}
                onClick={() => setAnsicht({ reiter: r.id })}
                py="md"
                styles={{ label: { fontSize: "1.2rem" } }}
              />
            ))}
          </Stack>
          <NavLink
            label="Einstellungen"
            opened={inEinstellungen}
            onClick={() => !inEinstellungen && setAnsicht({ einstellung: EINSTELLUNGS_SEITEN[0].id })}
          >
            {EINSTELLUNGS_SEITEN.map((s) => (
              <NavLink
                key={s.id}
                label={s.name}
                active={inEinstellungen && ansicht.einstellung === s.id}
                onClick={() => setAnsicht({ einstellung: s.id })}
              />
            ))}
          </NavLink>
        </Stack>
      </AppShell.Navbar>

      <AppShell.Main>
        <Stack>
          {warnung && <Alert color="orange" title="Hinweis">{warnung}</Alert>}
          {codeFehlt && (
            <Alert color="yellow" title="Wiederherstellungscode nicht ausgedruckt">
              Ohne ausgedruckten Code sind die Daten verloren, wenn du das Passwort vergisst. Unter Einstellungen ›
              Passwort und Code kannst du einen neuen Code erzeugen und ausdrucken.
            </Alert>
          )}
          {inEinstellungen ? (
            <Einstellungen seite={ansicht.einstellung} codeGeaendert={codePruefen} />
          ) : (
            <Stack>
              <Title order={2}>{reiter?.name}</Title>
              <Text c="dimmed">Dieser Bereich kommt mit einer der nächsten Versionen.</Text>
            </Stack>
          )}
        </Stack>
      </AppShell.Main>
    </AppShell>
  );
}

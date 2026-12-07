import { useCallback, useEffect, useState } from "react";
import { Alert, AppShell, Button, NavLink, Stack, Text, Title } from "@mantine/core";
import { useIdle } from "@mantine/hooks";
import { Einstellungen } from "./Einstellungen";
import { CODE_BESTAETIGT, einstellungLesen } from "../lib/einstellungen";

type Reiter = "uebersicht" | "anlagen" | "verlauf" | "rebalancing" | "einstellungen";

const REITER: { id: Exclude<Reiter, "einstellungen">; name: string; phase: number }[] = [
  { id: "uebersicht", name: "Übersicht", phase: 3 },
  { id: "anlagen", name: "Meine Anlagen", phase: 3 },
  { id: "verlauf", name: "Verlauf", phase: 3 },
  { id: "rebalancing", name: "Rebalancing", phase: 4 },
];

/** Nach so vielen Minuten ohne Maus oder Tastatur sperrt sich das Programm selbst. */
const AUTO_SPERRE_MINUTEN = 15;

/** Ein Fenster: Reiter links, Inhalt rechts, „Werte aktualisieren“ immer sichtbar. */
export function Hauptfenster({ abmelden, warnung }: { abmelden: () => void; warnung: string | null }) {
  const [reiter, setReiter] = useState<Reiter>("einstellungen");
  const [codeFehlt, setCodeFehlt] = useState(false);
  const aktuell = REITER.find((r) => r.id === reiter);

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

  return (
    <AppShell navbar={{ width: 280, breakpoint: 0 }} padding="lg">
      <AppShell.Navbar p="md">
        <Stack h="100%" justify="space-between">
          <Stack gap="xs">
            <Title order={3} mb="sm">Vermögensblick</Title>
            <Button size="lg" mb="md" disabled title="Kommt in Phase 2">
              Werte aktualisieren
            </Button>
            {REITER.map((r) => (
              <NavLink key={r.id} label={r.name} active={reiter === r.id} onClick={() => setReiter(r.id)} styles={{ label: { fontSize: "1.1rem" } }} />
            ))}
          </Stack>
          <Stack gap="xs">
            <NavLink label="Einstellungen" active={reiter === "einstellungen"} onClick={() => setReiter("einstellungen")} />
            <NavLink
              label="Sperren"
              description={`Automatisch nach ${AUTO_SPERRE_MINUTEN} Minuten ohne Bedienung`}
              onClick={abmelden}
            />
          </Stack>
        </Stack>
      </AppShell.Navbar>
      <AppShell.Main>
        <Stack>
          {warnung && <Alert color="orange" title="Hinweis">{warnung}</Alert>}
          {codeFehlt && (
            <Alert color="yellow" title="Wiederherstellungscode nicht ausgedruckt">
              Ohne ausgedruckten Code sind die Daten verloren, wenn Sie das Passwort vergessen. Unter Einstellungen
              können Sie einen neuen Code erzeugen und ausdrucken.
            </Alert>
          )}
          {reiter === "einstellungen" ? (
            <Einstellungen codeGeaendert={codePruefen} />
          ) : (
            <Stack>
              <Title order={2}>{aktuell?.name}</Title>
              <Text c="dimmed">Dieser Reiter wird in Phase {aktuell?.phase} gebaut.</Text>
            </Stack>
          )}
        </Stack>
      </AppShell.Main>
    </AppShell>
  );
}

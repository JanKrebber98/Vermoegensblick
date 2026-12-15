// React-Fehlergrenze (KAN-279): Stürzt ein Teil der Oberfläche ab, kommt der Fehler ins Protokoll und
// statt einer weißen Seite steht ein Hinweis mit „Neu laden“ da. Die Daten sind dabei nicht betroffen:
// Jede Änderung ist entweder ganz gespeichert oder gar nicht.
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Alert, Button, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { fehlerMelden } from "../lib/protokoll";
import { FehlerMeldenKnopf } from "./FehlerMelden";

interface Zustand {
  abgestuerzt: boolean;
}

export class Fehlergrenze extends Component<{ children: ReactNode }, Zustand> {
  state: Zustand = { abgestuerzt: false };

  static getDerivedStateFromError(): Zustand {
    return { abgestuerzt: true };
  }

  componentDidCatch(fehler: unknown, info: ErrorInfo) {
    // Der Komponentenstapel enthält nur Namen von Bausteinen, keine Daten
    fehlerMelden("oberflaeche", fehler, info.componentStack);
  }

  render() {
    if (!this.state.abgestuerzt) return this.props.children;
    return (
      <Paper withBorder p="xl" maw={640} mx="auto" mt="xl">
        <Stack>
          <Title order={2}>Da ist etwas schiefgegangen</Title>
          <Text>
            Das Programm hat einen Fehler bemerkt und ihn für Jan aufgeschrieben. Deine Daten sind sicher: Was du zuletzt gespeichert
            hast, ist gespeichert.
          </Text>
          <Alert color="yellow" c="dark">
            Klick auf „Neu laden“. Passiert es wieder, klick auf „Fehler melden“ und schick Jan den Bericht.
          </Alert>
          <Group justify="space-between">
            <FehlerMeldenKnopf />
            <Button size="md" onClick={() => window.location.reload()}>
              Neu laden
            </Button>
          </Group>
        </Stack>
      </Paper>
    );
  }
}

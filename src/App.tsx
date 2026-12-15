import { useEffect, useState } from "react";
import { Alert, Center, Code, Loader, Paper, Stack, Text, Title } from "@mantine/core";
import { db, fehlertext, type Status } from "./lib/db";
import { Einrichten } from "./screens/Einrichten";
import { Anmelden } from "./screens/Anmelden";
import { Hauptfenster } from "./screens/Hauptfenster";
import { Fehlermeldung } from "./komponenten/FehlerMelden";

function Problem({ titel, text, ordner }: { titel: string; text: string; ordner: string }) {
  return (
    <Paper withBorder p="xl" maw={640} mx="auto" mt="xl">
      <Stack>
        <Title order={2}>{titel}</Title>
        <Text>{text}</Text>
        <Text size="sm">Daten-Ordner: <Code>{ordner}</Code></Text>
        <Alert color="yellow">Bitte nichts neu einrichten und Jan Bescheid geben.</Alert>
      </Stack>
    </Paper>
  );
}

export default function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [warnung, setWarnung] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  const neuLaden = () =>
    db
      .status()
      .then((s) => {
        setStatus(s);
        // Die Warnung wird vom Backend nur einmal ausgeliefert, daher hier festhalten.
        if (s.warnung) setWarnung(s.warnung);
      })
      .catch((e) => setFehler(fehlertext(e)));
  useEffect(() => { neuLaden(); }, []);

  if (fehler) return <Fehlermeldung m="xl">{fehler}</Fehlermeldung>;
  if (!status) return <Center h="100%"><Loader /></Center>;

  switch (status.zustand) {
    case "neu":
      return <Einrichten datenOrdner={status.daten_ordner} fertig={neuLaden} />;
    case "gesperrt":
      return <Anmelden fertig={neuLaden} />;
    case "entsperrt":
      return <Hauptfenster warnung={warnung} abmelden={() => db.sperren().then(neuLaden)} />;
    case "schluessel_fehlt":
      return (
        <Problem
          titel="Schlüsseldatei fehlt"
          text="Die Daten sind vorhanden, aber die Datei schluessel.json fehlt. Ohne sie lassen sich die Daten nicht öffnen. Eine Kopie liegt normalerweise im Ordner „Sicherungen“."
          ordner={status.daten_ordner}
        />
      );
    case "daten_fehlen":
      return (
        <Problem
          titel="Datendatei fehlt"
          text="Die Datei vermoegensblick.db fehlt. Die letzten Sicherungen liegen im Ordner „Sicherungen“ und lassen sich wiederherstellen."
          ordner={status.daten_ordner}
        />
      );
  }
}

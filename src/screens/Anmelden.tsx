import { useRef, useState } from "react";
import { Alert, Anchor, Button, Paper, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { db, fehlertext } from "../lib/db";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

/** Anmelden mit Passwort, oder mit dem Wiederherstellungscode ein neues Passwort setzen. */
export function Anmelden({ fertig }: { fertig: () => void }) {
  const [modus, setModus] = useState<"passwort" | "code">("passwort");
  const [passwort, setPasswort] = useState("");
  const [code, setCode] = useState("");
  const [neues, setNeues] = useState("");
  const [neuesWiederholung, setNeuesWiederholung] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [fehlversuche, setFehlversuche] = useState(0);
  const [laeuft, setLaeuft] = useState(false);
  const aktiv = useRef(false);

  async function los() {
    if (aktiv.current) return;
    setFehler(null);
    if (modus === "code") {
      if (neues.length < 6) return setFehler("Das neue Passwort muss mindestens 6 Zeichen haben.");
      if (neues !== neuesWiederholung) return setFehler("Die beiden neuen Passwörter stimmen nicht überein.");
    }
    aktiv.current = true;
    setLaeuft(true);
    try {
      if (modus === "passwort") await db.entsperren(passwort);
      else await db.mitCodeEntsperren(code, neues);
      fertig();
    } catch (e) {
      setFehler(fehlertext(e));
      if (modus === "passwort") setFehlversuche((n) => n + 1);
    } finally {
      aktiv.current = false;
      setLaeuft(false);
    }
  }

  const enter = (e: React.KeyboardEvent) => e.key === "Enter" && !e.repeat && los();
  const wechseln = (m: "passwort" | "code") => {
    setModus(m);
    setFehler(null);
  };

  return (
    <Paper withBorder p="xl" maw={560} mx="auto" mt="xl">
      <Stack>
        <Title order={2}>Vermögensblick</Title>
        {modus === "passwort" ? (
          <>
            <PasswordInput size="lg" label="Passwort" value={passwort} onChange={(e) => setPasswort(e.currentTarget.value)} onKeyDown={enter} autoFocus />
            {fehler && <Fehlermeldung>{fehler}</Fehlermeldung>}
            {fehlversuche >= 5 && (
              <Alert color="yellow">
                Passwort vergessen? Mit dem ausgedruckten Wiederherstellungscode kannst du ein neues festlegen.
              </Alert>
            )}
            <Button size="lg" loading={laeuft} onClick={los}>
              Öffnen
            </Button>
            <Anchor component="button" onClick={() => wechseln("code")}>
              Passwort vergessen?
            </Anchor>
          </>
        ) : (
          <>
            <Text>Gib den ausgedruckten Wiederherstellungscode ein und lege ein neues Passwort fest.</Text>
            <TextInput size="lg" label="Wiederherstellungscode" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.currentTarget.value)} autoFocus />
            <PasswordInput size="lg" label="Neues Passwort" value={neues} onChange={(e) => setNeues(e.currentTarget.value)} />
            <PasswordInput size="lg" label="Neues Passwort wiederholen" value={neuesWiederholung} onChange={(e) => setNeuesWiederholung(e.currentTarget.value)} onKeyDown={enter} />
            {fehler && <Fehlermeldung>{fehler}</Fehlermeldung>}
            <Button size="lg" loading={laeuft} onClick={los}>
              Neues Passwort festlegen und öffnen
            </Button>
            <Anchor component="button" onClick={() => wechseln("passwort")}>
              Zurück zur Anmeldung
            </Anchor>
          </>
        )}
      </Stack>
    </Paper>
  );
}

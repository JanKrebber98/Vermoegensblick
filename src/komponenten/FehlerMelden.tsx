// Knopf „Fehler melden“ (KAN-277): Beschreibung eingeben, Bericht ansehen, speichern. Die Datei kommt
// auf den USB-Stick oder den Desktop; die App selbst schickt nichts weg (sie bleibt offline).
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Alert, type AlertProps, Button, Code, Group, List, Modal, ScrollArea, Stack, Text, Textarea } from "@mantine/core";
import { type BerichtGespeichert, db, fehlertext } from "../lib/db";
import { anleitung } from "../lib/fehlerbericht";

type Schritt = { art: "schreiben" } | { art: "ansehen"; text: string } | { art: "fertig"; gespeichert: BerichtGespeichert };

/** Der Dialog in drei Schritten. `meldung` ist die angezeigte Fehlermeldung, falls es eine gibt. */
export function FehlerMeldenDialog({ offen, schliessen, meldung }: { offen: boolean; schliessen: () => void; meldung?: string | null }) {
  const [schritt, setSchritt] = useState<Schritt>({ art: "schreiben" });
  const [beschreibung, setBeschreibung] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  function zu() {
    if (!laeuft) schliessen();
  }

  // Beim Öffnen frisch anfangen (nicht beim Schließen, sonst springt der Inhalt sichtbar um)
  useEffect(() => {
    if (offen) {
      setSchritt({ art: "schreiben" });
      setBeschreibung("");
      setFehler(null);
    }
  }, [offen]);

  async function los(f: () => Promise<void>) {
    if (laeuft) return;
    setFehler(null);
    setLaeuft(true);
    try {
      await f();
    } catch (e) {
      setFehler(fehlertext(e));
    } finally {
      setLaeuft(false);
    }
  }

  const ansehen = () => los(async () => setSchritt({ art: "ansehen", text: await db.fehlerberichtVorschau(beschreibung, meldung ?? null) }));
  const speichern = (text: string) => los(async () => setSchritt({ art: "fertig", gespeichert: await db.fehlerberichtSpeichern(text) }));

  return (
    <Modal opened={offen} onClose={zu} title="Fehler melden" size="xl" closeOnEscape={false}>
      <Stack>
        {schritt.art === "schreiben" && (
          <>
            <Text>
              Damit Jan den Fehler findet, schreibt das Programm einen kurzen Bericht in eine Datei. Die schickst du ihm danach. Das
              Programm selbst schickt nichts ins Internet.
            </Text>
            <Textarea
              label="Was ist passiert?"
              description="Ein Satz reicht, zum Beispiel: Ich wollte eine Anlage speichern, dann kam eine rote Meldung. Bitte keine Beträge, Kontonummern und keine Namen von Banken, Konten oder Anlagen."
              autosize
              minRows={3}
              maxLength={1000}
              value={beschreibung}
              onChange={(e) => setBeschreibung(e.currentTarget.value)}
              data-autofocus
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={zu}>Abbrechen</Button>
              <Button loading={laeuft} onClick={ansehen}>Weiter: Bericht ansehen</Button>
            </Group>
          </>
        )}
        {schritt.art === "ansehen" && (
          <>
            <Text>
              So sieht der Bericht aus. Zahlen stehen darin als #, Text in Anführungszeichen als „…“. Steht noch ein Name darin, den Jan nicht sehen soll, geh zurück und ändere deinen Satz. Steckt ein
              USB-Stick, kommt die Datei auf den Stick, sonst auf deinen Desktop.
            </Text>
            <ScrollArea.Autosize mah={360} type="auto">
              <Code block style={{ whiteSpace: "pre-wrap", fontSize: "0.85em" }}>{schritt.text}</Code>
            </ScrollArea.Autosize>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setSchritt({ art: "schreiben" })} disabled={laeuft}>Zurück</Button>
              <Button loading={laeuft} onClick={() => speichern(schritt.text)}>Bericht speichern</Button>
            </Group>
          </>
        )}
        {schritt.art === "fertig" && <Fertig gespeichert={schritt.gespeichert} zu={zu} />}
        {fehler && <Alert color="red">Der Bericht ließ sich nicht anlegen: {fehler}</Alert>}
      </Stack>
    </Modal>
  );
}

function Fertig({ gespeichert, zu }: { gespeichert: BerichtGespeichert; zu: () => void }) {
  const a = anleitung(gespeichert);
  return (
    <>
      <Alert color="green" c="dark">{a.bestaetigung}</Alert>
      <Text fw={700}>So kommt der Bericht zu Jan:</Text>
      <List type="ordered" spacing="xs">
        {a.schritte.map((s) => <List.Item key={s}>{s}</List.Item>)}
      </List>
      <Text>{a.sonst}</Text>
      <Group justify="flex-end">
        <Button onClick={zu}>Fertig</Button>
      </Group>
    </>
  );
}

/** Kleiner Knopf, der den Dialog öffnet. */
export function FehlerMeldenKnopf({ meldung, holeMeldung }: { meldung?: string | null; holeMeldung?: () => string | null }) {
  const [offen, setOffen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  return (
    <>
      <Button
        variant="subtle"
        size="compact-sm"
        onClick={() => {
          setText(holeMeldung ? holeMeldung() : (meldung ?? null));
          setOffen(true);
        }}
      >
        Fehler melden
      </Button>
      <FehlerMeldenDialog offen={offen} schliessen={() => setOffen(false)} meldung={text} />
    </>
  );
}

/** Rote Fehlermeldung mit dem Knopf „Fehler melden“; die Meldung kommt (bereinigt) mit in den Bericht. */
export function Fehlermeldung({ children, ...rest }: Omit<AlertProps, "color"> & { children: ReactNode }) {
  const inhalt = useRef<HTMLDivElement>(null);
  return (
    <Alert color="red" {...rest}>
      <div ref={inhalt}>{children}</div>
      <Group justify="flex-end" mt={4}>
        <FehlerMeldenKnopf holeMeldung={() => inhalt.current?.innerText?.trim() || null} />
      </Group>
    </Alert>
  );
}

/** Meldung mit wechselnder Farbe: Rot ist ein Fehler und bekommt den Knopf „Fehler melden“. */
export function Rueckmeldung({ farbe, children, ...rest }: Omit<AlertProps, "color"> & { farbe: string; children: ReactNode }) {
  if (farbe === "red") return <Fehlermeldung {...rest}>{children}</Fehlermeldung>;
  return <Alert color={farbe} {...rest}>{children}</Alert>;
}

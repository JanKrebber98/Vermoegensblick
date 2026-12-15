import { useEffect, useState } from "react";
import { Alert, Button, Group, Paper, PasswordInput, Stack, Table, Text, Title } from "@mantine/core";
import { db, fehlertext, type Laufwerk, type Sicherung } from "../lib/db";
import { CODE_BESTAETIGT, einstellungLesen, einstellungSchreiben, USB_SICHERUNG_AM } from "../lib/einstellungen";
import { zeigeDatum } from "../lib/rechnen/anzeige";
import { CodeAnzeige } from "./CodeAnzeige";
import { Papierkorb } from "./Papierkorb";
import { Anlagearten } from "./Anlagearten";
import { Konten } from "./Konten";
import { Zielquoten } from "./Zielquoten";

const laufwerkName = (l: Laufwerk) => (l.name ? `„${l.name}“ (${l.buchstabe})` : `USB-Stick (${l.buchstabe})`);

/**
 * Knopf „Auf USB-Stick sichern“ (KAN-68): Steckt genau ein Stick, wird direkt dorthin gesichert,
 * bei mehreren wählt man den Stick aus, ohne Stick kommt die Bitte, ihn einzustecken.
 */
function UsbSicherung() {
  const [zuletzt, setZuletzt] = useState<string | null>(null);
  const [auswahl, setAuswahl] = useState<Laufwerk[] | null>(null);
  const [meldung, setMeldung] = useState<{ farbe: string; text: string } | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  const datumLaden = () => einstellungLesen(USB_SICHERUNG_AM).then(setZuletzt).catch(() => {});
  useEffect(() => { datumLaden(); }, []);

  async function sichernAuf(l: Laufwerk) {
    setAuswahl(null);
    setLaeuft(true);
    try {
      await db.usbSichern(l.buchstabe);
      setMeldung({
        farbe: "green",
        text: `Gesichert auf ${laufwerkName(l)} im Ordner „Vermoegensblick-Sicherung“. Du kannst den Stick jetzt abziehen.`,
      });
      await datumLaden();
    } catch (e) {
      setMeldung({ farbe: "red", text: `Die Sicherung auf den USB-Stick hat nicht geklappt: ${fehlertext(e)}` });
    } finally {
      setLaeuft(false);
    }
  }

  async function starten() {
    if (laeuft) return;
    setMeldung(null);
    setAuswahl(null);
    setLaeuft(true);
    let sticks: Laufwerk[];
    try {
      sticks = await db.usbLaufwerke();
    } catch (e) {
      setMeldung({ farbe: "red", text: `Die USB-Sticks ließen sich nicht suchen: ${fehlertext(e)}` });
      setLaeuft(false);
      return;
    }
    setLaeuft(false);
    if (sticks.length === 0) {
      setMeldung({ farbe: "yellow", text: "Bitte steck den USB-Stick ein und klick dann noch einmal auf „Auf USB-Stick sichern“." });
    } else if (sticks.length === 1) {
      await sichernAuf(sticks[0]);
    } else {
      setAuswahl(sticks);
    }
  }

  return (
    <Paper withBorder p="lg">
      <Title order={3} mb="xs">Sicherung auf dem USB-Stick</Title>
      <Text c="dimmed" mb="md">
        Eine Kopie deiner Daten auf einem USB-Stick hilft, wenn der Computer kaputtgeht. Die Kopie ist mit deinem
        Passwort verschlüsselt: Wer den Stick findet, kann nichts lesen. Am besten einmal im Monat.
      </Text>
      <Stack align="flex-start">
        <Text>{zuletzt ? `Zuletzt auf USB-Stick gesichert am ${zeigeDatum(zuletzt)}.` : "Noch nie auf einen USB-Stick gesichert."}</Text>
        <Button size="md" loading={laeuft} onClick={starten}>Auf USB-Stick sichern</Button>
        {auswahl && (
          <Stack gap="xs">
            <Text>Es stecken mehrere USB-Sticks. Auf welchen soll die Sicherung?</Text>
            <Group>
              {auswahl.map((l) => (
                <Button key={l.buchstabe} variant="default" onClick={() => sichernAuf(l)}>
                  {laufwerkName(l)}
                </Button>
              ))}
            </Group>
          </Stack>
        )}
        {meldung && <Alert color={meldung.farbe}>{meldung.text}</Alert>}
      </Stack>
    </Paper>
  );
}

function Sicherungen() {
  const [liste, setListe] = useState<Sicherung[]>([]);
  const [meldung, setMeldung] = useState<{ farbe: string; text: string } | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  const laden = () => db.sicherungen().then(setListe).catch((e) => setMeldung({ farbe: "red", text: fehlertext(e) }));
  useEffect(() => { laden(); }, []);

  async function jetzt() {
    setLaeuft(true);
    try {
      const s = await db.sichern();
      setMeldung({ farbe: "green", text: `Gesichert: ${s.datei}` });
      await laden();
    } catch (e) {
      setMeldung({ farbe: "red", text: fehlertext(e) });
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Paper withBorder p="lg">
      <Group justify="space-between" mb="md">
        <Title order={3}>Gespeicherte Sicherungen</Title>
        <Button loading={laeuft} onClick={jetzt}>Jetzt sichern</Button>
      </Group>
      {meldung && <Alert color={meldung.farbe} mb="md">{meldung.text}</Alert>}
      <Text c="dimmed" mb="sm">
        Das Programm sichert sich beim Start selbst, wenn die letzte Sicherung älter als 20 Stunden ist.
        Wiederherstellen kommt mit einer der nächsten Versionen.
      </Text>
      <Table fz="md">
        <Table.Tbody>
          {liste.map((s) => (
            <Table.Tr key={s.datei}>
              <Table.Td>{new Date(s.zeitpunkt).toLocaleString("de-DE")}</Table.Td>
              <Table.Td>{(s.groesse / 1024).toLocaleString("de-DE", { maximumFractionDigits: 0 })} KB</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Paper>
  );
}

function PasswortAendern() {
  const [altes, setAltes] = useState("");
  const [neues, setNeues] = useState("");
  const [wiederholung, setWiederholung] = useState("");
  const [meldung, setMeldung] = useState<{ farbe: string; text: string } | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function aendern() {
    if (laeuft) return;
    setMeldung(null);
    if (neues.length < 6) return setMeldung({ farbe: "red", text: "Das neue Passwort muss mindestens 6 Zeichen haben." });
    if (neues !== wiederholung) return setMeldung({ farbe: "red", text: "Die beiden neuen Passwörter stimmen nicht überein." });
    setLaeuft(true);
    try {
      await db.passwortAendern(altes, neues);
      setMeldung({ farbe: "green", text: "Passwort geändert. Der Wiederherstellungscode bleibt gültig." });
      setAltes("");
      setNeues("");
      setWiederholung("");
    } catch (e) {
      setMeldung({ farbe: "red", text: fehlertext(e) });
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Paper withBorder p="lg">
      <Title order={3} mb="md">Passwort ändern</Title>
      <Stack maw={420}>
        <PasswordInput label="Bisheriges Passwort" value={altes} onChange={(e) => setAltes(e.currentTarget.value)} />
        <PasswordInput label="Neues Passwort" value={neues} onChange={(e) => setNeues(e.currentTarget.value)} />
        <PasswordInput label="Neues Passwort wiederholen" value={wiederholung} onChange={(e) => setWiederholung(e.currentTarget.value)} />
        {meldung && <Alert color={meldung.farbe}>{meldung.text}</Alert>}
        <Button loading={laeuft} onClick={aendern} disabled={!altes || !neues || !wiederholung}>Passwort ändern</Button>
      </Stack>
    </Paper>
  );
}

function CodeErneuern({ fertig }: { fertig: () => void }) {
  const [passwort, setPasswort] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function erzeugen() {
    if (laeuft) return;
    setFehler(null);
    setLaeuft(true);
    try {
      const neu = await db.neuerWiederherstellungscode(passwort);
      // Der alte Code ist jetzt ungültig: erst nach dem neuen Ausdruck wieder bestätigt.
      await einstellungSchreiben(CODE_BESTAETIGT, null);
      setCode(neu);
      setPasswort("");
    } catch (e) {
      setFehler(fehlertext(e));
    } finally {
      setLaeuft(false);
    }
  }

  if (code) {
    return (
      <Paper withBorder p="lg">
        <CodeAnzeige code={code} fertig={() => { setCode(null); fertig(); }} />
      </Paper>
    );
  }

  return (
    <Paper withBorder p="lg">
      <Title order={3} mb="xs">Wiederherstellungscode</Title>
      <Text c="dimmed" mb="md">
        Erzeugt einen neuen Code zum Ausdrucken, z. B. wenn der alte verloren ist. Der alte Code gilt danach nicht mehr.
      </Text>
      <Stack maw={420}>
        <PasswordInput label="Passwort" value={passwort} onChange={(e) => setPasswort(e.currentTarget.value)} />
        {fehler && <Alert color="red">{fehler}</Alert>}
        <Button loading={laeuft} onClick={erzeugen} disabled={!passwort}>Neuen Code erzeugen</Button>
      </Stack>
    </Paper>
  );
}

/** Unterseiten der Einstellungen; nur was schon umgesetzt ist (Profile, Zielquoten,
 * Freistellungsaufträge folgen mit ihren Stories). */
export const EINSTELLUNGS_SEITEN = [
  { id: "konten", name: "Konten und Depots" },
  { id: "anlagearten", name: "Anlagearten" },
  { id: "zielquoten", name: "Zielquoten und Töpfe" },
  { id: "sicherung", name: "Sicherung" },
  { id: "passwort", name: "Passwort und Code" },
  { id: "papierkorb", name: "Papierkorb" },
] as const;
export type EinstellungsSeite = (typeof EINSTELLUNGS_SEITEN)[number]["id"];

export function Einstellungen({ seite, codeGeaendert }: { seite: EinstellungsSeite; codeGeaendert: () => void }) {
  const name = EINSTELLUNGS_SEITEN.find((s) => s.id === seite)?.name;
  return (
    <Stack maw={seite === "anlagearten" ? 1200 : 900}>
      <Title order={2}>Einstellungen › {name}</Title>
      {seite === "konten" && <Konten />}
      {seite === "anlagearten" && <Anlagearten />}
      {seite === "zielquoten" && <Zielquoten />}
      {seite === "sicherung" && (
        <>
          <UsbSicherung />
          <Sicherungen />
        </>
      )}
      {seite === "papierkorb" && <Papierkorb />}
      {seite === "passwort" && (
        <>
          <PasswortAendern />
          <CodeErneuern fertig={codeGeaendert} />
        </>
      )}
    </Stack>
  );
}

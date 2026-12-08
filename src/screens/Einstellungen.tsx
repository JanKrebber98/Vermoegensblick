import { useEffect, useState } from "react";
import { Alert, Badge, Button, Group, Paper, PasswordInput, Stack, Table, Text, Title } from "@mantine/core";
import { db, fehlertext, type Sicherung } from "../lib/db";
import { CODE_BESTAETIGT, einstellungSchreiben } from "../lib/einstellungen";
import { CodeAnzeige } from "./CodeAnzeige";
import { Papierkorb } from "./Papierkorb";
import { Erklaerung } from "../komponenten/Erklaerung";

interface TypZeile {
  [k: string]: string | number | null;
  klasse: string;
  farbe: string;
  typ: string | null;
  eingabeart: string | null;
}

const EINGABEARTEN: Record<string, string> = {
  stueck_kurs: "Stück × Kurs",
  nennwert_kurs_prozent: "Nennwert × Kurs in %",
  betrag_zins_laufzeit: "Betrag mit Zins und Laufzeit",
  betrag_zins: "Betrag mit Zins",
  nur_betrag: "Nur Betrag",
};

function Anlagearten() {
  const [zeilen, setZeilen] = useState<TypZeile[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    db.abfrage<TypZeile>(
      `SELECT k.name AS klasse, k.farbe, t.name AS typ, t.eingabeart
         FROM klasse k LEFT JOIN typ t ON t.klasse_id = k.id AND t.im_papierkorb = 0
        WHERE k.im_papierkorb = 0
        ORDER BY k.reihenfolge, t.reihenfolge`,
    )
      .then(setZeilen)
      .catch((e) => setFehler(fehlertext(e)));
  }, []);

  return (
    <Paper withBorder p="lg">
      <Text c="dimmed" mb="md">Hinzufügen, Bearbeiten und Entfernen kommt mit einer der nächsten Versionen.</Text>
      {fehler && <Alert color="red">{fehler}</Alert>}
      <Table fz="md">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Klasse <Erklaerung wort="klasse" /></Table.Th>
            <Table.Th>Typ <Erklaerung wort="typ" /></Table.Th>
            <Table.Th>Eingabeart <Erklaerung wort="eingabeart" /></Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {zeilen.map((z, i) => (
            <Table.Tr key={i}>
              <Table.Td>
                <Badge color={z.farbe} variant="light" size="lg">{z.klasse}</Badge>
              </Table.Td>
              <Table.Td>{z.typ ?? "–"}</Table.Td>
              <Table.Td>{z.eingabeart ? EINGABEARTEN[z.eingabeart] : "–"}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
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
        Wiederherstellen und Sichern auf einen USB-Stick kommen mit einer der nächsten Versionen.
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

/** Unterseiten der Einstellungen; nur was schon umgesetzt ist (Konten, Profile, Zielquoten,
 * Freistellungsaufträge folgen mit ihren Stories). */
export const EINSTELLUNGS_SEITEN = [
  { id: "anlagearten", name: "Anlagearten" },
  { id: "sicherung", name: "Sicherung" },
  { id: "passwort", name: "Passwort und Code" },
  { id: "papierkorb", name: "Papierkorb" },
] as const;
export type EinstellungsSeite = (typeof EINSTELLUNGS_SEITEN)[number]["id"];

export function Einstellungen({ seite, codeGeaendert }: { seite: EinstellungsSeite; codeGeaendert: () => void }) {
  const name = EINSTELLUNGS_SEITEN.find((s) => s.id === seite)?.name;
  return (
    <Stack maw={900}>
      <Title order={2}>Einstellungen › {name}</Title>
      {seite === "anlagearten" && <Anlagearten />}
      {seite === "sicherung" && <Sicherungen />}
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

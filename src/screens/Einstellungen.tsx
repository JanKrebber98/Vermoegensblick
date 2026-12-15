import { useEffect, useState } from "react";
import { Alert, Button, Code, Group, Modal, Paper, PasswordInput, Stack, Text, Title } from "@mantine/core";
import { db, type ExportGespeichert, fehlertext, type Laufwerk, sicherungLesen, type SicherungsEintrag, type SicherungsOrt } from "../lib/db";
import { gesamtvermoegenIn } from "../lib/daten/uebersicht";
import { CODE_BESTAETIGT, einstellungLesen, einstellungSchreiben, USB_SICHERUNG_AM } from "../lib/einstellungen";
import { zeigeBetrag, zeigeDatum } from "../lib/rechnen/anzeige";
import { heuteIso } from "../lib/rechnen/eingabe";
import { exportCsv } from "../lib/export";
import { exportDatenLaden } from "../lib/daten/export";
import { CodeAnzeige } from "./CodeAnzeige";
import { Papierkorb } from "./Papierkorb";
import { Anlagearten } from "./Anlagearten";
import { Konten } from "./Konten";
import { Zielquoten } from "./Zielquoten";
import { FehlerMeldenKnopf, Fehlermeldung, Rueckmeldung } from "../komponenten/FehlerMelden";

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
        {meldung && <Rueckmeldung farbe={meldung.farbe}>{meldung.text}</Rueckmeldung>}
      </Stack>
    </Paper>
  );
}

const ORT_TEXT: Record<SicherungsOrt, string> = {
  automatisch: "automatisch",
  vor_update: "vor einem Programm-Update",
  vor_wiederherstellen: "Stand vor dem Wiederherstellen",
};

/** Merkt sich über das Neuladen hinweg, was wiederhergestellt wurde (Bestätigung im Hauptfenster). */
export const WIEDERHERGESTELLT = "vermoegensblick_wiederhergestellt";

const zeitText = (zeitpunkt: string) =>
  new Date(zeitpunkt).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

const schluessel = (e: SicherungsEintrag) => `${e.ort}/${e.datei}`;

/**
 * Sicherungen mit Datum und Gesamtvermögen zu dem Zeitpunkt; jede lässt sich wiederherstellen (KAN-69).
 * Als Liste statt Tabelle, damit sie auch bei großer Schrift passt.
 */
function Sicherungen() {
  const [liste, setListe] = useState<SicherungsEintrag[]>([]);
  // Gesamtvermögen je Sicherung: Cent, oder `null` = ließ sich nicht lesen
  const [vermoegen, setVermoegen] = useState<Map<string, number | null>>(new Map());
  const [meldung, setMeldung] = useState<{ farbe: string; text: string } | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [frage, setFrage] = useState<SicherungsEintrag | null>(null);
  const [stelltHer, setStelltHer] = useState(false);

  const laden = () => db.sicherungenAlle().then(setListe).catch((e) => setMeldung({ farbe: "red", text: fehlertext(e) }));
  useEffect(() => { laden(); }, []);

  // Eine Sicherung nach der anderen öffnen und rechnen; bekannte Werte bleiben
  useEffect(() => {
    let abgebrochen = false;
    (async () => {
      for (const e of liste) {
        if (abgebrochen) return;
        if (vermoegen.has(schluessel(e))) continue;
        let wert: number | null;
        try {
          wert = await gesamtvermoegenIn(sicherungLesen(e), e.zeitpunkt.slice(0, 10));
        } catch {
          wert = null;
        }
        if (abgebrochen) return;
        setVermoegen((m) => new Map(m).set(schluessel(e), wert));
      }
    })();
    return () => { abgebrochen = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liste]);

  async function jetzt() {
    setLaeuft(true);
    try {
      await db.sichern();
      setMeldung({ farbe: "green", text: "Gesichert." });
      await laden();
    } catch (e) {
      setMeldung({ farbe: "red", text: fehlertext(e) });
    } finally {
      setLaeuft(false);
    }
  }

  async function herstellen(e: SicherungsEintrag) {
    if (stelltHer) return;
    setStelltHer(true);
    try {
      const w = await db.wiederherstellen(e.ort, e.datei);
      // Es ist jetzt eine andere Datenbank: alles neu laden, auch „Rückgängig“ beginnt von vorn
      sessionStorage.setItem(WIEDERHERGESTELLT, w.zeitpunkt);
      window.location.reload();
    } catch (x) {
      setFrage(null);
      setStelltHer(false);
      setMeldung({ farbe: "red", text: fehlertext(x) });
      await laden();
    }
  }

  return (
    <Paper withBorder p="lg">
      <Group justify="space-between" mb="md">
        <Title order={3}>Gespeicherte Sicherungen</Title>
        <Button loading={laeuft} onClick={jetzt}>Jetzt sichern</Button>
      </Group>
      {meldung && <Rueckmeldung farbe={meldung.farbe} mb="md">{meldung.text}</Rueckmeldung>}
      <Text c="dimmed" mb="md">
        Das Programm sichert sich beim Start selbst, wenn die letzte Sicherung älter als 20 Stunden ist, und nach jedem
        „Werte aktualisieren“. Mit „Wiederherstellen“ holst du einen früheren Stand zurück. Dein jetziger Stand wird
        vorher gesichert, du kannst also jederzeit zurück.
      </Text>
      {liste.length === 0 && <Text>Noch keine Sicherung vorhanden.</Text>}
      <Stack gap="xs">
        {liste.map((e) => {
          const cent = vermoegen.get(schluessel(e));
          return (
            <Paper key={schluessel(e)} withBorder p="sm">
              <Group justify="space-between" wrap="wrap">
                <Stack gap={0}>
                  <Text fw={700}>{zeitText(e.zeitpunkt)}</Text>
                  <Text c="dimmed">{ORT_TEXT[e.ort]}</Text>
                </Stack>
                <Text>
                  {cent === undefined ? "Vermögen wird berechnet …" : cent === null ? "Vermögen nicht lesbar" : `Vermögen: ${zeigeBetrag(cent)}`}
                </Text>
                <Button variant="default" onClick={() => setFrage(e)}>Wiederherstellen</Button>
              </Group>
            </Paper>
          );
        })}
      </Stack>

      <Modal opened={frage !== null} onClose={() => !stelltHer && setFrage(null)} title="Früheren Stand wiederherstellen?" size="lg">
        {frage && (
          <Stack>
            <Text>
              Deine Daten werden auf den Stand vom {zeitText(frage.zeitpunkt)} Uhr zurückgesetzt. Was du danach eingegeben
              hast, ist dann nicht mehr zu sehen.
            </Text>
            <Text>
              Dein jetziger Stand wird vorher gesichert. Er steht danach in dieser Liste als „{ORT_TEXT.vor_wiederherstellen}“,
              und du kannst ihn genauso zurückholen.
            </Text>
            <Group justify="flex-end">
              <Button variant="default" disabled={stelltHer} onClick={() => setFrage(null)}>Abbrechen</Button>
              <Button color="orange" loading={stelltHer} onClick={() => herstellen(frage)}>Ja, wiederherstellen</Button>
            </Group>
          </Stack>
        )}
      </Modal>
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
        {meldung && <Rueckmeldung farbe={meldung.farbe}>{meldung.text}</Rueckmeldung>}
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
        {fehler && <Fehlermeldung>{fehler}</Fehlermeldung>}
        <Button loading={laeuft} onClick={erzeugen} disabled={!passwort}>Neuen Code erzeugen</Button>
      </Stack>
    </Paper>
  );
}

/** Export für Excel (KAN-70): fester Ordner, Pfad sichtbar, „Ordner öffnen“; die Datei ist nicht verschlüsselt. */
function ExportSeite() {
  const [ordner, setOrdner] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState<ExportGespeichert | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  useEffect(() => {
    db.exportOrdner().then(setOrdner).catch((e) => setFehler(fehlertext(e)));
  }, []);

  async function speichern() {
    if (laeuft) return;
    setFehler(null);
    setLaeuft(true);
    try {
      setGespeichert(await db.exportSpeichern(exportCsv(await exportDatenLaden(), heuteIso())));
    } catch (e) {
      setFehler(fehlertext(e));
    } finally {
      setLaeuft(false);
    }
  }

  const zeigen = () => db.exportZeigen(gespeichert?.datei ?? null).catch((e) => setFehler(fehlertext(e)));

  return (
    <Paper withBorder p="lg">
      <Stack align="flex-start">
        <Text>
          Speichert alle Anlagen als Tabelle, die du mit Excel öffnen kannst: eine Zeile je Anlage mit Bank, Konto, Werten wie in „Meine
          Anlagen“ und deinen eigenen Feldern. Schulden stehen dort als positiver Betrag; die Spalte „Zählt als“ sagt, dass es
          Schulden sind.
        </Text>
        <Alert color="orange" c="dark" title="Die Datei ist nicht verschlüsselt">
          Jeder, der an deinen Computer kommt, kann sie ohne Passwort lesen. Lösch sie, wenn du sie nicht mehr brauchst, und gib sie nur
          weiter, wem du deine Vermögenszahlen zeigen möchtest.
        </Alert>
        {ordner && (
          <Text>
            Die Datei kommt in den Ordner <Code>{ordner}</Code>
          </Text>
        )}
        <Group>
          <Button size="md" loading={laeuft} onClick={speichern}>
            Export speichern
          </Button>
          <Button size="md" variant="default" onClick={zeigen}>
            Ordner öffnen
          </Button>
        </Group>
        {gespeichert && (
          <Alert color="green" c="dark">
            Gespeichert als „{gespeichert.datei}“ im Ordner {gespeichert.ordner}. Mit „Ordner öffnen“ siehst du die Datei; ein Doppelklick
            öffnet sie in Excel.
          </Alert>
        )}
        {fehler && <Fehlermeldung>Der Export hat nicht geklappt: {fehler}</Fehlermeldung>}
      </Stack>
    </Paper>
  );
}

/** Fehler melden (KAN-277): Bericht als Datei für Jan. */
function FehlerMeldenSeite() {
  return (
    <Paper withBorder p="lg">
      <Text mb="md">
        Funktioniert etwas nicht so, wie es soll? Dann leg hier einen Fehlerbericht an. Er kommt als Datei auf deinen USB-Stick oder
        deinen Desktop, und du schickst ihn Jan. Zahlen und Text in Anführungszeichen macht das Programm unkenntlich, und du siehst den Bericht, bevor er gespeichert wird.
      </Text>
      <FehlerMeldenKnopf />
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
  { id: "export", name: "Export für Excel" },
  { id: "papierkorb", name: "Papierkorb" },
  { id: "fehler", name: "Fehler melden" },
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
      {seite === "export" && <ExportSeite />}
      {seite === "papierkorb" && <Papierkorb />}
      {seite === "fehler" && <FehlerMeldenSeite />}
      {seite === "passwort" && (
        <>
          <PasswortAendern />
          <CodeErneuern fertig={codeGeaendert} />
        </>
      )}
    </Stack>
  );
}

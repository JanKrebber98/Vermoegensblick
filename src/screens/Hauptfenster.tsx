import { useCallback, useEffect, useState } from "react";
import { Alert, AppShell, Button, Group, NavLink, ScrollArea, Stack, Text, Title } from "@mantine/core";
import { useElementSize, useIdle } from "@mantine/hooks";
import { MeineAnlagen } from "./MeineAnlagen";
import { Uebersicht } from "./Uebersicht";
import { Verlauf } from "./Verlauf";
import { Rebalancing } from "./Rebalancing";
import { WerteAktualisieren } from "./WerteAktualisieren";
import { Rueckmeldung } from "../komponenten/FehlerMelden";
import { Bericht } from "./Bericht";
import { EINSTELLUNGS_SEITEN, Einstellungen, type EinstellungsSeite, WIEDERHERGESTELLT } from "./Einstellungen";
import { CODE_BESTAETIGT, einstellungLesen } from "../lib/einstellungen";
import { NichtZuruecknehmbar, rueckgaengig, useVerlauf, verlaufLeeren } from "../lib/daten/aenderungen";
import { gedaechtnisLeeren } from "../lib/daten/aktualisieren";
import { fehlertext } from "../lib/db";
import { useSchriftgroesse } from "../lib/schrift";
import { type Auswahl, auswahlText } from "../lib/verlauf";

const REITER = [
  { id: "uebersicht", name: "Übersicht" },
  { id: "anlagen", name: "Meine Anlagen" },
  { id: "verlauf", name: "Verlauf" },
  { id: "rebalancing", name: "Rebalancing" },
] as const;
type ReiterId = (typeof REITER)[number]["id"];

/** Was rechts angezeigt wird: einer der vier Reiter, eine Einstellungs-Unterseite oder der Werte-Assistent. */
/**
 * `neu`: „Meine Anlagen“ gleich mit „Neue Anlage anlegen“ öffnen (Knopf in der leeren Übersicht).
 * `verlauf`: „Verlauf“ gleich mit dieser Kurve öffnen (Knopf „Verlauf“ in „Meine Anlagen“, KAN-177).
 */
type Ansicht = { reiter: ReiterId; neu?: boolean; verlauf?: Auswahl } | { einstellung: EinstellungsSeite } | { aktualisieren: { zurueck: ReiterId } } | { bericht: true };

/**
 * Gemessene Höhe der Kopfleiste (px, +1 für die Linie unten) als rem. Mantine rechnet auch „90px“
 * mit 16 px je rem um, das würde bei größerer Grundschrift doppelt wachsen (KAN-310).
 */
function kopfHoehe(px: number): string {
  const grund = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return `${(Math.ceil(px) + 1) / grund}rem`;
}

/** Nach so vielen Minuten ohne Maus oder Tastatur sperrt sich das Programm selbst. */
const AUTO_SPERRE_MINUTEN = 15;

/**
 * Ein Fenster (KAN-23): oben immer „Werte aktualisieren“ und „Sperren“, links vier große Reiter,
 * unten links klein die Einstellungen. Keine Rechtsklick-Menüs, nichts Verstecktes.
 */
export function Hauptfenster({ abmelden, warnung }: { abmelden: () => void; warnung: string | null }) {
  const [ansicht, setAnsicht] = useState<Ansicht>({ reiter: "uebersicht" });
  const [codeFehlt, setCodeFehlt] = useState(false);
  const [meldung, setMeldung] = useState<{ farbe: string; text: string } | null>(() => {
    // Nach dem Wiederherstellen lädt die Oberfläche neu (KAN-69): hier die Bestätigung mit dem Datum
    const zeitpunkt = sessionStorage.getItem(WIEDERHERGESTELLT);
    if (!zeitpunkt) return null;
    sessionStorage.removeItem(WIEDERHERGESTELLT);
    const wann = new Date(zeitpunkt).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
    return {
      farbe: "green",
      text: `Der Stand vom ${wann} Uhr ist wiederhergestellt. Dein Stand von vorher liegt unter Einstellungen › Sicherung als „Stand vor dem Wiederherstellen“.`,
    };
  });
  const { letzte, stand, ereignis } = useVerlauf();
  const kopf = useElementSize();
  // Kurze Bestätigung ohne Dialog (KAN-49): nach jedem Speichern 2,5 s „✓ Gespeichert“.
  const [bestaetigt, setBestaetigt] = useState(false);
  useEffect(() => {
    // Rückgängig oder Sperren direkt danach: Bestätigung sofort weg (KAN-293)
    if (ereignis !== "gespeichert") {
      setBestaetigt(false);
      return;
    }
    setBestaetigt(true);
    const t = setTimeout(() => setBestaetigt(false), 2500);
    return () => clearTimeout(t);
  }, [stand, ereignis]);
  const schrift = useSchriftgroesse();

  // Nach dem Sperren lässt sich nichts mehr zurücknehmen.
  const sperren = useCallback(() => {
    verlaufLeeren();
    gedaechtnisLeeren();
    abmelden();
  }, [abmelden]);

  async function zuruecknehmen() {
    try {
      const was = await rueckgaengig();
      if (was) setMeldung({ farbe: "blue", text: `Zurückgenommen: ${was}` });
    } catch (e) {
      setMeldung({ farbe: "red", text: e instanceof NichtZuruecknehmbar ? e.message : `Zurücknehmen hat nicht geklappt: ${fehlertext(e)}` });
    }
  }

  // Jede Eingabe wird sofort gespeichert, daher kann jederzeit gesperrt werden.
  const untaetig = useIdle(AUTO_SPERRE_MINUTEN * 60 * 1000, {
    initialState: false,
    events: ["mousemove", "mousedown", "keydown", "wheel", "touchstart"],
  });
  useEffect(() => {
    if (untaetig) sperren();
  }, [untaetig, sperren]);

  const codePruefen = useCallback(() => {
    einstellungLesen(CODE_BESTAETIGT).then((w) => setCodeFehlt(!w)).catch(() => setCodeFehlt(true));
  }, []);
  useEffect(codePruefen, [codePruefen]);

  const assistentOeffnen = () => setAnsicht({ aktualisieren: { zurueck: "reiter" in ansicht ? ansicht.reiter : "uebersicht" } });
  const inEinstellungen = "einstellung" in ansicht;
  const imAssistenten = "aktualisieren" in ansicht;

  return (
    <AppShell header={{ height: kopf.height ? kopfHoehe(kopf.height) : 80 }} navbar={{ width: 260, breakpoint: 0 }} padding="lg">
      <AppShell.Header px="lg">
        {/* Die Kopfleiste ist so hoch wie ihr Inhalt (KAN-310): Bei großer Schrift brechen Titel und Knöpfe
            um, statt unter die Seitenleiste zu rutschen. +1 px für die Linie unten. Die Höhe des Messrahmens
            folgt nur dem Inhalt, sonst würde er mit der Kopfleiste gestreckt und sie wüchse immer weiter. */}
        <div ref={kopf.ref} style={{ height: "fit-content" }}>
          <Group justify="space-between" py="xs">
            <Title order={3}>Vermögensblick</Title>
            <Group align="flex-start">
              <Stack gap={0} align="center" maw={220}>
                <Button size="md" variant="default" disabled={!letzte} onClick={zuruecknehmen}>
                  Rückgängig
                </Button>
                {bestaetigt ? (
                  <Text size="xs" c="teal.9" fw={700} role="status">
                    ✓ Gespeichert
                  </Text>
                ) : (
                  <Text size="xs" c="dimmed" truncate="end" maw={220}>
                    {letzte ?? "nichts zum Zurücknehmen"}
                  </Text>
                )}
              </Stack>
              <Stack gap={0} align="center">
                <Group gap={4}>
                  <Button size="md" variant="default" disabled={!schrift.kannKleiner} onClick={schrift.kleiner} aria-label="Schrift kleiner">
                    A−
                  </Button>
                  <Button size="md" variant="default" disabled={!schrift.kannGroesser} onClick={schrift.groesser} aria-label="Schrift größer">
                    A+
                  </Button>
                </Group>
                <Text size="xs" c="dimmed">Schrift</Text>
              </Stack>
              {/* Hinweise stehen sichtbar daneben, nicht nur als Tooltip (nichts Verstecktes). */}
              <Stack gap={0} align="center">
                <Button
                  size="md"
                  variant={imAssistenten ? "light" : "filled"}
                  onClick={() => !imAssistenten && assistentOeffnen()}
                >
                  Werte aktualisieren
                </Button>
                <Text size="xs" c="dimmed">einmal im Monat</Text>
              </Stack>
              <Stack gap={0} align="center">
                <Button size="md" variant="default" onClick={sperren}>
                  Sperren
                </Button>
                <Text size="xs" c="dimmed">sonst nach {AUTO_SPERRE_MINUTEN} Min. von selbst</Text>
              </Stack>
            </Group>
          </Group>
        </div>
      </AppShell.Header>

      <AppShell.Navbar p="md">
        <AppShell.Section grow component={ScrollArea}>
          <Stack gap="xs">
            {REITER.map((r) => (
              <NavLink
                key={r.id}
                label={r.name}
                active={"reiter" in ansicht && ansicht.reiter === r.id}
                onClick={() => setAnsicht({ reiter: r.id })}
                py="md"
                styles={{ label: { fontSize: "1.2rem" } }}
              />
            ))}
          </Stack>
        </AppShell.Section>
        <AppShell.Section pt="sm">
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
        </AppShell.Section>
      </AppShell.Navbar>

      <AppShell.Main>
        <Stack>
          {warnung && <Alert color="orange" title="Hinweis">{warnung}</Alert>}
          {meldung && (
            <Rueckmeldung farbe={meldung.farbe} withCloseButton onClose={() => setMeldung(null)}>
              {meldung.text}
            </Rueckmeldung>
          )}
          {codeFehlt && (
            <Alert color="yellow" title="Wiederherstellungscode nicht ausgedruckt">
              Ohne ausgedruckten Code sind die Daten verloren, wenn du das Passwort vergisst. Unter Einstellungen ›
              Passwort und Code kannst du einen neuen Code erzeugen und ausdrucken.
            </Alert>
          )}
          {"bericht" in ansicht ? (
            <Bericht zurueck={() => setAnsicht({ reiter: "uebersicht" })} />
          ) : "aktualisieren" in ansicht ? (
            <WerteAktualisieren fertig={() => setAnsicht({ reiter: ansicht.aktualisieren.zurueck })} />
          ) : "einstellung" in ansicht ? (
            <Einstellungen seite={ansicht.einstellung} codeGeaendert={codePruefen} />
          ) : ansicht.reiter === "anlagen" ? (
            <MeineAnlagen
              key={ansicht.neu ? "neu" : "liste"}
              startNeu={ansicht.neu === true}
              verlaufZeigen={(auswahl) => setAnsicht({ reiter: "verlauf", verlauf: auswahl })}
            />
          ) : ansicht.reiter === "verlauf" ? (
            <Verlauf key={ansicht.verlauf ? auswahlText(ansicht.verlauf) : "gesamt"} start={ansicht.verlauf} schriftPx={schrift.px} />
          ) : ansicht.reiter === "uebersicht" ? (
            <Uebersicht
              neueAnlage={() => setAnsicht({ reiter: "anlagen", neu: true })}
              aktualisieren={assistentOeffnen}
              usbSichern={() => setAnsicht({ einstellung: "sicherung" })}
              berichtDrucken={() => setAnsicht({ bericht: true })}
            />
          ) : (
            <Rebalancing einstellen={() => setAnsicht({ einstellung: "zielquoten" })} />
          )}
        </Stack>
      </AppShell.Main>
    </AppShell>
  );
}

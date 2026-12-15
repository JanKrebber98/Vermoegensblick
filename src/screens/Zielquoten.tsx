// Einstellungen › Zielquoten und Töpfe (KAN-66): Zielquote und Spielraum je Topf, Töpfe anlegen,
// umbenennen, sortieren, entfernen, Anlagearten (Klassen) einem Topf zuordnen.
// Alles wird sofort gespeichert und lässt sich mit „Rückgängig“ zurücknehmen.
import { useEffect, useState } from "react";
import { Alert, Button, Group, Modal, Paper, Select, Stack, Text, TextInput, Title } from "@mantine/core";
import { fehlertext } from "../lib/db";
import { useVerlauf } from "../lib/daten/aenderungen";
import { ansEnde, klasseBearbeiten, verschieben } from "../lib/daten/anlagearten";
import { type Klasse, klassen, type Topf, toepfe } from "../lib/daten/tabellen";
import { topfAnlegen, topfBearbeiten, topfEntfernen } from "../lib/daten/toepfe";
import { MAX_TOLERANZ, prozentPruefen, summePruefen, zeigeQuote } from "../lib/zielquoten";
import { ausfuehren, type Erzeugen, Fuss, Pfeile, useAbschicken } from "../komponenten/Bedienung";
import { Erklaerung } from "../komponenten/Erklaerung";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

interface Daten {
  toepfe: Topf[];
  klassen: Klasse[];
}

type Dialog = { art: "name"; topf: Topf | null } | { art: "entfernen"; topf: Topf };
type Feld = "ziel_prozent" | "toleranz_prozent";

const KEIN_TOPF = "kein";

/** Eingabe wie in der Datenbank, aber mit Komma: „2.5“ → „2,5“ */
const alsEingabe = (wert: string) => wert.replace(".", ",");

export function Zielquoten() {
  const { stand } = useVerlauf();
  const [daten, setDaten] = useState<Daten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // Was gerade in den Feldern steht (Schlüssel „id:feld“); gespeichert wird beim Verlassen des Felds
  const [eingaben, setEingaben] = useState<Record<string, string>>({});
  const [feldFehler, setFeldFehler] = useState<Record<string, string>>({});

  useEffect(() => {
    let aktiv = true;
    Promise.all([toepfe.alle(), klassen.alle()])
      .then(([t, k]) => {
        if (!aktiv) return;
        setDaten({ toepfe: t, klassen: k });
        setEingaben(Object.fromEntries(t.flatMap((x) => [[`${x.id}:ziel_prozent`, alsEingabe(x.ziel_prozent)], [`${x.id}:toleranz_prozent`, alsEingabe(x.toleranz_prozent)]])));
        setFeldFehler({});
      })
      .catch((e) => aktiv && setFehler(fehlertext(e)));
    return () => {
      aktiv = false;
    };
  }, [stand]);

  async function los(erzeugen: Erzeugen) {
    setFehler(null);
    try {
      await ausfuehren(erzeugen);
    } catch (e) {
      setFehler(fehlertext(e));
    }
  }

  if (!daten) return fehler ? <Fehlermeldung>{fehler}</Fehlermeldung> : null;

  const pruefen = (feld: Feld, text: string) =>
    feld === "ziel_prozent" ? prozentPruefen(text, 100, "die Zielquote") : prozentPruefen(text, MAX_TOLERANZ, "den Spielraum");

  function speichern(t: Topf, feld: Feld) {
    const schluessel = `${t.id}:${feld}`;
    const p = pruefen(feld, eingaben[schluessel] ?? "");
    if (!p.ok) return setFeldFehler((f) => ({ ...f, [schluessel]: p.fehler }));
    setFeldFehler((f) => ({ ...f, [schluessel]: "" }));
    if (p.wert === t[feld]) return;
    const was = feld === "ziel_prozent" ? "Zielquote" : "Spielraum";
    los(() => topfBearbeiten(t.id, { [feld]: p.wert }, `${was} von „${t.name}“ auf ${zeigeQuote(p.wert)} geändert`));
  }

  // Summe live aus den Feldern; ungültige Eingaben zählen mit dem gespeicherten Wert
  const live = daten.toepfe.map((t) => {
    const p = pruefen("ziel_prozent", eingaben[`${t.id}:ziel_prozent`] ?? "");
    return p.ok ? p.wert : t.ziel_prozent;
  });
  const summe = summePruefen(live);
  const inTopf = (t: Topf) => daten.klassen.filter((k) => k.topf_id === t.id);
  const zuordenbar = daten.klassen.filter((k) => k.zaehlt_als !== "schuld");
  const schulden = daten.klassen.filter((k) => k.zaehlt_als === "schuld");

  return (
    <Stack>
      <Text c="dimmed">
        Ein Topf fasst Anlagearten zusammen, z. B. Festgeld und Tagesgeld. Für jeden Topf legst du fest, wie viel Prozent deines Vermögens er
        haben soll. Das Rebalancing zeigt dir dann, ob deine Aufteilung noch passt.
      </Text>
      {fehler && (
        <Fehlermeldung withCloseButton onClose={() => setFehler(null)}>
          {fehler}
        </Fehlermeldung>
      )}

      {daten.toepfe.length > 0 && (
        <Alert color={summe.ok ? "teal" : "orange"} title={summe.ok ? "Die Zielquoten passen" : "Die Zielquoten ergeben nicht 100 %"}>
          {summe.text}
          {!summe.ok && " Ändere die Zielquoten so, dass sie zusammen genau 100 % ergeben."}
        </Alert>
      )}

      {daten.toepfe.map((t, i) => {
        const k = inTopf(t);
        return (
          <Paper key={t.id} withBorder p="lg" aria-label={`Topf „${t.name}“`}>
            <Stack gap="md">
              <Group justify="space-between" wrap="wrap" gap="sm">
                <Title order={3}>{t.name}</Title>
                <Group gap="xs" wrap="wrap">
                  <Pfeile
                    name={t.name}
                    oben={i > 0 ? () => los(() => verschieben(toepfe, () => toepfe.alle(), t.id, -1, `Topf „${t.name}“ nach oben`)) : null}
                    unten={
                      i < daten.toepfe.length - 1 ? () => los(() => verschieben(toepfe, () => toepfe.alle(), t.id, 1, `Topf „${t.name}“ nach unten`)) : null
                    }
                  />
                  <Button variant="default" onClick={() => setDialog({ art: "name", topf: t })}>
                    Umbenennen
                  </Button>
                  <Button variant="subtle" color="red" onClick={() => setDialog({ art: "entfernen", topf: t })}>
                    Entfernen
                  </Button>
                </Group>
              </Group>
              <Group align="flex-start" gap="lg" wrap="wrap">
                {(["ziel_prozent", "toleranz_prozent"] as const).map((feld) => {
                  const schluessel = `${t.id}:${feld}`;
                  return (
                    <TextInput
                      key={feld}
                      size="md"
                      w="14rem"
                      label={
                        feld === "ziel_prozent" ? (
                          <>
                            Zielquote <Erklaerung wort="zielquote" />
                          </>
                        ) : (
                          <>
                            Spielraum ± <Erklaerung wort="toleranz" />
                          </>
                        )
                      }
                      description={feld === "ziel_prozent" ? "Anteil am Vermögen" : "in Prozentpunkten"}
                      inputMode="decimal"
                      rightSection="%"
                      value={eingaben[schluessel] ?? ""}
                      error={feldFehler[schluessel] || undefined}
                      onChange={(e) => {
                        const v = e.currentTarget.value;
                        setEingaben((x) => ({ ...x, [schluessel]: v }));
                      }}
                      onBlur={() => speichern(t, feld)}
                      onKeyDown={(e) => e.key === "Enter" && !e.repeat && speichern(t, feld)}
                    />
                  );
                })}
              </Group>
              <Text c="dimmed">
                {k.length === 0
                  ? "Noch keine Anlageart in diesem Topf. Ordne unten eine zu."
                  : `Anlagearten in diesem Topf: ${k.map((x) => `„${x.name}“`).join(", ")}`}
              </Text>
            </Stack>
          </Paper>
        );
      })}

      <Group>
        <Button onClick={() => setDialog({ art: "name", topf: null })}>Neuen Topf anlegen</Button>
      </Group>

      {zuordenbar.length > 0 && daten.toepfe.length > 0 && (
        <Paper withBorder p="lg">
          <Stack gap="md">
            <Title order={3}>Welche Anlageart gehört in welchen Topf?</Title>
            {zuordenbar.map((k) => (
              <Select
                key={k.id}
                size="md"
                maw="30rem"
                label={k.name}
                allowDeselect={false}
                data={[
                  ...daten.toepfe.map((t) => ({ value: String(t.id), label: t.name })),
                  { value: KEIN_TOPF, label: "Kein Topf (zählt nicht beim Rebalancing)" },
                ]}
                value={k.topf_id === null ? KEIN_TOPF : String(k.topf_id)}
                onChange={(v) => {
                  if (!v) return;
                  const topf_id = v === KEIN_TOPF ? null : Number(v);
                  if (topf_id === k.topf_id) return;
                  const ziel = daten.toepfe.find((t) => t.id === topf_id);
                  los(() => klasseBearbeiten(k.id, { topf_id }, ziel ? `„${k.name}“ in den Topf „${ziel.name}“ gelegt` : `„${k.name}“ aus dem Topf genommen`));
                }}
              />
            ))}
            {schulden.length > 0 && (
              <Text c="dimmed">
                {schulden.map((x) => `„${x.name}“`).join(", ")} {schulden.length === 1 ? "zählt" : "zählen"} als Schulden und beim Rebalancing nicht
                mit.
              </Text>
            )}
          </Stack>
        </Paper>
      )}

      {dialog?.art === "name" && <NameDialog topf={dialog.topf} daten={daten} schliessen={() => setDialog(null)} />}
      {dialog?.art === "entfernen" && <EntfernenDialog topf={dialog.topf} klassen={inTopf(dialog.topf)} schliessen={() => setDialog(null)} />}
    </Stack>
  );
}

function NameDialog({ topf, daten, schliessen }: { topf: Topf | null; daten: Daten; schliessen: () => void }) {
  const { fehler, setFehler, laeuft, abschicken } = useAbschicken(schliessen);
  const [name, setName] = useState(topf?.name ?? "");

  function ok() {
    const n = name.trim();
    if (!n) return setFehler("Bitte gib einen Namen ein, z. B. „Gold“.");
    const gleich = daten.toepfe.find((t) => t.id !== topf?.id && t.name.trim().toLocaleLowerCase("de-DE") === n.toLocaleLowerCase("de-DE"));
    if (gleich) return setFehler(`Einen Topf „${gleich.name}“ gibt es schon.`);
    abschicken(() => {
      if (!topf) return topfAnlegen(n, ansEnde(daten.toepfe));
      if (n === topf.name) return null;
      return topfBearbeiten(topf.id, { name: n }, `Topf „${topf.name}“ in „${n}“ umbenannt`);
    });
  }

  return (
    <Modal opened onClose={schliessen} title={topf ? `Topf „${topf.name}“ umbenennen` : "Neuen Topf anlegen"} size="lg">
      <Stack>
        <TextInput
          label="Name des Topfs"
          size="md"
          data-autofocus
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.repeat && ok()}
        />
        {!topf && <Text c="dimmed">Der neue Topf startet mit 0 % Zielquote. Danach stellst du die Zielquote ein und ordnest Anlagearten zu.</Text>}
        <Fuss fehler={fehler} laeuft={laeuft} ok={ok} okText={topf ? "Umbenennen" : "Anlegen"} schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

function EntfernenDialog({ topf, klassen: k, schliessen }: { topf: Topf; klassen: Klasse[]; schliessen: () => void }) {
  const { fehler, laeuft, abschicken } = useAbschicken(schliessen);
  return (
    <Modal opened onClose={schliessen} title={`Topf „${topf.name}“ entfernen?`} size="lg">
      <Stack>
        {k.length > 0 ? (
          <Text>
            {k.map((x) => `„${x.name}“`).join(", ")} {k.length === 1 ? "hat" : "haben"} danach keinen Topf mehr und {k.length === 1 ? "zählt" : "zählen"} beim
            Rebalancing nicht mit, bis du sie einem anderen Topf zuordnest. Deine Anlagen bleiben, wie sie sind.
          </Text>
        ) : (
          <Text>In diesem Topf liegt keine Anlageart.</Text>
        )}
        <Text c="dimmed">Mit „Rückgängig“ oben kannst du das gleich wieder zurücknehmen.</Text>
        <Fuss fehler={fehler} laeuft={laeuft} ok={() => abschicken(() => topfEntfernen(topf))} okText="Entfernen" schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

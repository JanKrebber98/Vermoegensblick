// Eine Anlage nachträglich ändern (KAN-28): Angaben und eigene Felder, anderes Konto, anderer Typ,
// Wechsel von einfach auf genau, entfernen. Jede Änderung lässt sich mit „Rückgängig“ zurücknehmen.
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Group, Modal, Paper, Select, Stack, Text, Textarea, TextInput, Title } from "@mantine/core";
import { fehlertext } from "../lib/db";
import { istWertpapier, mitZins } from "../lib/anlegen";
import { feldWertAlsEingabe } from "../lib/feldwerte";
import { angabenPruefen, type AngabenEingabe, type AngabenFehler, heutePruefen, wechselArt } from "../lib/position";
import { useVerlauf } from "../lib/daten/aenderungen";
import { kontoName } from "../lib/daten/konten";
import { anlageBearbeiten, anlageEntfernen, anlageInKonto, anlageInTyp, anlageZuGenau } from "../lib/daten/positionen";
import { type FeldDefinition, feldDefinitionen, feldWerte, type Klasse, klassen, type Konto, konten, type Position, positionen, type Typ, typen } from "../lib/daten/tabellen";
import { zeigeDatum } from "../lib/rechnen/anzeige";
import { heuteIso } from "../lib/rechnen/eingabe";
import { ausfuehren, type Erzeugen, Fuss, useAbschicken } from "../komponenten/Bedienung";
import { Erklaerung } from "../komponenten/Erklaerung";
import { SchrittFelder } from "./NeueAnlage";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

interface Daten {
  position: Position;
  typ: Typ;
  typen: Typ[];
  klassen: Klasse[];
  konten: Konto[];
  felder: FeldDefinition[];
  werte: Record<number, string | null>;
}

type Dialog = "konto" | "typ" | "genau" | "entfernen";

export function AnlageBearbeiten({ positionId, zurueck }: { positionId: number; zurueck: () => void }) {
  const { stand } = useVerlauf();
  const [daten, setDaten] = useState<Daten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  useEffect(() => {
    let aktiv = true;
    (async () => {
      const position = await positionen.nachId(positionId);
      const typ = position && (await typen.nachId(position.typ_id));
      if (!position || !typ) throw new Error("Diese Anlage gibt es nicht mehr.");
      const [alleTypen, k, kl, felder, werte] = await Promise.all([
        typen.alle(),
        konten.alle(),
        klassen.alle(),
        feldDefinitionen.alle({ wo: { typ_id: typ.id } }),
        feldWerte.fuerPosition(positionId),
      ]);
      return { position, typ, typen: alleTypen, klassen: kl, konten: k, felder, werte: Object.fromEntries(werte.map((w) => [w.feld_id, w.wert])) };
    })()
      .then((d) => aktiv && setDaten(d))
      .catch((e) => {
        if (!aktiv) return;
        setDaten(null);
        setFehler(fehlertext(e));
      });
    return () => {
      aktiv = false;
    };
  }, [positionId, stand]);

  const kopf = (
    <Group justify="space-between">
      <Title order={2}>{daten ? `Anlage bearbeiten: ${daten.position.name}` : "Anlage bearbeiten"}</Title>
      <Button variant="default" size="md" onClick={zurueck}>
        Zurück zu Meine Anlagen
      </Button>
    </Group>
  );
  if (!daten) return <Stack>{kopf}{fehler && <Fehlermeldung>{fehler}</Fehlermeldung>}</Stack>;
  if (daten.position.im_papierkorb) {
    return (
      <Stack>
        {kopf}
        <Alert color="yellow">Diese Anlage liegt im Papierkorb. Dort kannst du sie zurückholen.</Alert>
      </Stack>
    );
  }

  const { position: p, typ } = daten;
  const konto = daten.konten.find((k) => k.id === p.konto_id);
  const klasse = daten.klassen.find((k) => k.id === typ.klasse_id);
  const wertpapier = istWertpapier(typ.eingabeart);

  return (
    <Stack>
      {kopf}
      {fehler && (
        <Fehlermeldung withCloseButton onClose={() => setFehler(null)}>
          {fehler}
        </Fehlermeldung>
      )}

      <Angaben daten={daten} setFehler={setFehler} />

      <Paper withBorder p="lg">
        <Title order={3} mb="sm">
          Wo die Anlage liegt
        </Title>
        <Stack gap="sm">
          <Group justify="space-between">
            <Text>
              Konto: <b>{konto ? kontoName(konto) : "–"}</b>
            </Text>
            <Button variant="default" onClick={() => setDialog("konto")} disabled={daten.konten.length < 2}>
              In ein anderes Konto
            </Button>
          </Group>
          <Group justify="space-between">
            <Text>
              Art: <b>{typ.name}</b>
              {klasse && ` (${klasse.name})`} <Erklaerung wort="typ" />
            </Text>
            <Button variant="default" onClick={() => setDialog("typ")}>
              Andere Art wählen
            </Button>
          </Group>
        </Stack>
      </Paper>

      {wertpapier && p.erfassung === "einfach" && (
        <Paper withBorder p="lg">
          <Title order={3} mb="xs">
            Käufe und Verkäufe einzeln eintragen
          </Title>
          <Text mb="sm">
            Bisher trägst du nur die Stückzahl und was du insgesamt bezahlt hast ein. Willst du jeden Kauf und Verkauf mit Datum und Betrag
            festhalten, kannst du hierauf umstellen. Dein bisheriger Verlauf bleibt dabei erhalten.
          </Text>
          <Button variant="light" onClick={() => setDialog("genau")}>
            Auf einzelne Käufe und Verkäufe umstellen
          </Button>
        </Paper>
      )}

      <Paper withBorder p="lg">
        <Title order={3} mb="xs">
          Anlage entfernen
        </Title>
        <Text mb="sm">Die Anlage kommt mit ihrem ganzen Verlauf in den Papierkorb. Von dort kannst du sie jederzeit zurückholen.</Text>
        <Button variant="subtle" color="red" onClick={() => setDialog("entfernen")}>
          Anlage entfernen
        </Button>
      </Paper>

      {dialog === "konto" && <KontoDialog daten={daten} schliessen={() => setDialog(null)} />}
      {dialog === "typ" && <TypDialog daten={daten} schliessen={() => setDialog(null)} />}
      {dialog === "genau" && (
        <Bestaetigen
          titel="Auf einzelne Käufe und Verkäufe umstellen"
          text="Aus deinem bisherigen Verlauf entstehen Käufe und Verkäufe: jede Änderung der Stückzahl wird ein Kauf oder Verkauf an diesem Tag. Danach trägst du neue Käufe und Verkäufe einzeln ein. Mit „Rückgängig“ kannst du das zurücknehmen."
          okText="Umstellen"
          erzeugen={() => anlageZuGenau(p.id)}
          schliessen={() => setDialog(null)}
        />
      )}
      {dialog === "entfernen" && (
        <Bestaetigen
          titel={`„${p.name}“ entfernen`}
          text="Die Anlage kommt mit allen Werten, Käufen und Verkäufen in den Papierkorb. Du kannst sie dort jederzeit zurückholen."
          okText="Entfernen"
          erzeugen={() => anlageEntfernen(p)}
          schliessen={() => {
            setDialog(null);
          }}
          danach={zurueck}
        />
      )}
    </Stack>
  );
}

function Angaben({ daten, setFehler }: { daten: Daten; setFehler: (f: string | null) => void }) {
  const { position: p, typ, felder } = daten;
  const art = typ.eingabeart;
  const anfang = (): AngabenEingabe => ({
    name: p.name,
    isin: p.isin ?? "",
    zinssatz: p.zinssatz?.replace(".", ",") ?? "",
    beginn: p.beginn ? zeigeDatum(p.beginn) : "",
    faellig: p.faellig_am ? zeigeDatum(p.faellig_am) : "",
    notiz: p.notiz ?? "",
    felder: Object.fromEntries(felder.map((f) => [f.id, feldWertAlsEingabe(f.feldart, daten.werte[f.id] ?? null)])),
  });
  const [e, setE] = useState<AngabenEingabe>(anfang);
  const basis = useRef<AngabenEingabe>(e);
  const [feldFehler, setFeldFehler] = useState<AngabenFehler>({});
  const [meldung, setMeldung] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const setze = (x: Partial<AngabenEingabe>) => {
    setMeldung(null);
    setE((alt) => ({ ...alt, ...x }));
  };

  // Nach „Rückgängig“ oder einer anderen Änderung zeigt das Formular, was gespeichert ist; nur
  // was sich dabei geändert hat, ersetzt das Eingetippte, der Rest bleibt stehen (KAN-300).
  useEffect(() => {
    const neu = anfang();
    const vorher = basis.current;
    basis.current = neu;
    setE((jetzt) => {
      const felder: Record<number, string> = {};
      for (const [id, w] of Object.entries(neu.felder)) {
        const k = Number(id);
        felder[k] = w !== vorher.felder[k] ? w : (jetzt.felder[k] ?? w);
      }
      const wahl = <K extends Exclude<keyof AngabenEingabe, "felder">>(k: K) => (neu[k] !== vorher[k] ? neu[k] : jetzt[k]);
      return { name: wahl("name"), isin: wahl("isin"), zinssatz: wahl("zinssatz"), beginn: wahl("beginn"), faellig: wahl("faellig"), notiz: wahl("notiz"), felder };
    });
  }, [daten]); // eslint-disable-line react-hooks/exhaustive-deps

  async function speichern() {
    const r = angabenPruefen(e, p, daten.werte, art, felder, heuteIso());
    if (!r.ok) return setFeldFehler(r.fehler);
    setFeldFehler({});
    if (!Object.keys(r.position).length && !r.feldwerte.length) return setMeldung("Es gibt nichts zu speichern.");
    setLaeuft(true);
    setFehler(null);
    try {
      await ausfuehren(() => anlageBearbeiten(p.id, r.position, r.feldwerte));
      setMeldung("Gespeichert.");
    } catch (err) {
      setFehler(fehlertext(err));
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Paper withBorder p="lg">
      <Title order={3} mb="sm">
        Angaben
      </Title>
      <Stack>
        <TextInput label="Name" size="md" maw={480} value={e.name} onChange={(x) => setze({ name: x.currentTarget.value })} error={feldFehler.name} />
        {istWertpapier(art) && (
          <TextInput
            label={
              <>
                ISIN <Erklaerung wort="isin" />
              </>
            }
            size="md"
            maw={480}
            value={e.isin}
            onChange={(x) => setze({ isin: x.currentTarget.value })}
            error={feldFehler.isin}
          />
        )}
        {mitZins(art) && (
          <TextInput label="Zinssatz in %" placeholder="z. B. 3,25" size="md" maw={240} value={e.zinssatz} onChange={(x) => setze({ zinssatz: x.currentTarget.value })} error={feldFehler.zinssatz} />
        )}
        {art === "betrag_zins_laufzeit" && (
          <Group>
            <TextInput label="Beginn" placeholder="z. B. 01.12.2026" size="md" value={e.beginn} onChange={(x) => setze({ beginn: x.currentTarget.value })} error={feldFehler.beginn} />
            <TextInput
              label={
                <>
                  Fällig am <Erklaerung wort="faelligkeit" />
                </>
              }
              placeholder="z. B. 01.12.2027"
              size="md"
              value={e.faellig}
              onChange={(x) => setze({ faellig: x.currentTarget.value })}
              error={feldFehler.faellig}
            />
          </Group>
        )}
        <Textarea label="Notiz" autosize minRows={2} maw={480} value={e.notiz} onChange={(x) => setze({ notiz: x.currentTarget.value })} />
        {felder.length > 0 && <SchrittFelder felder={felder} werte={e.felder} setze={(w) => setze({ felder: w })} fehler={feldFehler} />}
        <Group>
          <Button size="md" loading={laeuft} onClick={speichern}>
            Angaben speichern
          </Button>
          {meldung && <Text c="dimmed">{meldung}</Text>}
        </Group>
      </Stack>
    </Paper>
  );
}

function KontoDialog({ daten, schliessen }: { daten: Daten; schliessen: () => void }) {
  const { fehler, setFehler, laeuft, abschicken } = useAbschicken(schliessen);
  const andere = daten.konten.filter((k) => k.id !== daten.position.konto_id);
  const [ziel, setZiel] = useState<string | null>(andere[0] ? String(andere[0].id) : null);

  function ok() {
    const k = andere.find((x) => String(x.id) === ziel);
    if (!k) return setFehler("Bitte wähle ein Konto.");
    abschicken(() => anlageInKonto(daten.position.id, k.id, kontoName(k)));
  }

  return (
    <Modal opened onClose={schliessen} title={`„${daten.position.name}“ in ein anderes Konto`} size="lg">
      <Stack>
        <Text>Zum Beispiel nach einem Depotwechsel. Werte, Käufe und Verkäufe ziehen mit um.</Text>
        <Select label="In dieses Konto" data={andere.map((k) => ({ value: String(k.id), label: kontoName(k) }))} value={ziel} onChange={setZiel} allowDeselect={false} size="md" />
        <Fuss fehler={fehler} laeuft={laeuft} ok={ok} okText="Verschieben" schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

function TypDialog({ daten, schliessen }: { daten: Daten; schliessen: () => void }) {
  const { fehler, setFehler, laeuft, abschicken } = useAbschicken(schliessen);
  // Nur Typen, deren Klasse zu sehen ist
  const auswahl = daten.typen.filter((t) => t.id !== daten.typ.id && daten.klassen.some((k) => k.id === t.klasse_id));
  const [ziel, setZiel] = useState<string | null>(null);
  const [heute, setHeute] = useState({ stueck: "", kurs: "" });
  const [heuteFehler, setHeuteFehler] = useState<{ stueck?: string; kurs?: string }>({});
  const neu = auswahl.find((t) => String(t.id) === ziel) ?? null;
  const w = neu ? wechselArt(daten.typ.eingabeart, neu.eingabeart) : null;
  const nennwert = neu?.eingabeart === "nennwert_kurs_prozent";
  const klasseName = (t: Typ) => daten.klassen.find((k) => k.id === t.klasse_id)?.name ?? "";

  function ok() {
    if (!neu || !w) return setFehler("Bitte wähle die neue Art.");
    let angaben: { datum: string; stueckzahl: string; kurs: string } | null = null;
    if (w.art === "zu_wertpapier") {
      const r = heutePruefen(neu.eingabeart, heute);
      if (!r.ok) return setHeuteFehler(r.fehler);
      angaben = { datum: heuteIso(), stueckzahl: r.stueckzahl, kurs: r.kurs };
    }
    setHeuteFehler({});
    abschicken(() => anlageInTyp(daten.position.id, neu.id, angaben));
  }

  const hinweis =
    w?.art === "zu_betrag"
      ? "Ab jetzt trägst du nur noch einen Betrag ein. Dein bisheriger Verlauf bleibt mit seinen Beträgen erhalten; Käufe und Verkäufe werden zu Ein- und Auszahlungen."
      : w?.art === "wertpapier"
        ? nennwert
          ? "Ab jetzt gibst du den Nennwert und den Kurs in % ein. Der bisherige Verlauf wird umgerechnet und bleibt gleich."
          : "Ab jetzt gibst du Stückzahl und Kurs ein. Der bisherige Verlauf wird umgerechnet (je 100 € Nennwert ein Stück) und bleibt gleich."
        : w?.art === "zu_wertpapier"
          ? "Ab jetzt gibst du Stückzahl und Kurs ein. Der bisherige Verlauf bleibt mit seinen Beträgen erhalten. Damit der Wert stimmt, brauchst du die Angaben von heute:"
          : null;

  return (
    <Modal opened onClose={schliessen} title={`Andere Art für „${daten.position.name}“`} size="lg">
      <Stack>
        <Select
          label="Neue Art"
          placeholder="Bitte wählen"
          data={auswahl.map((t) => ({ value: String(t.id), label: `${t.name} (${klasseName(t)})` }))}
          value={ziel}
          onChange={setZiel}
          size="md"
        />
        {hinweis && <Text>{hinweis}</Text>}
        {w?.art === "zu_wertpapier" && (
          <Group align="flex-start">
            <TextInput
              label={nennwert ? "Nennwert in Euro" : "Stückzahl"}
              size="md"
              value={heute.stueck}
              onChange={(x) => setHeute({ ...heute, stueck: x.currentTarget.value })}
              error={heuteFehler.stueck}
            />
            <TextInput
              label={nennwert ? "Kurs in % laut Auszug" : "Kurs laut Auszug"}
              size="md"
              value={heute.kurs}
              onChange={(x) => setHeute({ ...heute, kurs: x.currentTarget.value })}
              error={heuteFehler.kurs}
            />
          </Group>
        )}
        <Fuss fehler={fehler} laeuft={laeuft} ok={ok} okText="Art ändern" schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

function Bestaetigen(props: { titel: string; text: string; okText: string; erzeugen: Erzeugen; schliessen: () => void; danach?: () => void }) {
  const { fehler, laeuft, abschicken } = useAbschicken(() => {
    props.schliessen();
    props.danach?.();
  });
  return (
    <Modal opened onClose={props.schliessen} title={props.titel} size="lg">
      <Stack>
        <Text>{props.text}</Text>
        <Fuss fehler={fehler} laeuft={laeuft} ok={() => abschicken(props.erzeugen)} okText={props.okText} schliessen={props.schliessen} />
      </Stack>
    </Modal>
  );
}

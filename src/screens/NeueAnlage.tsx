// Neue Anlage anlegen (KAN-27): wenige Fragen nacheinander, je Frage nur, was zur Art passt.
// 1. Welche Art? 2. Bei welcher Bank? 3. Wie heißt sie? 4. Wie viel? 5. Nur Wertpapiere: einfach oder
// genau? Danach freiwillig die Felder des Typs. Gespeichert wird erst am Ende, als eine Änderung.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Group,
  Paper,
  Radio,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Stepper,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { fehlertext } from "../lib/db";
import { aendern, useVerlauf } from "../lib/daten/aenderungen";
import { anlageAnlegen } from "../lib/daten/anlagen";
import { kontoAnlegen, kontoName } from "../lib/daten/konten";
import { ansEnde } from "../lib/daten/anlagearten";
import {
  type FeldDefinition,
  feldDefinitionen,
  type Klasse,
  klassen as klassenTabelle,
  type Konto,
  konten as kontenTabelle,
  type Profil,
  profile as profileTabelle,
  type Typ,
  typen as typenTabelle,
} from "../lib/daten/tabellen";
import { type AnlageEingabe, anlagePruefen, type Fehler, type Feldname, istWertpapier, LEERE_EINGABE, mitZins } from "../lib/anlegen";
import { zeigeBetrag } from "../lib/rechnen/anzeige";
import { euroZuCent } from "../lib/rechnen/dezimal";
import { wertVonStand } from "../lib/rechnen/wert";
import { FELDART_NAMEN } from "./Anlagearten";
import { Erklaerung } from "../komponenten/Erklaerung";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

type Schritt = "art" | "bank" | "name" | "menge" | "weg" | "felder";

const SCHRITT_TITEL: Record<Schritt, string> = {
  art: "Art",
  bank: "Bank",
  name: "Name",
  menge: "Wie viel?",
  weg: "Käufe",
  felder: "Weitere Angaben",
};

/** Welche Meldungen zu welchem Schritt gehören: „Weiter“ prüft nur den aktuellen. */
function gehoertZu(schritt: Schritt, feld: Feldname): boolean {
  switch (schritt) {
    case "art":
      return feld === "typ";
    case "bank":
      return feld === "konto";
    case "name":
      return feld === "name";
    case "menge":
      return ["stueck", "kurs", "betrag", "zinssatz", "beginn", "faellig", "kauf"].includes(feld);
    case "weg":
      return feld === "kaufdatum";
    case "felder":
      return feld.startsWith("feld");
  }
}

function heuteIso() {
  const d = new Date();
  const zwei = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
}

interface Stammdaten {
  klassen: Klasse[];
  typen: Typ[];
  konten: Konto[];
  profile: Profil[];
}

export function NeueAnlage({ fertig }: { fertig: () => void }) {
  const [daten, setDaten] = useState<Stammdaten | null>(null);
  const [felder, setFelder] = useState<FeldDefinition[]>([]);
  const [e, setE] = useState<AnlageEingabe>(LEERE_EINGABE);
  const [schrittNr, setSchrittNr] = useState(0);
  const [fehler, setFehler] = useState<Fehler>({});
  const [meldung, setMeldung] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [gespeichert, setGespeichert] = useState<string | null>(null);

  // Nur die zuletzt gestartete Ladung gilt: eine ältere, später fertige darf sie nicht überschreiben.
  const ladung = useRef(0);
  const laden = () => {
    const nr = ++ladung.current;
    return Promise.all([klassenTabelle.alle(), typenTabelle.alle(), kontenTabelle.alle(), profileTabelle.alle()])
      .then(([klassen, typen, konten, profile]) => nr === ladung.current && setDaten({ klassen, typen, konten, profile }))
      .catch((x) => nr === ladung.current && setMeldung(fehlertext(x)));
  };
  // Nach jeder Änderung und jedem Rückgängig neu laden (KAN-296): ein zurückgenommenes Konto
  // darf nicht gewählt bleiben.
  const { stand } = useVerlauf();
  useEffect(() => {
    laden();
  }, [stand]);
  useEffect(() => {
    if (!daten) return;
    const kontoWeg = e.konto_id !== null && !daten.konten.some((k) => k.id === e.konto_id);
    const typWeg = e.typ !== null && !daten.typen.some((t) => t.id === e.typ!.id);
    if (typWeg) {
      setE({ ...LEERE_EINGABE, konto_id: kontoWeg ? null : e.konto_id });
      setSchrittNr(0);
    } else if (kontoWeg) {
      setE((alt) => ({ ...alt, konto_id: null }));
      setSchrittNr((n) => Math.min(n, 1));
    }
  }, [daten, e.konto_id, e.typ]);

  // Felder des gewählten Typs (Vorlage und eigene)
  const typId = e.typ?.id ?? null;
  useEffect(() => {
    setFelder([]);
    if (typId === null) return;
    let aktiv = true;
    feldDefinitionen
      .alle({ wo: { typ_id: typId } })
      .then((f) => aktiv && setFelder(f))
      .catch((x) => aktiv && setMeldung(fehlertext(x)));
    return () => {
      aktiv = false;
    };
  }, [typId]);

  const art = e.typ?.eingabeart ?? null;
  const schritte = useMemo<Schritt[]>(
    () => ["art", "bank", "name", "menge", ...(art && istWertpapier(art) ? (["weg"] as const) : []), ...(felder.length ? (["felder"] as const) : [])],
    [art, felder.length],
  );
  // Wird die Liste kürzer (anderer Typ ohne Felder), nicht hinter dem Ende stehen bleiben.
  useEffect(() => {
    if (schrittNr > schritte.length - 1) setSchrittNr(schritte.length - 1);
  }, [schrittNr, schritte.length]);
  const schritt = schritte[Math.min(schrittNr, schritte.length - 1)];
  const letzter = schrittNr >= schritte.length - 1;

  const setze = (aenderung: Partial<AnlageEingabe>) => setE((alt) => ({ ...alt, ...aenderung }));

  function pruefen(nurSchritt: Schritt | null) {
    const r = anlagePruefen(e, felder, heuteIso());
    if (r.ok) return { r, hier: {} as Fehler };
    const hier = Object.fromEntries(
      Object.entries(r.fehler).filter(([k]) => nurSchritt === null || gehoertZu(nurSchritt, k as Feldname)),
    ) as Fehler;
    return { r, hier };
  }

  function zurueck(n: number) {
    setFehler({});
    setSchrittNr(n);
  }

  function weiter() {
    const { hier } = pruefen(schritt);
    setFehler(hier);
    if (Object.keys(hier).length) return;
    setSchrittNr((n) => n + 1);
  }

  async function speichern() {
    if (laeuft) return;
    const { r } = pruefen(null);
    if (!r.ok) {
      setFehler(r.fehler);
      // Zum ersten Schritt mit einem Fehler zurück
      const erster = schritte.findIndex((s) => Object.keys(r.fehler).some((k) => gehoertZu(s, k as Feldname)));
      if (erster >= 0) setSchrittNr(erster);
      return;
    }
    setLaeuft(true);
    setMeldung(null);
    try {
      await aendern(anlageAnlegen(r.anlage));
      setGespeichert(r.anlage.position.name);
    } catch (x) {
      setMeldung(fehlertext(x));
    } finally {
      setLaeuft(false);
    }
  }

  function nochEine() {
    // Typ und Bank bleiben: oft legt man mehrere Anlagen bei derselben Bank an.
    setE({ ...LEERE_EINGABE, typ: e.typ, konto_id: e.konto_id });
    setFehler({});
    setGespeichert(null);
    setSchrittNr(2);
  }

  if (!daten) return meldung ? <Fehlermeldung>{meldung}</Fehlermeldung> : null;

  if (gespeichert) {
    return (
      <Paper withBorder p="lg">
        <Stack>
          <Alert color="teal" title="Gespeichert">
            Die Anlage „{gespeichert}“ ist angelegt. Mit „Rückgängig“ oben kannst du das zurücknehmen.
          </Alert>
          <Group>
            <Button onClick={nochEine}>Noch eine Anlage anlegen</Button>
            <Button variant="default" onClick={fertig}>Fertig</Button>
          </Group>
        </Stack>
      </Paper>
    );
  }

  return (
    <Paper withBorder p="lg">
      <Stack gap="lg">
        <Stepper active={Math.min(schrittNr, schritte.length - 1)} onStepClick={(n) => n < schrittNr && zurueck(n)} size="sm" allowNextStepsSelect={false}>
          {schritte.map((s) => (
            <Stepper.Step key={s} label={SCHRITT_TITEL[s]} />
          ))}
        </Stepper>

        {schritt === "art" && (
          <SchrittArt
            daten={daten}
            gewaehlt={e.typ?.id ?? null}
            fehler={fehler.typ}
            waehlen={(t) => {
              // Ein anderer Typ: Mengen und Felder passen nicht mehr
              if (t.id !== e.typ?.id) setE({ ...LEERE_EINGABE, typ: t, konto_id: e.konto_id, name: e.name });
              setFehler({});
              setSchrittNr(1);
            }}
          />
        )}
        {schritt === "bank" && (
          <SchrittBank
            daten={daten}
            gewaehlt={e.konto_id}
            fehler={fehler.konto}
            waehlen={(id) => {
              setze({ konto_id: id });
              setFehler({});
              setSchrittNr(2);
            }}
            neuGeladen={laden}
          />
        )}
        {schritt === "name" && art && (
          <Stack>
            <Title order={3}>Wie heißt die Anlage?</Title>
            <TextInput
              label="Name"
              description="So, wie du sie wiedererkennst, z. B. „MSCI World“ oder „Festgeld 2 Jahre“."
              value={e.name}
              onChange={(x) => setze({ name: x.currentTarget.value })}
              error={fehler.name}
              data-autofocus
              size="md"
            />
            {istWertpapier(art) && (
              <TextInput
                label={<>ISIN oder WKN (freiwillig) <Erklaerung wort="isin" /></>}
                description="Steht auf dem Depotauszug, z. B. IE00B4L5Y983."
                value={e.isin}
                onChange={(x) => setze({ isin: x.currentTarget.value })}
                size="md"
              />
            )}
          </Stack>
        )}
        {schritt === "menge" && art && <SchrittMenge e={e} setze={setze} fehler={fehler} />}
        {schritt === "weg" && (
          <Stack>
            <Title order={3}>Wie genau willst du Käufe und Verkäufe festhalten?</Title>
            <Radio.Group value={e.erfassung} onChange={(v) => setze({ erfassung: v as AnlageEingabe["erfassung"] })}>
              <Stack gap="md">
                <Radio
                  value="einfach"
                  label="Einfach"
                  description="Du gibst nur an, wie viele Stück du hast und was du insgesamt dafür bezahlt hast. Das reicht für den Überblick."
                />
                <Radio
                  value="genau"
                  label="Genau"
                  description="Du trägst jeden Kauf und Verkauf einzeln mit Datum ein. Dann rechnet das Programm auch den Gewinn aus Verkäufen."
                />
              </Stack>
            </Radio.Group>
            {e.erfassung === "genau" && (
              <TextInput
                label="Kaufdatum (freiwillig)"
                description="Wann hast du gekauft? Leer heißt heute."
                placeholder="z. B. 15.03.2024"
                value={e.kaufdatum}
                onChange={(x) => setze({ kaufdatum: x.currentTarget.value })}
                error={fehler.kaufdatum}
                maw={260}
                size="md"
              />
            )}
          </Stack>
        )}
        {schritt === "felder" && (
          <SchrittFelder felder={felder} werte={e.felder} setze={(felderNeu) => setze({ felder: felderNeu })} fehler={fehler} />
        )}

        {meldung && <Fehlermeldung>{meldung}</Fehlermeldung>}

        <Group justify="space-between">
          <Group>
            <Button variant="default" onClick={fertig}>Abbrechen</Button>
            {schrittNr > 0 && (
              <Button variant="default" onClick={() => zurueck(schrittNr - 1)}>
                Zurück
              </Button>
            )}
          </Group>
          {/* Art und Bank wählt man per Klick; ab dem Namen geht es mit „Weiter“ */}
          {schrittNr >= 2 &&
            (letzter ? (
              <Button size="md" loading={laeuft} onClick={speichern}>
                Anlage speichern
              </Button>
            ) : (
              <Button size="md" onClick={weiter}>
                Weiter
              </Button>
            ))}
        </Group>
      </Stack>
    </Paper>
  );
}

// ---------------------------------------------------------------- 1. Welche Art?

function SchrittArt({ daten, gewaehlt, fehler, waehlen }: { daten: Stammdaten; gewaehlt: number | null; fehler?: string; waehlen: (t: Typ) => void }) {
  const gruppen = daten.klassen.map((k) => ({ klasse: k, typen: daten.typen.filter((t) => t.klasse_id === k.id) })).filter((g) => g.typen.length);
  return (
    <Stack>
      <Title order={3}>Was für eine Anlage ist es?</Title>
      {gruppen.length === 0 && (
        <Alert color="yellow">Es gibt noch keine Anlagearten. Leg sie unter Einstellungen › Anlagearten an.</Alert>
      )}
      {gruppen.map(({ klasse, typen }) => (
        <div key={klasse.id}>
          <Text fw={600} mb={6} c={klasse.farbe}>
            {klasse.name}
          </Text>
          <SimpleGrid cols={{ base: 2, md: 4 }}>
            {typen.map((t) => (
              <Button key={t.id} size="lg" variant={gewaehlt === t.id ? "filled" : "default"} onClick={() => waehlen(t)}>
                {t.name}
              </Button>
            ))}
          </SimpleGrid>
        </div>
      ))}
      {fehler && <Fehlermeldung>{fehler}</Fehlermeldung>}
    </Stack>
  );
}

// ---------------------------------------------------------------- 2. Bei welcher Bank?

function SchrittBank(props: { daten: Stammdaten; gewaehlt: number | null; fehler?: string; waehlen: (id: number) => void; neuGeladen: () => Promise<unknown> }) {
  const { daten, gewaehlt, waehlen } = props;
  const [neu, setNeu] = useState(daten.konten.length === 0);
  const [bank, setBank] = useState("");
  const [name, setName] = useState("");
  const [profil, setProfil] = useState(String(daten.profile[0]?.id ?? ""));
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function anlegen() {
    if (laeuft) return;
    if (!bank.trim()) return setFehler("Bitte gib die Bank ein.");
    if (!name.trim()) return setFehler("Bitte gib einen Namen ein, z. B. „Depot“.");
    if (!profil) return setFehler("Es gibt noch kein Profil.");
    setLaeuft(true);
    setFehler(null);
    try {
      const [ergebnis] = await aendern(
        kontoAnlegen({ profil_id: Number(profil), bank: bank.trim(), name: name.trim(), notiz: null, reihenfolge: ansEnde(daten.konten) }),
      );
      await props.neuGeladen();
      waehlen(ergebnis.letzte_id);
    } catch (x) {
      setFehler(fehlertext(x));
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Stack>
      <Title order={3}>Bei welcher Bank liegt sie?</Title>
      {daten.konten.length > 0 && (
        <SimpleGrid cols={{ base: 1, md: 2 }}>
          {daten.konten.map((k) => (
            <Button key={k.id} size="lg" variant={gewaehlt === k.id ? "filled" : "default"} onClick={() => waehlen(k.id)}>
              {kontoName(k)}
            </Button>
          ))}
        </SimpleGrid>
      )}
      {!neu && (
        <Group>
          <Button variant="light" onClick={() => setNeu(true)}>
            Neues Konto anlegen
          </Button>
        </Group>
      )}
      {neu && (
        <Paper withBorder p="md">
          <Stack>
            <Text fw={600}>Neues Konto</Text>
            <Group grow align="flex-start">
              <TextInput label="Bank" placeholder="z. B. Comdirect" value={bank} onChange={(x) => setBank(x.currentTarget.value)} size="md" />
              <TextInput label="Name" placeholder="z. B. Depot" value={name} onChange={(x) => setName(x.currentTarget.value)} size="md" />
            </Group>
            {daten.profile.length > 1 && (
              <Select
                label="Profil"
                description="Wem gehört das Konto?"
                data={daten.profile.map((p) => ({ value: String(p.id), label: p.name }))}
                value={profil}
                onChange={(x) => x && setProfil(x)}
                allowDeselect={false}
                size="md"
                maw={360}
              />
            )}
            {fehler && <Fehlermeldung>{fehler}</Fehlermeldung>}
            <Group>
              <Button loading={laeuft} onClick={anlegen}>
                Konto anlegen und wählen
              </Button>
              {daten.konten.length > 0 && (
                <Button variant="default" onClick={() => setNeu(false)}>
                  Abbrechen
                </Button>
              )}
            </Group>
          </Stack>
        </Paper>
      )}
      {props.fehler && <Fehlermeldung>{props.fehler}</Fehlermeldung>}
    </Stack>
  );
}

// ---------------------------------------------------------------- 4. Wie viel?

function SchrittMenge({ e, setze, fehler }: { e: AnlageEingabe; setze: (a: Partial<AnlageEingabe>) => void; fehler: Fehler }) {
  const art = e.typ!.eingabeart;
  const feld = (name: keyof AnlageEingabe & Feldname, label: React.ReactNode, props: { description?: string; placeholder?: string } = {}) => (
    <TextInput
      label={label}
      value={e[name] as string}
      onChange={(x) => setze({ [name]: x.currentTarget.value } as Partial<AnlageEingabe>)}
      error={fehler[name]}
      size="md"
      maw={360}
      {...props}
    />
  );
  // Vorschau des heutigen Werts, sobald die Pflichtangaben stimmen
  const vorschau = anlagePruefen({ ...e, kauf: "", felder: {}, kaufdatum: "" }, [], heuteIso());
  const heute = vorschau.ok ? wertVonStand(art, "EUR", { ...vorschau.anlage.wertstand, umrechnungskurs: null }) : null;
  const cent = heute === null ? null : euroZuCent(heute);
  const wert = cent === null ? null : zeigeBetrag(cent);

  if (art === "stueck_kurs" || art === "nennwert_kurs_prozent") {
    const anleihe = art === "nennwert_kurs_prozent";
    return (
      <Stack>
        <Title order={3}>Wie viel hast du davon?</Title>
        {anleihe
          ? feld("stueck", <>Nennwert in Euro <Erklaerung wort="nennwert" /></>, { placeholder: "z. B. 10.000" })
          : feld("stueck", <>Stückzahl <Erklaerung wort="stueckzahl" /></>, { placeholder: "z. B. 12,345", description: "Mit Komma, wie auf dem Auszug." })}
        {feld("kurs", <>{anleihe ? "Aktueller Kurs in %" : "Aktueller Kurs in Euro"} <Erklaerung wort="kurs" /></>, {
          placeholder: anleihe ? "z. B. 98,5" : "z. B. 98,40",
        })}
        {wert && <Text>Heutiger Wert: <b>{wert}</b></Text>}
        <Stack gap={6}>
          <Text fw={500}>
            Was hast du dafür bezahlt? (freiwillig) <Erklaerung wort="einstand" />
          </Text>
          <SegmentedControl
            value={e.kaufArt}
            onChange={(v) => setze({ kaufArt: v as AnlageEingabe["kaufArt"], kauf: "" })}
            data={[
              { value: "wert", label: "Gesamtbetrag" },
              { value: "kurs", label: anleihe ? "Kaufkurs in %" : "Kaufkurs je Stück" },
            ]}
            maw={360}
          />
          {feld("kauf", e.kaufArt === "wert" ? "Bezahlt insgesamt in Euro" : anleihe ? "Kaufkurs in %" : "Kaufkurs in Euro", {
            description: "Leer heißt: der heutige Wert gilt als Kaufwert.",
          })}
        </Stack>
      </Stack>
    );
  }

  return (
    <Stack>
      <Title order={3}>Wie viel liegt dort?</Title>
      {feld("betrag", "Aktueller Betrag in Euro", { placeholder: "z. B. 10.000" })}
      {mitZins(art) && feld("zinssatz", "Zinssatz in % pro Jahr (freiwillig)", { placeholder: "z. B. 3,25" })}
      {art === "betrag_zins_laufzeit" && (
        <Group align="flex-start">
          {feld("beginn", "Angelegt am (freiwillig)", { placeholder: "z. B. 01.06.2026" })}
          {feld("faellig", <>Fällig am (freiwillig) <Erklaerung wort="faelligkeit" /></>, { placeholder: "z. B. 01.06.2028" })}
        </Group>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------- Weitere Angaben (freiwillig)

/** Eigene Felder als Eingaben; auch beim Bearbeiten einer Anlage (KAN-148). */
export function SchrittFelder(props: {
  felder: FeldDefinition[];
  werte: Record<number, string>;
  setze: (w: Record<number, string>) => void;
  fehler: Partial<Record<`feld${number}`, string>>;
}) {
  const { felder, werte } = props;
  const setze = (id: number, wert: string | null) => {
    const neu = { ...werte };
    if (wert === null) delete neu[id];
    else neu[id] = wert;
    props.setze(neu);
  };
  return (
    <Stack>
      <Title order={3}>Weitere Angaben</Title>
      <Text c="dimmed">Alles hier ist freiwillig. Du kannst es auch leer lassen und später ergänzen.</Text>
      {felder.map((f) => {
        const fehler = props.fehler[`feld${f.id}`];
        if (f.feldart === "auswahl")
          return (
            <Select
              key={f.id}
              label={f.name}
              data={f.auswahlwerte ?? []}
              value={werte[f.id] ?? null}
              onChange={(v) => setze(f.id, v)}
              clearable
              error={fehler}
              size="md"
              maw={360}
            />
          );
        if (f.feldart === "ja_nein")
          return (
            <Select
              key={f.id}
              label={f.name}
              data={[
                { value: "1", label: "Ja" },
                { value: "0", label: "Nein" },
              ]}
              placeholder="keine Angabe"
              value={werte[f.id] ?? null}
              onChange={(v) => setze(f.id, v)}
              clearable
              error={fehler}
              size="md"
              maw={360}
            />
          );
        return (
          <TextInput
            key={f.id}
            label={`${f.name} (${FELDART_NAMEN[f.feldart]})`}
            placeholder={f.feldart === "datum" ? "z. B. 15.03.2027" : undefined}
            value={werte[f.id] ?? ""}
            onChange={(x) => setze(f.id, x.currentTarget.value || null)}
            error={fehler}
            size="md"
            maw={360}
          />
        );
      })}
    </Stack>
  );
}

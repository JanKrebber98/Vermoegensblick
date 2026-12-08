// Einstellungen › Anlagearten (KAN-25): Klassen, Typen und eigene Felder anlegen, ändern, sortieren
// und entfernen. Alles wird sofort gespeichert und lässt sich mit „Rückgängig“ zurücknehmen.
// Entfernte Einträge liegen im Papierkorb; gelöscht wird nichts.
import { useEffect, useState } from "react";
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Checkbox,
  ColorSwatch,
  Group,
  Modal,
  Paper,
  Radio,
  Select,
  Stack,
  Table,
  TagsInput,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { fehlertext } from "../lib/db";
import { type Aenderung, aendern, useVerlauf } from "../lib/daten/aenderungen";
import {
  ansEnde,
  EINGABEART_FEST,
  feldAnlegen,
  feldBearbeiten,
  feldEntfernen,
  klasseAnlegen,
  klasseBearbeiten,
  klasseEntfernen,
  type PositionenZahl,
  positionenJeTyp,
  feldZuordnung,
  verschieben,
  typAnlegen,
  typBearbeiten,
  typEntfernen,
} from "../lib/daten/anlagearten";
import {
  FELDARTEN,
  type FeldDefinition,
  type Feldart,
  feldDefinitionen,
  type Klasse,
  klassen,
  type Topf,
  toepfe,
  type Typ,
  typen,
} from "../lib/daten/tabellen";
import { EINGABEARTEN, type Eingabeart } from "../lib/rechnen/wert";
import { VORLAGEN, vorlageZu } from "../lib/vorlagen";
import { Erklaerung } from "../komponenten/Erklaerung";

export const EINGABEART_NAMEN: Record<Eingabeart, string> = {
  stueck_kurs: "Stückzahl × Kurs (z. B. ETF, Aktie)",
  nennwert_kurs_prozent: "Nennwert × Kurs in % (z. B. Anleihe)",
  betrag_zins_laufzeit: "Betrag mit Zins und Laufzeit (z. B. Festgeld)",
  betrag_zins: "Betrag mit Zins (z. B. Tagesgeld)",
  nur_betrag: "Nur Betrag (z. B. Girokonto, Kredit)",
};

export const FELDART_NAMEN: Record<Feldart, string> = {
  text: "Text",
  zahl: "Zahl",
  betrag: "Betrag in Euro",
  prozent: "Prozent",
  datum: "Datum",
  auswahl: "Auswahl aus einer Liste",
  ja_nein: "Ja / Nein",
};

const FARBEN = ["#4c6ef5", "#12b886", "#fab005", "#fa5252", "#be4bdb", "#15aabf", "#fd7e14", "#82c91e", "#e64980", "#868e96"];

type Erzeugen = () => Aenderung | (() => Promise<Aenderung>) | null;

/** Führt eine Änderung aus; Fehler (auch beim Zusammenstellen, z. B. ungültige Eingaben) werfen. */
async function ausfuehren(erzeugen: Erzeugen) {
  const a = erzeugen();
  if (a) await aendern(a);
}

/** Für Dialoge: abschicken, bei Erfolg schließen, sonst den Fehler im Dialog zeigen. */
function useAbschicken(schliessen: () => void) {
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  async function abschicken(erzeugen: Erzeugen) {
    if (laeuft) return;
    setFehler(null);
    setLaeuft(true);
    try {
      await ausfuehren(erzeugen);
      schliessen();
    } catch (e) {
      setFehler(fehlertext(e));
    } finally {
      setLaeuft(false);
    }
  }
  return { fehler, setFehler, laeuft, abschicken };
}

interface Daten {
  klassen: Klasse[];
  typen: Typ[];
  felder: FeldDefinition[];
  toepfe: Topf[];
  anzahl: Map<number, PositionenZahl>;
}

type Dialog =
  | { art: "klasse"; klasse: Klasse | null }
  | { art: "typ"; klasse_id: number; typ: Typ | null }
  | { art: "feld"; typ_id: number; feld: FeldDefinition | null }
  | { art: "klasseEntfernen"; klasse: Klasse; anzahl: number }
  | { art: "typEntfernen"; typ: Typ; anzahl: number };

/** Hinweis, wenn Anlagen von Vermögen zu Schulden wechseln oder umgekehrt (KAN-294). */
function SeitenWechsel({ von, nach }: { von: Klasse | undefined; nach: Klasse | undefined }) {
  if (!von || !nach || von.zaehlt_als === nach.zaehlt_als) return null;
  const als = (k: Klasse) => (k.zaehlt_als === "schuld" ? "Schulden" : "Vermögen");
  return (
    <Alert color="orange">
      „{von.name}“ zählt als {als(von)}, „{nach.name}“ als {als(nach)}. Die Anlagen werden danach als {als(nach)} gezählt
      {nach.zaehlt_als === "schuld" ? " und vom Vermögen abgezogen" : ""}.
    </Alert>
  );
}

const anlagenText = (n: number) => `${n} Anlage${n === 1 ? "" : "n"}`;

function Pfeile({ oben, unten, name }: { oben: (() => void) | null; unten: (() => void) | null; name: string }) {
  return (
    <Group gap={4} wrap="nowrap">
      <ActionIcon variant="default" size="lg" disabled={!oben} onClick={oben ?? undefined} aria-label={`${name} nach oben`} title="Nach oben">
        ↑
      </ActionIcon>
      <ActionIcon variant="default" size="lg" disabled={!unten} onClick={unten ?? undefined} aria-label={`${name} nach unten`} title="Nach unten">
        ↓
      </ActionIcon>
    </Group>
  );
}

export function Anlagearten() {
  const { stand } = useVerlauf();
  const [daten, setDaten] = useState<Daten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [offenerTyp, setOffenerTyp] = useState<number | null>(null);

  // Nach jeder Änderung und jedem Rückgängig neu laden: Neues ist sofort überall zu sehen.
  useEffect(() => {
    let aktiv = true;
    Promise.all([klassen.alle(), typen.alle(), feldDefinitionen.alle(), toepfe.alle(), positionenJeTyp()])
      .then(([k, t, f, tp, anzahl]) => aktiv && setDaten({ klassen: k, typen: t, felder: f, toepfe: tp, anzahl }))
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

  if (!daten) return fehler ? <Alert color="red">{fehler}</Alert> : null;

  const schliessen = () => setDialog(null);
  const aktiveAnlagen = (typId: number) => daten.anzahl.get(typId)?.aktiv ?? 0;
  const typenVon = (klasseId: number) => daten.typen.filter((t) => t.klasse_id === klasseId);
  const felderVon = (typId: number) => daten.felder.filter((f) => f.typ_id === typId);

  function klasseEntfernenFragen(k: Klasse) {
    const anzahl = typenVon(k.id).reduce((s, t) => s + aktiveAnlagen(t.id), 0);
    if (anzahl === 0) los(() => klasseEntfernen(k, "papierkorb"));
    else setDialog({ art: "klasseEntfernen", klasse: k, anzahl });
  }

  function typEntfernenFragen(t: Typ) {
    const anzahl = aktiveAnlagen(t.id);
    if (anzahl === 0) los(() => typEntfernen(t, "papierkorb"));
    else setDialog({ art: "typEntfernen", typ: t, anzahl });
  }

  return (
    <Stack>
      <Text c="dimmed">
        Hier legst du fest, wie deine Anlagen gruppiert sind. Jede Änderung wird sofort gespeichert und lässt sich oben mit
        „Rückgängig“ zurücknehmen. Entferntes landet im Papierkorb.
      </Text>
      {fehler && (
        <Alert color="red" withCloseButton onClose={() => setFehler(null)}>
          {fehler}
        </Alert>
      )}

      {daten.klassen.map((k, ki) => {
        const typListe = typenVon(k.id);
        const topf = daten.toepfe.find((t) => t.id === k.topf_id);
        return (
          <Paper key={k.id} withBorder p="lg">
            <Group justify="space-between" mb="sm" wrap="nowrap" align="flex-start">
              <Group gap="sm">
                <ColorSwatch color={k.farbe} size={22} />
                <Title order={3}>{k.name}</Title>
                {k.zaehlt_als === "schuld" && <Badge color="red" variant="light">Schulden</Badge>}
                <Text c="dimmed">Topf: {topf?.name ?? "keiner"}</Text>
              </Group>
              <Group gap="xs" wrap="nowrap">
                <Pfeile
                  name={k.name}
                  oben={ki > 0 ? () => los(() => verschieben(klassen, () => klassen.alle(), k.id, -1, `Klasse „${k.name}“ nach oben`)) : null}
                  unten={
                    ki < daten.klassen.length - 1
                      ? () => los(() => verschieben(klassen, () => klassen.alle(), k.id, 1, `Klasse „${k.name}“ nach unten`))
                      : null
                  }
                />
                <Button variant="default" onClick={() => setDialog({ art: "klasse", klasse: k })}>Bearbeiten</Button>
                <Button variant="subtle" color="red" onClick={() => klasseEntfernenFragen(k)}>Entfernen</Button>
              </Group>
            </Group>

            {typListe.length === 0 && <Text c="dimmed" mb="sm">Diese Klasse hat noch keine Typen.</Text>}
            {typListe.length > 0 && (
              <Table fz="md" mb="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Typ <Erklaerung wort="typ" /></Table.Th>
                    <Table.Th>Eingabeart <Erklaerung wort="eingabeart" /></Table.Th>
                    <Table.Th>Anlagen</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {typListe.map((t, ti) => {
                    const felder = felderVon(t.id);
                    const offen = offenerTyp === t.id;
                    return [
                      <Table.Tr key={t.id}>
                        <Table.Td>{t.name}</Table.Td>
                        <Table.Td>{EINGABEART_NAMEN[t.eingabeart]}</Table.Td>
                        <Table.Td>{aktiveAnlagen(t.id)}</Table.Td>
                        <Table.Td>
                          <Group gap="xs" justify="flex-end" wrap="nowrap">
                            <Pfeile
                              name={t.name}
                              oben={ti > 0 ? () => los(() => verschieben(typen, () => typen.alle({ wo: { klasse_id: k.id } }), t.id, -1, `Typ „${t.name}“ nach oben`)) : null}
                              unten={
                                ti < typListe.length - 1
                                  ? () => los(() => verschieben(typen, () => typen.alle({ wo: { klasse_id: k.id } }), t.id, 1, `Typ „${t.name}“ nach unten`))
                                  : null
                              }
                            />
                            <Button variant={offen ? "filled" : "light"} onClick={() => setOffenerTyp(offen ? null : t.id)}>
                              Felder ({felder.length})
                            </Button>
                            <Button variant="default" onClick={() => setDialog({ art: "typ", klasse_id: k.id, typ: t })}>Bearbeiten</Button>
                            <Button variant="subtle" color="red" onClick={() => typEntfernenFragen(t)}>Entfernen</Button>
                          </Group>
                        </Table.Td>
                      </Table.Tr>,
                      offen && (
                        <Table.Tr key={`${t.id}-felder`}>
                          <Table.Td colSpan={4}>
                            <Felder
                              typ={t}
                              felder={felder}
                              los={los}
                              neu={() => setDialog({ art: "feld", typ_id: t.id, feld: null })}
                              bearbeiten={(f) => setDialog({ art: "feld", typ_id: t.id, feld: f })}
                            />
                          </Table.Td>
                        </Table.Tr>
                      ),
                    ];
                  })}
                </Table.Tbody>
              </Table>
            )}
            <Button variant="light" onClick={() => setDialog({ art: "typ", klasse_id: k.id, typ: null })}>
              Typ hinzufügen
            </Button>
          </Paper>
        );
      })}

      <Group>
        <Button onClick={() => setDialog({ art: "klasse", klasse: null })}>Klasse hinzufügen</Button>
      </Group>

      {dialog?.art === "klasse" && <KlasseDialog klasse={dialog.klasse} daten={daten} schliessen={schliessen} />}
      {dialog?.art === "typ" && <TypDialog klasse_id={dialog.klasse_id} typ={dialog.typ} daten={daten} schliessen={schliessen} />}
      {dialog?.art === "feld" && (
        <FeldDialog typ_id={dialog.typ_id} feld={dialog.feld} felder={felderVon(dialog.typ_id)} schliessen={schliessen} />
      )}
      {dialog?.art === "klasseEntfernen" && (
        <KlasseEntfernenDialog klasse={dialog.klasse} anzahl={dialog.anzahl} daten={daten} schliessen={schliessen} />
      )}
      {dialog?.art === "typEntfernen" && <TypEntfernenDialog typ={dialog.typ} anzahl={dialog.anzahl} daten={daten} schliessen={schliessen} />}
    </Stack>
  );
}

// ---------------------------------------------------------------- Felder eines Typs (KAN-42)

function Felder(props: {
  typ: Typ;
  felder: FeldDefinition[];
  los: (e: Erzeugen) => void;
  neu: () => void;
  bearbeiten: (f: FeldDefinition) => void;
}) {
  const { typ, felder, los } = props;
  return (
    <Paper bg="gray.0" p="md">
      <Text fw={600} mb="xs">Felder für „{typ.name}“</Text>
      {felder.length === 0 && <Text c="dimmed" mb="sm">Noch keine Felder.</Text>}
      {felder.length > 0 && (
        <Table fz="md" mb="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Feld</Table.Th>
              <Table.Th>Art</Table.Th>
              <Table.Th>In der Tabelle zeigen</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {felder.map((f, fi) => (
              <Table.Tr key={f.id}>
                <Table.Td>
                  {f.name}
                  {f.auswahlwerte && (
                    <Text size="sm" c="dimmed">
                      {f.auswahlwerte.join(", ")}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>{FELDART_NAMEN[f.feldart]}</Table.Td>
                <Table.Td>
                  <Checkbox
                    aria-label={`„${f.name}“ in der Tabelle zeigen`}
                    checked={f.in_tabelle_zeigen}
                    onChange={(e) => {
                      const ja = e.currentTarget.checked;
                      los(() => feldBearbeiten(f.id, { in_tabelle_zeigen: ja }, `Feld „${f.name}“ ${ja ? "in der Tabelle gezeigt" : "aus der Tabelle genommen"}`));
                    }}
                  />
                </Table.Td>
                <Table.Td>
                  <Group gap="xs" justify="flex-end" wrap="nowrap">
                    <Pfeile
                      name={f.name}
                      oben={fi > 0 ? () => los(() => verschieben(feldDefinitionen, () => feldDefinitionen.alle({ wo: { typ_id: typ.id } }), f.id, -1, `Feld „${f.name}“ nach oben`)) : null}
                      unten={
                        fi < felder.length - 1
                          ? () => los(() => verschieben(feldDefinitionen, () => feldDefinitionen.alle({ wo: { typ_id: typ.id } }), f.id, 1, `Feld „${f.name}“ nach unten`))
                          : null
                      }
                    />
                    <Button variant="default" onClick={() => props.bearbeiten(f)}>Bearbeiten</Button>
                    <Button variant="subtle" color="red" onClick={() => los(() => feldEntfernen(f))}>Entfernen</Button>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <Button variant="light" onClick={props.neu}>Feld hinzufügen</Button>
    </Paper>
  );
}

// ---------------------------------------------------------------- Dialoge

function Fuss({ fehler, laeuft, ok, okText, schliessen }: { fehler: string | null; laeuft: boolean; ok: () => void; okText: string; schliessen: () => void }) {
  return (
    <>
      {fehler && <Alert color="red">{fehler}</Alert>}
      <Group justify="flex-end">
        <Button variant="default" onClick={schliessen}>Abbrechen</Button>
        <Button loading={laeuft} onClick={ok}>{okText}</Button>
      </Group>
    </>
  );
}

const NEUER_TOPF = "neu";
const KEIN_TOPF = "kein";

function KlasseDialog({ klasse, daten, schliessen }: { klasse: Klasse | null; daten: Daten; schliessen: () => void }) {
  const { fehler, setFehler, laeuft, abschicken } = useAbschicken(schliessen);
  const [name, setName] = useState(klasse?.name ?? "");
  const [farbe, setFarbe] = useState(klasse?.farbe ?? FARBEN.find((f) => !daten.klassen.some((k) => k.farbe === f)) ?? FARBEN[0]);
  const [schuld, setSchuld] = useState(klasse?.zaehlt_als === "schuld");
  const [topf, setTopf] = useState<string>(
    klasse ? (klasse.topf_id === null ? KEIN_TOPF : String(klasse.topf_id)) : daten.toepfe.length ? String(daten.toepfe[0].id) : NEUER_TOPF,
  );
  const [topfName, setTopfName] = useState("");

  const topfOptionen = [
    ...daten.toepfe.map((t) => ({ value: String(t.id), label: t.name })),
    ...(klasse ? [] : [{ value: NEUER_TOPF, label: "Neuer Topf …" }]),
    { value: KEIN_TOPF, label: "Kein Topf (zählt nicht beim Rebalancing)" },
  ];

  function ok() {
    const n = name.trim();
    if (!n) return setFehler("Bitte gib einen Namen ein.");
    if (topf === NEUER_TOPF && !topfName.trim()) return setFehler("Bitte gib einen Namen für den neuen Topf ein.");
    const zaehlt_als = schuld ? "schuld" : "vermoegen";
    const topfWert = topf === NEUER_TOPF ? { neu: topfName.trim() } : topf === KEIN_TOPF ? null : Number(topf);
    abschicken(() => {
      if (!klasse) return klasseAnlegen({ name: n, farbe, zaehlt_als, topf: topfWert, reihenfolge: ansEnde(daten.klassen) });
      const aenderung: Partial<Omit<Klasse, "id" | "im_papierkorb">> = {};
      if (n !== klasse.name) aenderung.name = n;
      if (farbe !== klasse.farbe) aenderung.farbe = farbe;
      if (zaehlt_als !== klasse.zaehlt_als) aenderung.zaehlt_als = zaehlt_als;
      const topf_id = typeof topfWert === "number" ? topfWert : null;
      if (topf_id !== klasse.topf_id) aenderung.topf_id = topf_id;
      if (!Object.keys(aenderung).length) return null;
      return klasseBearbeiten(klasse.id, aenderung, `Klasse „${klasse.name}“ geändert`);
    });
  }

  return (
    <Modal opened onClose={schliessen} title={klasse ? `Klasse „${klasse.name}“ bearbeiten` : "Neue Klasse"} size="lg">
      <Stack>
        <TextInput label="Name" placeholder="z. B. Gold" value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus />
        <div>
          <Text fw={500} mb={4}>Farbe</Text>
          <Group gap="xs">
            {FARBEN.map((f) => (
              <ColorSwatch
                key={f}
                component="button"
                type="button"
                color={f}
                size={36}
                onClick={() => setFarbe(f)}
                aria-label={`Farbe ${f}`}
                aria-pressed={farbe === f}
                style={{ cursor: "pointer", outline: farbe === f ? "3px solid var(--mantine-color-dark-6)" : undefined, outlineOffset: 2 }}
              >
                {farbe === f && <Text c="white" fw={700}>✓</Text>}
              </ColorSwatch>
            ))}
          </Group>
        </div>
        <Select
          label={<>Topf <Erklaerung wort="topf" /></>}
          data={topfOptionen}
          value={topf}
          onChange={(v) => v && setTopf(v)}
          allowDeselect={false}
        />
        {topf === NEUER_TOPF && (
          <TextInput
            label="Name des neuen Topfs"
            description="Die Zielquote des Topfs stellst du später beim Rebalancing ein. Bis dahin steht sie auf 0 %."
            placeholder="z. B. Sachwerte"
            value={topfName}
            onChange={(e) => setTopfName(e.currentTarget.value)}
          />
        )}
        <Checkbox
          label="Das sind Schulden, z. B. ein Kredit"
          description="Schulden werden vom Vermögen abgezogen."
          checked={schuld}
          onChange={(e) => setSchuld(e.currentTarget.checked)}
        />
        <Fuss fehler={fehler} laeuft={laeuft} ok={ok} okText={klasse ? "Speichern" : "Anlegen"} schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

const OHNE_VORLAGE = "ohne";

function TypDialog({ klasse_id, typ, daten, schliessen }: { klasse_id: number; typ: Typ | null; daten: Daten; schliessen: () => void }) {
  const { fehler, setFehler, laeuft, abschicken } = useAbschicken(schliessen);
  const [name, setName] = useState(typ?.name ?? "");
  const [klasse, setKlasse] = useState(String(typ?.klasse_id ?? klasse_id));
  const [vorlage, setVorlage] = useState(OHNE_VORLAGE);
  const [eingabeart, setEingabeart] = useState<Eingabeart>(typ?.eingabeart ?? "stueck_kurs");
  const [abgewaehlt, setAbgewaehlt] = useState<string[]>([]);
  const eingabeartFest = typ !== null && (daten.anzahl.get(typ.id)?.alle ?? 0) > 0;
  const v = vorlageZu(vorlage === OHNE_VORLAGE ? null : vorlage);

  function vorlageWaehlen(id: string) {
    setVorlage(id);
    setAbgewaehlt([]);
    const gewaehlt = vorlageZu(id === OHNE_VORLAGE ? null : id);
    if (gewaehlt) setEingabeart(gewaehlt.eingabeart);
  }

  function ok() {
    const n = name.trim();
    if (!n) return setFehler("Bitte gib einen Namen ein.");
    const klasse_id_neu = Number(klasse);
    abschicken(() => {
      if (!typ) {
        const felder = (v?.felder ?? []).filter((f) => !abgewaehlt.includes(f.schluessel));
        const reihenfolge = ansEnde(daten.typen.filter((t) => t.klasse_id === klasse_id_neu));
        return typAnlegen({ klasse_id: klasse_id_neu, name: n, eingabeart, vorlage: v?.id ?? null, felder, reihenfolge });
      }
      const aenderung: Partial<Omit<Typ, "id" | "im_papierkorb">> = {};
      if (n !== typ.name) aenderung.name = n;
      if (eingabeart !== typ.eingabeart) aenderung.eingabeart = eingabeart;
      if (klasse_id_neu !== typ.klasse_id) {
        aenderung.klasse_id = klasse_id_neu;
        aenderung.reihenfolge = ansEnde(daten.typen.filter((t) => t.klasse_id === klasse_id_neu));
      }
      if (!Object.keys(aenderung).length) return null;
      const verschoben = aenderung.klasse_id !== undefined ? ` (jetzt in „${daten.klassen.find((k) => k.id === klasse_id_neu)?.name}“)` : "";
      return typBearbeiten(typ, aenderung, `Typ „${typ.name}“ geändert${verschoben}`);
    });
  }

  return (
    <Modal opened onClose={schliessen} title={typ ? `Typ „${typ.name}“ bearbeiten` : "Neuer Typ"} size="lg">
      <Stack>
        <TextInput label="Name" placeholder="z. B. Anleihen-ETF" value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus />
        <Select
          label={<>Klasse <Erklaerung wort="klasse" /></>}
          description={typ ? "Hier kannst du den Typ samt seinen Anlagen in eine andere Klasse verschieben." : undefined}
          data={daten.klassen.map((k) => ({ value: String(k.id), label: k.name }))}
          value={klasse}
          onChange={(x) => x && setKlasse(x)}
          allowDeselect={false}
        />
        {typ && (
          <SeitenWechsel von={daten.klassen.find((k) => k.id === typ.klasse_id)} nach={daten.klassen.find((k) => String(k.id) === klasse)} />
        )}
        {!typ && (
          <Select
            label="Vorlage"
            description="Eine Vorlage bringt passende Felder mit. Du kannst einzelne abwählen."
            data={[{ value: OHNE_VORLAGE, label: "Ohne Vorlage" }, ...VORLAGEN.map((x) => ({ value: x.id, label: x.name }))]}
            value={vorlage}
            onChange={(x) => x && vorlageWaehlen(x)}
            allowDeselect={false}
          />
        )}
        {v && (
          <Stack gap="xs">
            <Text fw={500}>Felder aus der Vorlage</Text>
            {v.felder.map((f) => (
              <Checkbox
                key={f.schluessel}
                label={`${f.name} (${FELDART_NAMEN[f.feldart]})`}
                checked={!abgewaehlt.includes(f.schluessel)}
                onChange={(e) => {
                  const an = e.currentTarget.checked;
                  setAbgewaehlt((a) => (an ? a.filter((s) => s !== f.schluessel) : [...a, f.schluessel]));
                }}
              />
            ))}
          </Stack>
        )}
        <Select
          label={<>Eingabeart <Erklaerung wort="eingabeart" /></>}
          description={eingabeartFest ? EINGABEART_FEST : undefined}
          data={EINGABEARTEN.map((e) => ({ value: e, label: EINGABEART_NAMEN[e] }))}
          value={eingabeart}
          onChange={(x) => x && setEingabeart(x as Eingabeart)}
          disabled={eingabeartFest}
          allowDeselect={false}
        />
        <Fuss fehler={fehler} laeuft={laeuft} ok={ok} okText={typ ? "Speichern" : "Anlegen"} schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

function FeldDialog({ typ_id, feld, felder, schliessen }: { typ_id: number; feld: FeldDefinition | null; felder: FeldDefinition[]; schliessen: () => void }) {
  const { fehler, setFehler, laeuft, abschicken } = useAbschicken(schliessen);
  const [name, setName] = useState(feld?.name ?? "");
  const [feldart, setFeldart] = useState<Feldart>(feld?.feldart ?? "text");
  const [werte, setWerte] = useState<string[]>(feld?.auswahlwerte ?? []);
  const [zeigen, setZeigen] = useState(feld?.in_tabelle_zeigen ?? false);

  function ok() {
    const n = name.trim();
    if (!n) return setFehler("Bitte gib einen Namen ein.");
    const auswahlwerte = feldart === "auswahl" ? werte.map((w) => w.trim()).filter(Boolean) : null;
    abschicken(() => {
      if (!feld) return feldAnlegen({ typ_id, name: n, feldart, auswahlwerte, in_tabelle_zeigen: zeigen, reihenfolge: ansEnde(felder) });
      const aenderung: Parameters<typeof feldBearbeiten>[1] = {};
      if (n !== feld.name) aenderung.name = n;
      if (zeigen !== feld.in_tabelle_zeigen) aenderung.in_tabelle_zeigen = zeigen;
      if (feldart === "auswahl" && JSON.stringify(auswahlwerte) !== JSON.stringify(feld.auswahlwerte)) {
        if (!auswahlwerte || auswahlwerte.length < 2) throw new Error("Eine Auswahlliste braucht mindestens zwei Werte.");
        aenderung.auswahlwerte = auswahlwerte;
      }
      if (!Object.keys(aenderung).length) return null;
      return feldBearbeiten(feld.id, aenderung, `Feld „${feld.name}“ geändert`);
    });
  }

  return (
    <Modal opened onClose={schliessen} title={feld ? `Feld „${feld.name}“ bearbeiten` : "Neues Feld"} size="lg">
      <Stack>
        <TextInput label="Name" placeholder="z. B. Depotnummer" value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus />
        <Select
          label="Art"
          description={feld ? "Die Art lässt sich nicht ändern, damit gespeicherte Werte gültig bleiben." : undefined}
          data={FELDARTEN.map((f) => ({ value: f, label: FELDART_NAMEN[f] }))}
          value={feldart}
          onChange={(x) => x && setFeldart(x as Feldart)}
          disabled={feld !== null}
          allowDeselect={false}
        />
        {feldart === "auswahl" && (
          <TagsInput
            label="Auswahlwerte"
            description="Jeden Wert eintippen und mit Enter bestätigen. Mindestens zwei."
            value={werte}
            onChange={setWerte}
            clearable
          />
        )}
        <Checkbox label="In der Tabelle „Meine Anlagen“ zeigen" checked={zeigen} onChange={(e) => setZeigen(e.currentTarget.checked)} />
        <Fuss fehler={fehler} laeuft={laeuft} ok={ok} okText={feld ? "Speichern" : "Anlegen"} schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

function KlasseEntfernenDialog({ klasse, anzahl, daten, schliessen }: { klasse: Klasse; anzahl: number; daten: Daten; schliessen: () => void }) {
  const { fehler, setFehler, laeuft, abschicken } = useAbschicken(schliessen);
  const andere = daten.klassen.filter((k) => k.id !== klasse.id);
  const [wohin, setWohin] = useState(andere.length ? "klasse" : "papierkorb");
  const [ziel, setZiel] = useState<string | null>(andere[0] ? String(andere[0].id) : null);

  function ok() {
    if (wohin === "klasse" && !ziel) return setFehler("Bitte wähle eine Klasse.");
    abschicken(() => klasseEntfernen(klasse, wohin === "klasse" ? { klasse_id: Number(ziel) } : "papierkorb"));
  }

  return (
    <Modal opened onClose={schliessen} title={`Klasse „${klasse.name}“ entfernen`} size="lg">
      <Stack>
        <Text>Zu dieser Klasse gehören {anlagenText(anzahl)}. Was soll mit ihnen passieren?</Text>
        <Radio.Group value={wohin} onChange={setWohin}>
          <Stack gap="sm">
            {andere.length > 0 && <Radio value="klasse" label="Die Typen samt Anlagen in eine andere Klasse verschieben" />}
            <Radio value="papierkorb" label="Die Anlagen mit in den Papierkorb legen" />
          </Stack>
        </Radio.Group>
        {wohin === "klasse" && (
          <Select
            label="In diese Klasse"
            data={andere.map((k) => ({ value: String(k.id), label: k.name }))}
            value={ziel}
            onChange={setZiel}
            allowDeselect={false}
          />
        )}
        {wohin === "klasse" && <SeitenWechsel von={klasse} nach={andere.find((k) => String(k.id) === ziel)} />}
        <Text c="dimmed">Du kannst alles im Papierkorb wieder zurückholen.</Text>
        <Fuss fehler={fehler} laeuft={laeuft} ok={ok} okText="Entfernen" schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

function TypEntfernenDialog({ typ, anzahl, daten, schliessen }: { typ: Typ; anzahl: number; daten: Daten; schliessen: () => void }) {
  const { fehler, setFehler, laeuft, abschicken } = useAbschicken(schliessen);
  // Nur Typen mit derselben Eingabeart: sonst ließe sich die Historie der Anlagen nicht mehr rechnen.
  // Typen einer Klasse im Papierkorb sind unsichtbar und kommen nicht in Frage.
  const passende = daten.typen.filter(
    (t) => t.id !== typ.id && t.eingabeart === typ.eingabeart && daten.klassen.some((k) => k.id === t.klasse_id),
  );
  const [wohin, setWohin] = useState(passende.length ? "typ" : "papierkorb");
  const [ziel, setZiel] = useState<string | null>(passende[0] ? String(passende[0].id) : null);
  const klassenName = (id: number) => daten.klassen.find((k) => k.id === id)?.name ?? "";
  const zielTyp = passende.find((t) => String(t.id) === ziel);
  const ohneGegenstueck = zielTyp
    ? feldZuordnung(
        daten.felder.filter((f) => f.typ_id === typ.id),
        daten.felder.filter((f) => f.typ_id === zielTyp.id),
      ).ohneGegenstueck
    : [];

  function ok() {
    if (wohin === "typ" && !zielTyp) return setFehler("Bitte wähle einen Typ.");
    abschicken(() => typEntfernen(typ, wohin === "typ" && zielTyp ? zielTyp : "papierkorb"));
  }

  return (
    <Modal opened onClose={schliessen} title={`Typ „${typ.name}“ entfernen`} size="lg">
      <Stack>
        <Text>Zu diesem Typ gehören {anlagenText(anzahl)}. Was soll mit ihnen passieren?</Text>
        <Radio.Group value={wohin} onChange={setWohin}>
          <Stack gap="sm">
            {passende.length > 0 && <Radio value="typ" label="In einen anderen Typ verschieben" />}
            <Radio value="papierkorb" label="Mit in den Papierkorb legen" />
          </Stack>
        </Radio.Group>
        {wohin === "typ" && (
          <Select
            label="In diesen Typ"
            description="Zur Auswahl stehen nur Typen mit derselben Eingabeart."
            data={passende.map((t) => ({ value: String(t.id), label: `${klassenName(t.klasse_id)} › ${t.name}` }))}
            value={ziel}
            onChange={setZiel}
            allowDeselect={false}
          />
        )}
        {wohin === "typ" && zielTyp && (
          <SeitenWechsel von={daten.klassen.find((k) => k.id === typ.klasse_id)} nach={daten.klassen.find((k) => k.id === zielTyp.klasse_id)} />
        )}
        {wohin === "typ" && ohneGegenstueck.length > 0 && (
          <Alert color="orange">
            Der Typ „{zielTyp?.name}“ hat kein passendes Feld für {ohneGegenstueck.map((f) => `„${f.name}“`).join(", ")}. Diese Angaben
            bleiben gespeichert, sind bei den verschobenen Anlagen aber nicht mehr zu sehen. Leg vorher ein gleichnamiges Feld mit
            derselben Art beim Ziel-Typ an, dann wandern sie mit.
          </Alert>
        )}
        {passende.length === 0 && (
          <Text>Es gibt keinen anderen Typ mit der Eingabeart „{EINGABEART_NAMEN[typ.eingabeart]}“. Die Anlagen kommen deshalb mit in den Papierkorb.</Text>
        )}
        <Text c="dimmed">Du kannst alles im Papierkorb wieder zurückholen.</Text>
        <Fuss fehler={fehler} laeuft={laeuft} ok={ok} okText="Entfernen" schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

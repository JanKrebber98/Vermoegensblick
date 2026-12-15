// Reiter „Meine Anlagen“ (KAN-55): alles auf einem Blatt wie auf der Skizze, umschaltbar nach Art oder
// nach Bank (KAN-63). Von hier aus: „Neue Anlage anlegen“ (KAN-27), „Bearbeiten“ (KAN-28) und im genauen
// Weg „Käufe und Verkäufe“ (KAN-30), „Verlauf“ je Anlage und Konto (KAN-177). Gerechnet wird in `lib/meineAnlagen.ts`.
import { createContext, type CSSProperties, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { Accordion, Badge, Box, Button, Group, Paper, SegmentedControl, Stack, Table, Text, Title } from "@mantine/core";
import { useVerlauf } from "../lib/daten/aenderungen";
import { kontoName } from "../lib/daten/konten";
import { type BlattDaten, blattDatenLaden, type Gliederung, gliederungLesen, gliederungMerken } from "../lib/daten/meineAnlagen";
import { fehlertext } from "../lib/db";
import type { Fachwort } from "../lib/fachwoerter";
import { feldWertAnzeigen } from "../lib/feldwerte";
import {
  type Block,
  blattBerechnen,
  type Familie,
  type FeldSpalte,
  faelligkeitStufe,
  type MeineAnlagenBlatt,
  type Summe,
  type Tabelle,
  type Veraenderung,
  type Zeile,
} from "../lib/meineAnlagen";
import { zeigeBetrag, zeigeDatum, zeigeProzent, zeigeZahl } from "../lib/rechnen/anzeige";
import type { Dezimal } from "../lib/rechnen/dezimal";
import { heuteIso } from "../lib/rechnen/eingabe";
import type { Auswahl } from "../lib/verlauf";
import { vergleichBerechnen, type VergleichZeile } from "../lib/vergleich";
import { grenzen, kurzName, verschieben } from "../lib/zeitraum";
import { useZeitraum, ZeitraumLeiste } from "../komponenten/Zeitraum";
import { Erklaerung } from "../komponenten/Erklaerung";
import { AnlageBearbeiten } from "./AnlageBearbeiten";
import { Buchungen } from "./Buchungen";
import { NeueAnlage } from "./NeueAnlage";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

type Ansicht = { art: "liste" } | { art: "neu" } | { art: "buchungen"; positionId: number } | { art: "bearbeiten"; positionId: number };

/** Was die Knöpfe einer Zeile öffnen. */
interface Aktionen {
  bearbeiten: (positionId: number) => void;
  buchungen: (positionId: number) => void;
  /** Verlaufskurve der Anlage oder des Kontos (KAN-177) */
  verlauf: (auswahl: Auswahl) => void;
}

interface Props {
  /** Gleich mit „Neue Anlage anlegen“ beginnen (aus der leeren Übersicht, KAN-173) */
  startNeu?: boolean;
  /** Zum Reiter „Verlauf“ mit dieser Kurve */
  verlaufZeigen: (auswahl: Auswahl) => void;
}

export function MeineAnlagen({ startNeu = false, verlaufZeigen }: Props) {
  const { stand } = useVerlauf();
  const [ansicht, setAnsicht] = useState<Ansicht>({ art: startNeu ? "neu" : "liste" });
  const [daten, setDaten] = useState<BlattDaten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [gliederung, setGliederung] = useState<Gliederung | null>(null);
  const heute = heuteIso();
  const [periode, setPeriode] = useZeitraum(heute);

  useEffect(() => {
    blattDatenLaden()
      .then((d) => {
        setDaten(d);
        setFehler(null);
      })
      .catch((e) => setFehler(fehlertext(e)));
  }, [stand]);

  // Das Blatt am Ende des gewählten Zeitraums (KAN-57); Blättern rechnet nur neu, lädt nicht neu
  const blatt = useMemo<MeineAnlagenBlatt | null>(
    () => (daten && periode ? blattBerechnen({ ...daten, heute, zeitraum: grenzen(periode, heute) }) : null),
    [daten, periode, heute],
  );
  // Derselbe Rechenweg für den Zeitraum davor: Vergleich „Wie lief 2026 im Vergleich zu 2025?“ (KAN-58)
  const vergleich = useMemo<VergleichZeile[] | null>(() => {
    if (!daten || !periode || !blatt) return null;
    const davor = blattBerechnen({ ...daten, heute, zeitraum: grenzen(verschieben(periode, -1), heute) });
    return vergleichBerechnen(blatt, davor, kontoName);
  }, [daten, periode, heute, blatt]);
  const fruehestes = useMemo(
    () => (daten ? ([...daten.anlagen.flatMap((a) => [...a.staende, ...a.buchungen].map((x) => x.datum))].sort()[0] ?? null) : null),
    [daten],
  );
  const g = periode ? grenzen(periode, heute) : null;
  const kontext: SpaltenKontext = {
    zeitraum: periode ? kurzName(periode) : "",
    mitErtraegen: blatt?.mitErtraegen ?? false,
    zinsenBis: g === null || g.laufend ? "heute" : zeigeDatum(g.stichtag),
  };

  useEffect(() => {
    gliederungLesen()
      .then(setGliederung)
      .catch(() => setGliederung("art"));
  }, []);

  const gliederungWaehlen = (g: Gliederung) => {
    setGliederung(g);
    // Nur eine Vorliebe: scheitert das Merken, bleibt die Wahl bis zum Neustart
    gliederungMerken(g).catch(() => {});
  };

  const zurListe = () => setAnsicht({ art: "liste" });
  if (ansicht.art === "buchungen") return <Buchungen positionId={ansicht.positionId} zurueck={zurListe} />;
  if (ansicht.art === "bearbeiten") return <AnlageBearbeiten positionId={ansicht.positionId} zurueck={zurListe} />;
  if (ansicht.art === "neu") {
    return (
      <Stack>
        <Title order={2}>Neue Anlage anlegen</Title>
        <NeueAnlage fertig={zurListe} />
      </Stack>
    );
  }

  const aktionen: Aktionen = {
    bearbeiten: (positionId) => setAnsicht({ art: "bearbeiten", positionId }),
    buchungen: (positionId) => setAnsicht({ art: "buchungen", positionId }),
    verlauf: verlaufZeigen,
  };
  // Leer heißt: gar keine Anlage angelegt; ein früherer Zeitraum ohne Anlagen ist nicht „leer“
  const leer = daten !== null && daten.anlagen.length === 0;

  return (
    <Stack gap="lg">
      <Group justify="space-between">
        <Title order={2}>Meine Anlagen</Title>
        <Group>
          {!leer && gliederung && (
            <SegmentedControl
              size="md"
              value={gliederung}
              onChange={(v) => gliederungWaehlen(v as Gliederung)}
              data={[
                { value: "art", label: "Nach Art" },
                { value: "bank", label: "Nach Bank" },
              ]}
              aria-label="Anlagen gliedern"
            />
          )}
          <Button size="md" onClick={() => setAnsicht({ art: "neu" })}>
            Neue Anlage anlegen
          </Button>
        </Group>
      </Group>

      {!leer && periode && <ZeitraumLeiste periode={periode} setPeriode={setPeriode} heute={heute} fruehestes={fruehestes} />}

      {fehler && <Fehlermeldung>Deine Anlagen ließen sich nicht laden: {fehler}</Fehlermeldung>}
      {leer && <Text size="lg">Du hast noch keine Anlagen angelegt.</Text>}
      {!leer && blatt && blatt.konten.length === 0 && <Text size="lg">In diesem Zeitraum gab es noch keine Anlagen.</Text>}

      <Spalten.Provider value={kontext}>

      {blatt && gliederung === "art" && (
        <>
          {blatt.bloecke.map((b) => (
            <BlockAnzeige key={b.klasse.id} block={b} aktionen={aktionen} />
          ))}
          {blatt.konten.length > 0 && <GesamtAnzeige blatt={blatt} />}
          {blatt.schulden.length > 0 && (
            <>
              <Title order={3}>Schulden</Title>
              {blatt.schulden.map((b) => (
                <BlockAnzeige key={b.klasse.id} block={b} aktionen={aktionen} />
              ))}
            </>
          )}
        </>
      )}

      {blatt && gliederung === "bank" && blatt.konten.length > 0 && (
        <>
          <Accordion multiple variant="separated" chevronPosition="left">
            {blatt.konten.map((k) => (
              <Accordion.Item key={k.konto.id} value={String(k.konto.id)}>
                <Accordion.Control>
                  <Group justify="space-between" wrap="wrap" gap="xs">
                    <Box>
                      <Text fw={700} size="lg">
                        {kontoName(k.konto)}
                      </Text>
                      <Text c="dimmed">{k.anzahlJeTyp.map((x) => `${x.typ.name} (${x.anzahl})`).join(", ")}</Text>
                    </Box>
                    <Text fw={700} size="lg">
                      {zeigeBetrag(k.nettoCent)}
                    </Text>
                  </Group>
                </Accordion.Control>
                <Accordion.Panel>
                  <Stack>
                    <Group>
                      <Button variant="default" onClick={() => aktionen.verlauf({ art: "konto", kontoId: k.konto.id })}>
                        Verlauf dieses Kontos
                      </Button>
                    </Group>
                    {k.bloecke.map((b) => (
                      <BlockAnzeige key={b.klasse.id} block={b} aktionen={aktionen} klein />
                    ))}
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
            ))}
          </Accordion>
          <GesamtAnzeige blatt={blatt} />
        </>
      )}

      {vergleich && periode && blatt && blatt.konten.length > 0 && (
        <VergleichAnzeige zeilen={vergleich} jetzt={kurzName(periode)} davor={kurzName(verschieben(periode, -1))} laufend={grenzen(periode, heute).laufend} />
      )}

      {blatt && blatt.beendet.length > 0 && <BeendetAnzeige blatt={blatt} aktionen={aktionen} />}
      </Spalten.Provider>
    </Stack>
  );
}

// ---------------------------------------------------------------- Bausteine

const nichtErfasst = (
  <Text span c="dimmed" size="sm">
    nicht erfasst
  </Text>
);

function Betrag({ cent }: { cent: number | null }) {
  return cent === null ? nichtErfasst : <>{zeigeBetrag(cent)}</>;
}

/** Gewinne grün mit „+“, Verluste rot mit „−“. */
function Gewinn({ cent, prozent }: { cent: number | null; prozent?: Dezimal | null }) {
  if (cent === null) return nichtErfasst;
  const farbe = cent > 0 ? "teal.9" : cent < 0 ? "red.9" : undefined;
  return (
    <Text span c={farbe} fw={cent === 0 ? undefined : 600} inherit>
      {prozent === undefined ? zeigeBetrag(cent, { vorzeichen: true }) : prozent === null ? "–" : zeigeProzent(prozent, { vorzeichen: true })}
    </Text>
  );
}

function Anteil({ anteil }: { anteil: Dezimal | null }) {
  return anteil === null ? <>–</> : <>{zeigeProzent(anteil)}</>;
}

function Datum({ iso }: { iso: string | null }) {
  return iso === null ? nichtErfasst : <>{zeigeDatum(iso)}</>;
}

/** Stückzahl, Nennwert oder Kurs mit Einheit. */
function Zahl({ wert, einheit, max = 6 }: { wert: Dezimal | null; einheit: string; max?: number }) {
  return wert === null ? nichtErfasst : <>{`${zeigeZahl(wert, { min: 2, max })} ${einheit}`}</>;
}

function Faelligkeit({ z }: { z: Zeile }) {
  const p = z.anlage.position;
  const stufe = faelligkeitStufe(z.tageBisFaellig);
  return (
    <Stack gap={2}>
      <Text span inherit style={{ whiteSpace: "nowrap" }}>
        {p.beginn ? zeigeDatum(p.beginn) : "?"} – {p.faellig_am ? zeigeDatum(p.faellig_am) : "?"}
      </Text>
      {stufe === "faellig" && (
        <Badge color="red.9" size="lg" tt="none">
          fällig
        </Badge>
      )}
      {stufe === "bald" && (
        <Badge color="yellow" variant="light" size="lg" tt="none">
          {z.tageBisFaellig === 1 ? "fällig in 1 Tag" : `fällig in ${z.tageBisFaellig} Tagen`}
        </Badge>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------- Spalten je Familie

interface SpalteDef {
  titel: string;
  /** Eindeutig je Tabelle; ohne: der Titel */
  schluessel?: string;
  wort?: Fachwort;
  /** Zahlen rechtsbündig */
  rechts?: boolean;
  zelle: (z: Zeile) => ReactNode;
  /** Inhalt in Summenzeilen; ohne: leer */
  summe?: (s: Summe) => ReactNode;
}

const BANK: SpalteDef = {
  titel: "Bank",
  zelle: (z) => (
    <Text span inherit style={{ whiteSpace: "nowrap" }}>
      {z.anlage.konto.bank}
    </Text>
  ),
};
const ANTEIL: SpalteDef = { titel: "Anteil", wort: "anteil", rechts: true, zelle: (z) => <Anteil anteil={z.anteil} />, summe: (s) => <Anteil anteil={s.anteil} /> };
const STAND: SpalteDef = { titel: "Stand vom", zelle: (z) => <Datum iso={z.standVom} /> };
const SEIT_PFLEGE: SpalteDef = {
  titel: "Seit letzter Aktualisierung",
  rechts: true,
  zelle: (z) => (z.seitPflegeCent === null ? <>–</> : <Gewinn cent={z.seitPflegeCent} />),
  summe: (s) => (s.seitPflegeCent === null ? null : <Gewinn cent={s.seitPflegeCent} />),
};
const BETRAG: SpalteDef = { titel: "Betrag", rechts: true, zelle: (z) => <Betrag cent={z.wertCent} />, summe: (s) => zeigeBetrag(s.wertCent) };
const ZINS: SpalteDef = { titel: "Zins", rechts: true, zelle: (z) => (z.zinssatz === null ? nichtErfasst : zeigeProzent(z.zinssatz, { stellen: 2 })) };

const einheit = (z: Zeile) => (z.anlage.position.waehrung === "EUR" ? "€" : z.anlage.position.waehrung);
const istAnleihe = (z: Zeile) => z.anlage.typ.eingabeart === "nennwert_kurs_prozent";

/** Spalten nach dem Namen (und der Bank, die nur „nach Art“ dazukommt). */
const SPALTEN: Record<Familie, SpalteDef[]> = {
  wertpapier: [
    { titel: "Stück", wort: "stueckzahl", rechts: true, zelle: (z) => (z.stueck === null ? nichtErfasst : istAnleihe(z) ? <Zahl wert={z.stueck} einheit={einheit(z)} /> : zeigeZahl(z.stueck, { max: 6 })) },
    { titel: "Kaufkurs", wort: "kaufkurs", rechts: true, zelle: (z) => <Zahl wert={z.kaufkurs} einheit={istAnleihe(z) ? "%" : "€"} max={4} /> },
    { titel: "Kurs", wort: "kurs", rechts: true, zelle: (z) => <Zahl wert={z.kurs} einheit={istAnleihe(z) ? "%" : einheit(z)} /> },
    { titel: "Einstand", wort: "einstand", rechts: true, zelle: (z) => <Betrag cent={z.einstandCent} />, summe: (s) => <Betrag cent={s.einstandCent} /> },
    { titel: "Wert", rechts: true, zelle: (z) => <Betrag cent={z.wertCent} />, summe: (s) => zeigeBetrag(s.wertCent) },
    { titel: "Seit Kauf", wort: "gewinn", rechts: true, zelle: (z) => <Gewinn cent={z.veraenderung?.cent ?? null} />, summe: (s) => <Gewinn cent={s.veraenderung?.cent ?? null} /> },
    { titel: "in %", rechts: true, zelle: (z) => <Prozent v={z.veraenderung} />, summe: (s) => <Prozent v={s.veraenderung} /> },
    SEIT_PFLEGE,
    ANTEIL,
    STAND,
  ],
  festgeld: [
    { titel: "Laufzeit", wort: "faelligkeit", zelle: (z) => <Faelligkeit z={z} /> },
    BETRAG,
    ZINS,
    { titel: "Zinsen bis Fälligkeit", rechts: true, zelle: (z) => <Betrag cent={z.zinsenBisFaelligkeitCent} />, summe: (s) => <Betrag cent={s.zinsenBisFaelligkeitCent} /> },
    { titel: "Endbetrag", wort: "endbetrag", rechts: true, zelle: (z) => <Betrag cent={z.endbetragCent} />, summe: (s) => <Betrag cent={s.endbetragCent} /> },
    ANTEIL,
    STAND,
  ],
  tagesgeld: [BETRAG, ZINS, { titel: "Zinsen pro Jahr", rechts: true, zelle: (z) => <Betrag cent={z.zinsenProJahrCent} />, summe: (s) => <Betrag cent={s.zinsenProJahrCent} /> }, SEIT_PFLEGE, ANTEIL, STAND],
  betrag: [BETRAG, ANTEIL, STAND],
};

function Prozent({ v }: { v: Veraenderung | null }) {
  if (v === null) return nichtErfasst;
  return <Gewinn cent={v.cent} prozent={v.prozent} />;
}

/** Eigenes Feld als Spalte (KAN-64): leer bei Anlagen ohne dieses Feld, „nicht erfasst“ ohne Wert. */
function feldSpalte(f: FeldSpalte, i: number): SpalteDef {
  return {
    titel: f.name,
    schluessel: `feld-${i}`,
    rechts: f.feldart === "zahl" || f.feldart === "betrag" || f.feldart === "prozent",
    zelle: (z) => {
      const feldId = f.feldJeTyp.get(z.anlage.typ.id);
      if (feldId === undefined) return null;
      const wert = z.felder.get(feldId) ?? null;
      return wert === null || wert === "" ? nichtErfasst : feldWertAnzeigen(f.feldart, wert);
    },
  };
}

/** Was die Spalten vom gewählten Zeitraum wissen müssen (KAN-57). */
interface SpaltenKontext {
  /** „2026“ bzw. „Dez. 2026“ */
  zeitraum: string;
  /** Spalte „Erträge“ nur, wenn Erträge erfasst sind (KAN-181) */
  mitErtraegen: boolean;
  /** Festgeld: Zinsen bis „heute“ bzw. bis zum Stichtag eines früheren Zeitraums (KAN-60) */
  zinsenBis: string;
}
const Spalten = createContext<SpaltenKontext>({ zeitraum: "", mitErtraegen: false, zinsenBis: "heute" });

/** Veränderung im Zeitraum und Erträge, vor dem Anteil; Festgeld ohne Veränderung (sein Betrag bleibt gleich). */
function zeitraumSpalten(familie: Familie, k: SpaltenKontext): SpalteDef[] {
  const spalten: SpalteDef[] = [];
  if (familie !== "festgeld") {
    spalten.push(
      {
        titel: `Veränderung ${k.zeitraum}`,
        schluessel: "zeitraum",
        wort: "veraenderung",
        rechts: true,
        zelle: (z) => <Gewinn cent={z.zeitraum?.cent ?? null} />,
        summe: (s) => <Gewinn cent={s.zeitraum?.cent ?? null} />,
      },
      { titel: "in %", schluessel: "zeitraum-prozent", rechts: true, zelle: (z) => <Prozent v={z.zeitraum} />, summe: (s) => <Prozent v={s.zeitraum} /> },
    );
  }
  if (k.mitErtraegen) {
    spalten.push({ titel: `Erträge ${k.zeitraum}`, schluessel: "ertraege", rechts: true, zelle: (z) => zeigeBetrag(z.ertraegeCent), summe: (s) => zeigeBetrag(s.ertraegeCent) });
  }
  return spalten;
}

/** Spalten einer Tabelle: Bank (nur „nach Art“), die der Familie mit Zeitraum-Spalten vor dem Anteil, dann eigene Felder. */
function spaltenFuer(tabelle: Tabelle, mitBank: boolean, k: SpaltenKontext): SpalteDef[] {
  let grund = SPALTEN[tabelle.familie];
  // Festgeld: aufgelaufene Zinsen gleich nach dem Zins, vor den Zinsen bis Fälligkeit (KAN-60)
  if (tabelle.familie === "festgeld") {
    const nachZins = grund.indexOf(ZINS) + 1;
    const bisher: SpalteDef = {
      titel: `Zinsen bis ${k.zinsenBis}`,
      schluessel: "zinsen-bisher",
      wort: "aufgelaufeneZinsen",
      rechts: true,
      zelle: (z) => <Betrag cent={z.zinsenBisherCent} />,
      summe: (s) => <Betrag cent={s.zinsenBisherCent} />,
    };
    grund = [...grund.slice(0, nachZins), bisher, ...grund.slice(nachZins)];
  }
  const i = grund.indexOf(ANTEIL);
  return [...(mitBank ? [BANK] : []), ...grund.slice(0, i), ...zeitraumSpalten(tabelle.familie, k), ...grund.slice(i), ...tabelle.felder.map(feldSpalte)];
}

// ---------------------------------------------------------------- Tabellen und Blöcke

/**
 * Die Namensspalte bleibt beim seitlichen Blättern stehen, damit man immer sieht, zu welcher Anlage
 * eine Zahl gehört; die Knöpfe stehen darunter und sind so ohne Blättern erreichbar.
 */
const FEST: CSSProperties = {
  position: "sticky",
  left: 0,
  zIndex: 1,
  background: "var(--mantine-color-body)",
  minWidth: "12rem",
  boxShadow: "inset -1px 0 0 var(--mantine-color-gray-3)",
};

function TabelleAnzeige({ tabelle, aktionen, mitTypSummen, mitBank }: { tabelle: Tabelle; aktionen: Aktionen; mitTypSummen: boolean; mitBank: boolean }) {
  const spalten = spaltenFuer(tabelle, mitBank, useContext(Spalten));
  const ausrichtung = (s: SpalteDef) => (s.rechts ? "right" : undefined);
  const schluessel = (s: SpalteDef) => s.schluessel ?? s.titel;

  return (
    // Scrollbalken immer sichtbar: so sieht man, dass rechts noch Spalten folgen
    <Table.ScrollContainer minWidth={0} scrollAreaProps={{ type: "always", offsetScrollbars: "x" }}>
      <Table fz="md" verticalSpacing="xs">
        <Table.Thead>
          <Table.Tr>
            <Table.Th style={FEST}>Name</Table.Th>
            {spalten.map((s) => (
              <Table.Th key={schluessel(s)} ta={ausrichtung(s)} style={{ whiteSpace: "nowrap" }}>
                {s.titel} {s.wort && <Erklaerung wort={s.wort} />}
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {tabelle.gruppen.map((g) => [
            <Table.Tr key={`kopf-${g.typ.id}`}>
              <Table.Td style={{ ...FEST, background: "var(--mantine-color-gray-1)" }}>
                <Text fw={700}>
                  {g.typ.name} ({g.summe.anzahl})
                </Text>
              </Table.Td>
              <Table.Td colSpan={spalten.length} bg="var(--mantine-color-gray-1)" />
            </Table.Tr>,
            ...g.zeilen.map((z) => (
              <Table.Tr key={z.anlage.position.id}>
                <Table.Td style={FEST}>
                  <Text fw={600} inherit>
                    {z.anlage.position.name}
                  </Text>
                  <Group gap={4} mt={4}>
                    <Button variant="default" size="compact-md" onClick={() => aktionen.bearbeiten(z.anlage.position.id)}>
                      Bearbeiten
                    </Button>
                    <Button variant="default" size="compact-md" onClick={() => aktionen.verlauf({ art: "position", positionId: z.anlage.position.id })}>
                      Verlauf
                    </Button>
                    {z.anlage.position.erfassung === "genau" && (
                      <Button variant="default" size="compact-md" onClick={() => aktionen.buchungen(z.anlage.position.id)}>
                        Käufe und Verkäufe
                      </Button>
                    )}
                  </Group>
                </Table.Td>
                {spalten.map((s) => (
                  <Table.Td key={schluessel(s)} ta={ausrichtung(s)} style={s.rechts ? { whiteSpace: "nowrap" } : undefined}>
                    {s.zelle(z)}
                  </Table.Td>
                ))}
              </Table.Tr>
            )),
            mitTypSummen && <SummenZeile key={`summe-${g.typ.id}`} titel={`Summe ${g.typ.name}`} summe={g.summe} spalten={spalten} />,
          ])}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

function SummenZeile({ titel, summe, spalten }: { titel: string; summe: Summe; spalten: SpalteDef[] }) {
  const linie = "2px solid var(--mantine-color-gray-5)";
  return (
    <Table.Tr>
      <Table.Td fw={700} style={{ ...FEST, borderTop: linie }}>
        {titel}
      </Table.Td>
      {spalten.map((s) => (
        <Table.Td key={s.schluessel ?? s.titel} ta={s.rechts ? "right" : undefined} fw={700} style={{ whiteSpace: "nowrap", borderTop: linie }}>
          {s.summe ? s.summe(summe) : null}
        </Table.Td>
      ))}
    </Table.Tr>
  );
}

function BlockAnzeige({ block, aktionen, klein = false }: { block: Block; aktionen: Aktionen; klein?: boolean }) {
  const { zeitraum: zeitraumName, zinsenBis } = useContext(Spalten);
  const gruppen = block.tabellen.reduce((n, t) => n + t.gruppen.length, 0);
  const s = block.summe;
  return (
    <Paper withBorder p={klein ? "sm" : "lg"} style={{ borderLeft: `0.5rem solid ${block.klasse.farbe}` }}>
      <Group justify="space-between" mb="sm" wrap="wrap">
        <Title order={klein ? 4 : 3}>{block.klasse.name}</Title>
        <Text fw={700} size="lg">
          {zeigeBetrag(s.wertCent)}
        </Text>
      </Group>
      <Stack gap="md">
        {block.tabellen.map((t) => (
          <TabelleAnzeige key={t.familie} tabelle={t} aktionen={aktionen} mitTypSummen={gruppen > 1} mitBank={!klein} />
        ))}
      </Stack>
      <Text mt="sm" fw={700}>
        Summe {block.klasse.name}: {s.einstandCent !== null && <>{zeigeBetrag(s.einstandCent)} → </>}
        {zeigeBetrag(s.wertCent)}
        {s.veraenderung !== null && (
          <>
            {", "}
            <Gewinn cent={s.veraenderung.cent} />
            {s.veraenderung.prozent !== null && (
              <>
                {" ("}
                <Gewinn cent={s.veraenderung.cent} prozent={s.veraenderung.prozent} />)
              </>
            )}
          </>
        )}
        {s.anteil !== null && <>, {zeigeProzent(s.anteil)} deines Vermögens</>}
      </Text>
      {s.zeitraum !== null && (
        <Text fw={700}>
          Veränderung {zeitraumName}: <Gewinn cent={s.zeitraum.cent} />
          {s.zeitraum.prozent !== null && (
            <>
              {" ("}
              <Gewinn cent={s.zeitraum.cent} prozent={s.zeitraum.prozent} />)
            </>
          )}
        </Text>
      )}
      {s.zinsenBisFaelligkeitCent !== null && (
        <Text fw={700}>
          Zinsen Festgeld: bis {zinsenBis} {zeigeBetrag(s.zinsenBisherCent ?? 0)}, bis Fälligkeit {zeigeBetrag(s.zinsenBisFaelligkeitCent)}, Endbetrag{" "}
          {zeigeBetrag(s.endbetragCent ?? 0)}
        </Text>
      )}
      {s.zinsenProJahrCent !== null && <Text fw={700}>Zinsen Tagesgeld pro Jahr: {zeigeBetrag(s.zinsenProJahrCent)}</Text>}
      <OhneWert anzahl={s.ohneWert} />
    </Paper>
  );
}

function OhneWert({ anzahl }: { anzahl: number }) {
  if (anzahl === 0) return null;
  return (
    <Text c="dimmed" mt={4}>
      {anzahl === 1 ? "Eine Anlage fehlt" : `${anzahl} Anlagen fehlen`} in der Summe, weil eine Angabe fehlt.
    </Text>
  );
}

function GesamtAnzeige({ blatt }: { blatt: MeineAnlagenBlatt }) {
  const g = blatt.gesamt;
  const k = useContext(Spalten);
  return (
    <Paper withBorder p="lg" bg="var(--mantine-color-gray-0)">
      <Title order={3} mb="xs">
        Gesamt
      </Title>
      <Text size="lg">
        {g.einstandCent !== null && (
          <>
            Einstand {zeigeBetrag(g.einstandCent)} <Erklaerung wort="einstand" /> →{" "}
          </>
        )}
        Wert{" "}
        <Text span fw={700} inherit>
          {zeigeBetrag(g.wertCent)}
        </Text>
      </Text>
      {g.veraenderung !== null && (
        <Text size="lg">
          Seit Kauf: <Gewinn cent={g.veraenderung.cent} />
          {g.veraenderung.prozent !== null && (
            <>
              {" ("}
              <Gewinn cent={g.veraenderung.cent} prozent={g.veraenderung.prozent} />)
            </>
          )}{" "}
          <Erklaerung wort="gewinn" />
        </Text>
      )}
      {g.zeitraum !== null && (
        <Text size="lg">
          Veränderung {k.zeitraum}: <Gewinn cent={g.zeitraum.cent} />
          {g.zeitraum.prozent !== null && (
            <>
              {" ("}
              <Gewinn cent={g.zeitraum.cent} prozent={g.zeitraum.prozent} />)
            </>
          )}{" "}
          <Erklaerung wort="veraenderung" />
        </Text>
      )}
      {k.mitErtraegen && <Text size="lg">Erträge {k.zeitraum}: {zeigeBetrag(g.ertraegeCent)}</Text>}
      {blatt.schuldenCent > 0 && (
        <>
          <Text size="lg">Schulden: {zeigeBetrag(-blatt.schuldenCent)}</Text>
          <Text size="lg" fw={700}>
            Nettovermögen: {zeigeBetrag(blatt.nettoCent)} <Erklaerung wort="nettovermoegen" />
          </Text>
        </>
      )}
      <OhneWert anzahl={g.ohneWert} />
    </Paper>
  );
}

/** Gegenüberstellung mit dem Zeitraum davor (KAN-58), je Zelle Veränderung in € und %. */
function VergleichAnzeige({ zeilen, jetzt, davor, laufend }: { zeilen: VergleichZeile[]; jetzt: string; davor: string; laufend: boolean }) {
  const zelle = (v: VergleichZeile["jetzt"]) =>
    v === null ? (
      nichtErfasst
    ) : (
      <>
        <span style={{ whiteSpace: "nowrap" }}>
          <Gewinn cent={v.cent} />
        </span>
        {v.prozent !== null && (
          <>
            {" "}
            <span style={{ whiteSpace: "nowrap" }}>
              (<Gewinn cent={v.cent} prozent={v.prozent} />)
            </span>
          </>
        )}
      </>
    );
  const abschnitt = (titel: string, art: VergleichZeile["art"]) => {
    const z = zeilen.filter((x) => x.art === art);
    if (z.length === 0) return null;
    return [
      <Table.Tr key={`kopf-${art}`}>
        <Table.Td colSpan={3} pt="md">
          <Text fw={700}>{titel}</Text>
        </Table.Td>
      </Table.Tr>,
      ...z.map((x) => (
        <Table.Tr key={`${art}-${x.id}`}>
          <Table.Td>{x.name}</Table.Td>
          <Table.Td ta="right">{zelle(x.jetzt)}</Table.Td>
          <Table.Td ta="right">{zelle(x.davor)}</Table.Td>
        </Table.Tr>
      )),
    ];
  };
  const gesamt = zeilen.find((x) => x.art === "gesamt")!;
  return (
    <Paper withBorder p="lg">
      <Title order={3} mb={4}>
        Wie lief {jetzt} im Vergleich zu {davor}?
      </Title>
      <Text c="dimmed">
        Veränderung im Zeitraum, Ein- und Auszahlungen herausgerechnet <Erklaerung wort="veraenderung" />
      </Text>
      {laufend && <Text c="dimmed">{jetzt} läuft noch: gezählt bis heute.</Text>}
      <Box mb="sm" />
      <Table.ScrollContainer minWidth={300} scrollAreaProps={{ type: "always", offsetScrollbars: "x" }}>
        <Table fz="md" verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th />
              <Table.Th ta="right">{jetzt}</Table.Th>
              <Table.Th ta="right">{davor}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            <Table.Tr>
              <Table.Td fw={700}>Gesamt</Table.Td>
              <Table.Td ta="right" fw={700}>{zelle(gesamt.jetzt)}</Table.Td>
              <Table.Td ta="right" fw={700}>{zelle(gesamt.davor)}</Table.Td>
            </Table.Tr>
            {abschnitt("Je Art", "klasse")}
            {abschnitt("Je Bank", "konto")}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Paper>
  );
}

function BeendetAnzeige({ blatt, aktionen }: { blatt: MeineAnlagenBlatt; aktionen: Aktionen }) {
  return (
    <Accordion variant="contained" chevronPosition="left">
      <Accordion.Item value="beendet">
        <Accordion.Control>
          <Text fw={600}>Beendete Anlagen ({blatt.beendet.length})</Text>
        </Accordion.Control>
        <Accordion.Panel>
          <Table fz="md">
            <Table.Tbody>
              {blatt.beendet.map((a) => (
                <Table.Tr key={a.position.id}>
                  <Table.Td>{a.position.name}</Table.Td>
                  <Table.Td>{a.typ.name}</Table.Td>
                  <Table.Td>{a.konto.bank}</Table.Td>
                  <Table.Td>beendet am {zeigeDatum(a.position.beendet_am!)}</Table.Td>
                  <Table.Td>
                    <Group gap="xs" justify="flex-end" wrap="nowrap">
                      {a.position.erfassung === "genau" && (
                        <Button variant="light" onClick={() => aktionen.buchungen(a.position.id)}>
                          Käufe und Verkäufe
                        </Button>
                      )}
                      <Button variant="default" onClick={() => aktionen.bearbeiten(a.position.id)}>
                        Bearbeiten
                      </Button>
                      <Button variant="default" onClick={() => aktionen.verlauf({ art: "position", positionId: a.position.id })}>
                        Verlauf
                      </Button>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}

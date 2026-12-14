// Reiter „Verlauf“ (KAN-56): Kurve für das Gesamtvermögen, ein Konto oder eine Anlage, ein Punkt je
// Jahr oder Monat. Gerechnet wird in `lib/verlauf.ts`.
import { useEffect, useMemo, useState } from "react";
import { LineChart } from "@mantine/charts";
import { Alert, Group, Paper, SegmentedControl, Select, Stack, Table, Text, Title } from "@mantine/core";
import { useVerlauf } from "../lib/daten/aenderungen";
import { kontoName } from "../lib/daten/konten";
import { rasterLesen, rasterMerken, verlaufLaden } from "../lib/daten/verlauf";
import { fehlertext } from "../lib/db";
import { zeigeBetrag, zeigeDatum, zeigeZahl } from "../lib/rechnen/anzeige";
import { heuteIso } from "../lib/rechnen/eingabe";
import { type Auswahl, auswahlAusText, auswahlText, type Punkt, type Raster, verlaufBerechnen, type VerlaufAnlage } from "../lib/verlauf";

interface Props {
  /** Womit der Reiter beginnt, z. B. nach „Verlauf“ in „Meine Anlagen“ (KAN-177) */
  start?: Auswahl;
  /** Grundschrift in px: die Y-Achse wird mit der Schrift breiter (KAN-175) */
  schriftPx: number;
}

/** Ganze Euro für die Achse: „220.000 €“. */
const achsenText = (euro: number) => `${zeigeZahl(String(Math.round(euro)), { max: 0 })} €`;

/**
 * Breite der Y-Achse in px: so breit wie die längste Beschriftung in der Diagrammschrift (sm, siehe
 * app.css), sonst schneidet Recharts bei großer Schrift vorne ab (aus „220.000 €“ wird „0.000 €“).
 * Gemessen an einer Zahl mit einer Stelle mehr, weil die Achse über den größten Wert hinausgeht.
 */
function achsenBreite(punkte: readonly Punkt[], schriftPx: number): number {
  const groesster = Math.max(1, ...punkte.map((p) => Math.abs(p.cent / 100)));
  const stellen = String(Math.round(groesster * 1.25)).length;
  const muster = (punkte.some((p) => p.cent < 0) ? "−" : "") + achsenText(Number("8".repeat(stellen)));
  const ctx = document.createElement("canvas").getContext("2d");
  const px = schriftPx * 0.875;
  if (!ctx) return Math.ceil(muster.length * px * 0.7 + px * 2);
  ctx.font = `${px}px ${getComputedStyle(document.body).fontFamily}`;
  return Math.ceil(ctx.measureText(muster).width) + Math.ceil(px * 2);
}

export function Verlauf({ start, schriftPx }: Props) {
  const { stand } = useVerlauf();
  const [anlagen, setAnlagen] = useState<VerlaufAnlage[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [auswahl, setAuswahl] = useState<Auswahl>(start ?? { art: "gesamt" });
  const [raster, setRaster] = useState<Raster | null>(null);
  const heute = heuteIso();

  useEffect(() => {
    verlaufLaden()
      .then((a) => {
        setAnlagen(a);
        setFehler(null);
      })
      .catch((e) => setFehler(fehlertext(e)));
  }, [stand]);

  useEffect(() => {
    rasterLesen()
      .then(setRaster)
      .catch(() => setRaster("jahr"));
  }, []);

  const rasterWaehlen = (r: Raster) => {
    setRaster(r);
    // Nur eine Vorliebe: scheitert das Merken, gilt die Wahl bis zum Neustart
    rasterMerken(r).catch(() => {});
  };

  const auswahlListe = useMemo(() => {
    if (!anlagen) return [];
    const konten = new Map(anlagen.map((a) => [a.daten.konto.id, a.daten.konto]));
    return [
      { group: "Alles", items: [{ value: "gesamt", label: "Gesamtvermögen" }] },
      { group: "Konten", items: [...konten.values()].map((k) => ({ value: auswahlText({ art: "konto", kontoId: k.id }), label: kontoName(k) })) },
      {
        group: "Anlagen",
        items: anlagen.map(({ daten: d }) => ({
          value: auswahlText({ art: "position", positionId: d.position.id }),
          label: `${d.position.name} (${d.konto.bank}${d.position.beendet_am ? ", beendet" : ""})`,
        })),
      },
    ];
  }, [anlagen]);

  const punkte = useMemo(() => (anlagen && raster ? verlaufBerechnen(anlagen, auswahl, raster, heute) : null), [anlagen, auswahl, raster, heute]);
  const titel = auswahlListe.flatMap((g) => g.items).find((i) => i.value === auswahlText(auswahl))?.label ?? "Gesamtvermögen";

  if (fehler) return <Alert color="red">Der Verlauf ließ sich nicht laden: {fehler}</Alert>;
  if (!anlagen || !raster || !punkte) return null;

  const daten = punkte.map((p) => ({ ...p, wert: p.cent / 100 }));

  return (
    <Stack gap="lg">
      <Title order={2}>Verlauf</Title>
      <Group align="flex-end" wrap="wrap">
        <Select
          label="Was möchtest du sehen?"
          size="md"
          data={auswahlListe}
          value={auswahlText(auswahl)}
          onChange={(v) => v && setAuswahl(auswahlAusText(v))}
          allowDeselect={false}
          searchable
          nothingFoundMessage="Nichts gefunden"
          style={{ flex: "1 1 20rem", maxWidth: "36rem" }}
        />
        <SegmentedControl
          size="md"
          value={raster}
          onChange={(v) => rasterWaehlen(v as Raster)}
          data={[
            { value: "jahr", label: "Je Jahr" },
            { value: "monat", label: "Je Monat" },
          ]}
          aria-label="Ein Punkt je Jahr oder je Monat"
        />
      </Group>

      {punkte.length === 0 ? (
        <Paper withBorder p="lg">
          <Text size="lg">Für „{titel}“ gibt es noch keine Werte. Sobald du Werte einträgst, entsteht hier die Kurve.</Text>
        </Paper>
      ) : (
        <>
          <Paper withBorder p="lg">
            <Title order={3} mb="md">
              {titel}
            </Title>
            <LineChart
              h={360}
              data={daten}
              dataKey="name"
              series={[{ name: "wert", label: "Wert", color: "indigo.7" }]}
              curveType="linear"
              withDots
              dotProps={{ r: 5 }}
              activeDotProps={{ r: 7 }}
              strokeWidth={3}
              valueFormatter={achsenText}
              yAxisProps={{ width: achsenBreite(punkte, schriftPx) }}
              tooltipProps={{
                content: ({ payload }) => {
                  const p = payload?.[0]?.payload as (Punkt & { wert: number }) | undefined;
                  return p ? <PunktInfo p={p} /> : null;
                },
              }}
              aria-label={`Verlauf von ${titel}`}
            />
          </Paper>

          <Paper withBorder p="lg">
            <Table fz="md" verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{raster === "jahr" ? "Jahr" : "Monat"}</Table.Th>
                  <Table.Th>Stichtag</Table.Th>
                  <Table.Th ta="right">Wert</Table.Th>
                  <Table.Th>Hinweis</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {[...punkte].reverse().map((p) => (
                  <Table.Tr key={p.anfang}>
                    <Table.Td fw={600}>{p.name}</Table.Td>
                    <Table.Td>{p.laufend ? `heute, ${zeigeDatum(p.stichtag)}` : zeigeDatum(p.stichtag)}</Table.Td>
                    <Table.Td ta="right" style={{ whiteSpace: "nowrap" }}>
                      {zeigeBetrag(p.cent)}
                    </Table.Td>
                    <Table.Td>
                      <Hinweis p={p} />
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Paper>
        </>
      )}
    </Stack>
  );
}

function Hinweis({ p }: { p: Punkt }) {
  return (
    <Stack gap={0}>
      {p.standVom && <Text inherit>Stand vom {zeigeDatum(p.standVom)}</Text>}
      {p.ohneWert > 0 && (
        <Text inherit c="dimmed">
          {p.ohneWert === 1 ? "Eine Anlage fehlt" : `${p.ohneWert} Anlagen fehlen`}, weil eine Angabe fehlt.
        </Text>
      )}
    </Stack>
  );
}

/** Tooltip: Zeitraum, Wert und bei Lücken „Stand vom …“ (KAN-176). */
function PunktInfo({ p }: { p: Punkt }) {
  return (
    <Paper withBorder shadow="md" p="sm">
      <Text fw={700}>{p.name}</Text>
      <Text>{zeigeBetrag(p.cent)}</Text>
      <Text c="dimmed">{p.laufend ? `heute, ${zeigeDatum(p.stichtag)}` : `am ${zeigeDatum(p.stichtag)}`}</Text>
      <Hinweis p={p} />
    </Paper>
  );
}

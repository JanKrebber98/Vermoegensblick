// Zeitraumleiste für Auswertungen (KAN-57): Jahr | Monat, Pfeile zum Blättern, „Zurück zu heute“.
// Jahr/Monat wird gemerkt (gemeinsam mit dem Verlauf), der gewählte Zeitraum nicht: beim Öffnen gilt
// immer das laufende Jahr bzw. der aktuelle Monat.
import { useEffect, useState } from "react";
import { Button, Group, SegmentedControl, Text } from "@mantine/core";
import { rasterLesen, rasterMerken } from "../lib/daten/zeitraum";
import { zeigeDatum } from "../lib/rechnen/anzeige";
import { aktuellePeriode, grenzen, langName, type Periode, type Raster, vergleichen, verschieben } from "../lib/zeitraum";

/** Gewählter Zeitraum; `null`, bis die gemerkte Wahl Jahr/Monat gelesen ist. */
export function useZeitraum(heute: string): [Periode | null, (p: Periode) => void] {
  const [periode, setPeriode] = useState<Periode | null>(null);
  useEffect(() => {
    rasterLesen()
      .then((r) => setPeriode(aktuellePeriode(r, heute)))
      .catch(() => setPeriode(aktuellePeriode("jahr", heute)));
  }, [heute]);
  return [periode, setPeriode];
}

interface Props {
  periode: Periode;
  setPeriode: (p: Periode) => void;
  heute: string;
  /** Tag des ältesten Eintrags: weiter zurück blättern ergibt nichts */
  fruehestes: string | null;
}

export function ZeitraumLeiste({ periode, setPeriode, heute, fruehestes }: Props) {
  const jetzt = aktuellePeriode(periode.raster, heute);
  const g = grenzen(periode, heute);
  const amAnfang = fruehestes === null || vergleichen(periode, aktuellePeriode(periode.raster, fruehestes)) <= 0;
  const amEnde = vergleichen(periode, jetzt) >= 0;

  const rasterWaehlen = (r: Raster) => {
    rasterMerken(r);
    setPeriode(aktuellePeriode(r, heute));
  };

  return (
    <Group gap="sm" wrap="wrap">
      <SegmentedControl
        size="md"
        value={periode.raster}
        onChange={(v) => rasterWaehlen(v as Raster)}
        data={[
          { value: "jahr", label: "Jahr" },
          { value: "monat", label: "Monat" },
        ]}
        aria-label="Zeitraum: Jahr oder Monat"
      />
      <Group gap={4} wrap="nowrap">
        <Button className="zeitraum-pfeil" variant="default" size="md" px="sm" disabled={amAnfang} onClick={() => setPeriode(verschieben(periode, -1))} aria-label={periode.raster === "jahr" ? "Jahr davor" : "Monat davor"}>
          ‹
        </Button>
        <Text fw={700} size="lg" ta="center" miw="9.5rem">
          {langName(periode)}
        </Text>
        <Button className="zeitraum-pfeil" variant="default" size="md" px="sm" disabled={amEnde} onClick={() => setPeriode(verschieben(periode, 1))} aria-label={periode.raster === "jahr" ? "Jahr danach" : "Monat danach"}>
          ›
        </Button>
      </Group>
      {!g.laufend && (
        <>
          <Button variant="light" size="md" onClick={() => setPeriode(jetzt)}>
            Zurück zu heute
          </Button>
          <Text c="dimmed">Werte am {zeigeDatum(g.stichtag)}</Text>
        </>
      )}
    </Group>
  );
}

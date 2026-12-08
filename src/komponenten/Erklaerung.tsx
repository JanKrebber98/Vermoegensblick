import { ActionIcon, Popover, Text } from "@mantine/core";
import { FACHWOERTER, type Fachwort } from "../lib/fachwoerter";

/**
 * Fragezeichen neben einem Fachwort (KAN-52). Öffnet sich per Klick (nicht nur beim Darüberfahren),
 * damit es auch ohne ruhige Maus und mit der Tastatur geht.
 */
export function Erklaerung({ wort }: { wort: Fachwort }) {
  return (
    <Popover width={340} position="bottom-start" withArrow shadow="md">
      <Popover.Target>
        <ActionIcon variant="light" radius="xl" size="sm" aria-label="Erklärung anzeigen" style={{ verticalAlign: "middle" }}>
          ?
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown>
        <Text>{FACHWOERTER[wort]}</Text>
      </Popover.Dropdown>
    </Popover>
  );
}

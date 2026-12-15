// Einstellungen › Konten und Depots (KAN-26): anlegen, bearbeiten, sortieren, entfernen.
// Die Reihenfolge hier ist die Reihenfolge, in der der Werte-Assistent die Konten abfragt.
import { useEffect, useState } from "react";
import { Alert, Button, Group, Modal, Paper, Radio, Select, Stack, Table, Text, Textarea, TextInput } from "@mantine/core";
import { fehlertext } from "../lib/db";
import { useVerlauf } from "../lib/daten/aenderungen";
import { verschieben, ansEnde } from "../lib/daten/anlagearten";
import { anlagenJeKonto, kontoAnlegen, kontoBearbeiten, kontoEntfernen, kontoName } from "../lib/daten/konten";
import { type Konto, konten, type Profil, profile } from "../lib/daten/tabellen";
import { ausfuehren, type Erzeugen, Fuss, Pfeile, useAbschicken } from "../komponenten/Bedienung";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

interface Daten {
  konten: Konto[];
  profile: Profil[];
  anlagen: Map<number, number>;
}

type Dialog = { art: "konto"; konto: Konto | null } | { art: "entfernen"; konto: Konto; anzahl: number };

export function Konten() {
  const { stand } = useVerlauf();
  const [daten, setDaten] = useState<Daten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  useEffect(() => {
    let aktiv = true;
    Promise.all([konten.alle(), profile.alle(), anlagenJeKonto()])
      .then(([k, p, anlagen]) => aktiv && setDaten({ konten: k, profile: p, anlagen }))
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

  // Die Profilwahl ist erst ab dem zweiten Profil zu sehen.
  const mitProfil = daten.profile.length > 1;
  const profilName = (id: number) => daten.profile.find((p) => p.id === id)?.name ?? "";

  function entfernenFragen(k: Konto) {
    const anzahl = daten!.anlagen.get(k.id) ?? 0;
    if (anzahl === 0) los(() => kontoEntfernen(k, "papierkorb"));
    else setDialog({ art: "entfernen", konto: k, anzahl });
  }

  return (
    <Stack>
      <Text c="dimmed">
        Lege hier deine Konten und Depots an, in der Reihenfolge deiner Auszüge. In genau dieser Reihenfolge fragt dich das Programm
        beim Aktualisieren der Werte ab.
      </Text>
      {fehler && (
        <Fehlermeldung withCloseButton onClose={() => setFehler(null)}>
          {fehler}
        </Fehlermeldung>
      )}
      <Paper withBorder p="lg">
        {daten.konten.length === 0 && <Text mb="sm">Du hast noch keine Konten angelegt.</Text>}
        {daten.konten.length > 0 && (
          <Table fz="md" mb="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Bank</Table.Th>
                <Table.Th>Name</Table.Th>
                {mitProfil && <Table.Th>Profil</Table.Th>}
                <Table.Th>Anlagen</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {daten.konten.map((k, i) => (
                <Table.Tr key={k.id}>
                  <Table.Td>{k.bank}</Table.Td>
                  <Table.Td>
                    {k.name}
                    {k.notiz && (
                      <Text size="sm" c="dimmed">
                        {k.notiz}
                      </Text>
                    )}
                  </Table.Td>
                  {mitProfil && <Table.Td>{profilName(k.profil_id)}</Table.Td>}
                  <Table.Td>{daten.anlagen.get(k.id) ?? 0}</Table.Td>
                  <Table.Td>
                    <Group gap="xs" justify="flex-end" wrap="nowrap">
                      <Pfeile
                        name={kontoName(k)}
                        oben={i > 0 ? () => los(() => verschieben(konten, () => konten.alle(), k.id, -1, `Konto „${kontoName(k)}“ nach oben`)) : null}
                        unten={
                          i < daten.konten.length - 1
                            ? () => los(() => verschieben(konten, () => konten.alle(), k.id, 1, `Konto „${kontoName(k)}“ nach unten`))
                            : null
                        }
                      />
                      <Button variant="default" onClick={() => setDialog({ art: "konto", konto: k })}>Bearbeiten</Button>
                      <Button variant="subtle" color="red" onClick={() => entfernenFragen(k)}>Entfernen</Button>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        <Button onClick={() => setDialog({ art: "konto", konto: null })}>Konto hinzufügen</Button>
      </Paper>

      {dialog?.art === "konto" && <KontoDialog konto={dialog.konto} daten={daten} mitProfil={mitProfil} schliessen={() => setDialog(null)} />}
      {dialog?.art === "entfernen" && (
        <EntfernenDialog konto={dialog.konto} anzahl={dialog.anzahl} daten={daten} schliessen={() => setDialog(null)} />
      )}
    </Stack>
  );
}

function KontoDialog({ konto, daten, mitProfil, schliessen }: { konto: Konto | null; daten: Daten; mitProfil: boolean; schliessen: () => void }) {
  const { fehler, setFehler, laeuft, abschicken } = useAbschicken(schliessen);
  const [bank, setBank] = useState(konto?.bank ?? "");
  const [name, setName] = useState(konto?.name ?? "");
  const [notiz, setNotiz] = useState(konto?.notiz ?? "");
  const [profil, setProfil] = useState(String(konto?.profil_id ?? daten.profile[0]?.id ?? ""));

  function ok() {
    const b = bank.trim();
    const n = name.trim();
    if (!b) return setFehler("Bitte gib die Bank ein.");
    if (!n) return setFehler("Bitte gib einen Namen ein, z. B. „Depot“ oder „Tagesgeld“.");
    if (!profil) return setFehler("Es gibt noch kein Profil.");
    const werte = { bank: b, name: n, notiz: notiz.trim() || null, profil_id: Number(profil) };
    abschicken(() => {
      if (!konto) return kontoAnlegen({ ...werte, reihenfolge: ansEnde(daten.konten) });
      const aenderung: Partial<Omit<Konto, "id" | "im_papierkorb">> = {};
      for (const schluessel of ["bank", "name", "notiz", "profil_id"] as const) {
        if (werte[schluessel] !== konto[schluessel]) Object.assign(aenderung, { [schluessel]: werte[schluessel] });
      }
      if (!Object.keys(aenderung).length) return null;
      return kontoBearbeiten(konto.id, aenderung, `Konto „${kontoName(konto)}“ geändert`);
    });
  }

  return (
    <Modal opened onClose={schliessen} title={konto ? `Konto „${kontoName(konto)}“ bearbeiten` : "Neues Konto"} size="lg">
      <Stack>
        <TextInput label="Bank" placeholder="z. B. Comdirect" value={bank} onChange={(e) => setBank(e.currentTarget.value)} data-autofocus />
        <TextInput label="Name" placeholder="z. B. Depot, Tagesgeld, Girokonto" value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <Textarea
          label="Notiz"
          description="Freiwillig, z. B. die Kontonummer oder wer dein Ansprechpartner ist."
          autosize
          minRows={2}
          value={notiz}
          onChange={(e) => setNotiz(e.currentTarget.value)}
        />
        {mitProfil && (
          <Select
            label="Profil"
            description="Wem gehört das Konto?"
            data={daten.profile.map((p) => ({ value: String(p.id), label: p.name }))}
            value={profil}
            onChange={(x) => x && setProfil(x)}
            allowDeselect={false}
          />
        )}
        <Fuss fehler={fehler} laeuft={laeuft} ok={ok} okText={konto ? "Speichern" : "Anlegen"} schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

function EntfernenDialog({ konto, anzahl, daten, schliessen }: { konto: Konto; anzahl: number; daten: Daten; schliessen: () => void }) {
  const { fehler, setFehler, laeuft, abschicken } = useAbschicken(schliessen);
  const andere = daten.konten.filter((k) => k.id !== konto.id);
  const [wohin, setWohin] = useState(andere.length ? "konto" : "papierkorb");
  const [ziel, setZiel] = useState<string | null>(andere[0] ? String(andere[0].id) : null);
  const zielKonto = andere.find((k) => String(k.id) === ziel);
  const profilName = (id: number) => daten.profile.find((p) => p.id === id)?.name ?? "";

  function ok() {
    if (wohin === "konto" && !ziel) return setFehler("Bitte wähle ein Konto.");
    abschicken(() => kontoEntfernen(konto, wohin === "konto" ? { konto_id: Number(ziel) } : "papierkorb"));
  }

  return (
    <Modal opened onClose={schliessen} title={`Konto „${kontoName(konto)}“ entfernen`} size="lg">
      <Stack>
        <Text>
          In diesem Konto {anzahl === 1 ? "liegt 1 Anlage" : `liegen ${anzahl} Anlagen`}. Was soll mit {anzahl === 1 ? "ihr" : "ihnen"}{" "}
          passieren?
        </Text>
        <Radio.Group value={wohin} onChange={setWohin}>
          <Stack gap="sm">
            {andere.length > 0 && <Radio value="konto" label="In ein anderes Konto verschieben, z. B. nach einem Depotwechsel" />}
            <Radio value="papierkorb" label="Mit ihrem ganzen Verlauf in den Papierkorb legen" />
          </Stack>
        </Radio.Group>
        {wohin === "konto" && (
          <Select
            label="In dieses Konto"
            data={andere.map((k) => ({ value: String(k.id), label: kontoName(k) }))}
            value={ziel}
            onChange={setZiel}
            allowDeselect={false}
          />
        )}
        {wohin === "konto" && zielKonto && zielKonto.profil_id !== konto.profil_id && (
          <Alert color="orange">
            Das Konto „{kontoName(zielKonto)}“ gehört zum Profil „{profilName(zielKonto.profil_id)}“. Die Anlagen gehören danach auch dorthin.
          </Alert>
        )}
        <Text c="dimmed">Du kannst alles im Papierkorb wieder zurückholen.</Text>
        <Fuss fehler={fehler} laeuft={laeuft} ok={ok} okText="Entfernen" schliessen={schliessen} />
      </Stack>
    </Modal>
  );
}

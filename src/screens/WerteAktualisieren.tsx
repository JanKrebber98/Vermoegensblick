// Werte-Assistent „Werte aktualisieren“ (KAN-29): Konto für Konto, eine Karte je Anlage, „Weiter“.
// „Weiter“ speichert sofort (eine Änderung für „Rückgängig“). Unterbrechen geht jederzeit; beim
// nächsten Mal geht es an derselben Stelle weiter. Am Ende eine Zusammenfassung und eine Sicherung.
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Checkbox, Group, Paper, Progress, Radio, Select, Stack, Text, TextInput, Title } from "@mantine/core";
import { db, fehlertext } from "../lib/db";
import { useVerlauf } from "../lib/daten/aenderungen";
import { kontoName } from "../lib/daten/konten";
import {
  anlagenLaden,
  gedaechtnisAbgleichen,
  gemerkt,
  karteSpeichern,
  laufBeenden,
  laufLesen,
  laufStarten,
  letzteAktualisierung,
  ohneEigeneZeilen,
} from "../lib/daten/aktualisieren";
import {
  type AnlageDaten,
  bisherigeStueck,
  centAlsEingabe,
  erledigt,
  gleicheEingabe,
  heuteEingezahltCent,
  type KartenArt,
  karteAuswerten,
  kartenArt,
  kartenDesLaufs,
  type KartenEingabe,
  type KartenFehler,
  kaufwertVorschlag,
  type Lauf,
  letzterStand,
  positionDaten,
  umbuchungsZiele,
  vorbelegen,
  zusammenfassen,
  zusammenfassungText,
} from "../lib/aktualisieren";
import { leseBetragCent, leseKurs, leseStueckzahl } from "../lib/rechnen/eingabe";
import { leseNennwert } from "../lib/anlegen";
import { zeigeBetrag, zeigeDatum, zeigeZahl } from "../lib/rechnen/anzeige";
import { Big, euroZuCent } from "../lib/rechnen/dezimal";
import { wertZum } from "../lib/rechnen/veraenderung";
import { wertVonStand } from "../lib/rechnen/wert";
import { Erklaerung } from "../komponenten/Erklaerung";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

function heuteIso() {
  const d = new Date();
  const zwei = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
}

type Phase = { art: "laden" } | { art: "start" } | { art: "karten"; positionId: number } | { art: "ende"; saetze: string[]; warnung: string | null };

export function WerteAktualisieren({ fertig }: { fertig: () => void }) {
  const heute = useMemo(heuteIso, []);
  const [anlagen, setAnlagen] = useState<AnlageDaten[] | null>(null);
  const [lauf, setLauf] = useState<Lauf | null>(null);
  const [letzte, setLetzte] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ art: "laden" });
  const [meldung, setMeldung] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  // Nach jeder Änderung und jedem Rückgängig neu laden; nur die zuletzt gestartete Ladung gilt.
  const { stand } = useVerlauf();
  const ladung = useRef(0);
  const laden = () => {
    const nr = ++ladung.current;
    return anlagenLaden()
      .then((a) => {
        // Hat „Rückgängig“ oben ein Speichern zurückgenommen, das Gedächtnis anpassen (KAN-297).
        // Nur mit der neuesten Ladung: eine ältere kennt frisch gespeicherte Zeilen noch nicht.
        if (nr === ladung.current) {
          gedaechtnisAbgleichen(a);
          setAnlagen(a);
        }
        return a;
      })
      .catch((x) => {
        if (nr === ladung.current) setMeldung(fehlertext(x));
        return null;
      });
  };
  useEffect(() => {
    laden();
  }, [stand]);
  useEffect(() => {
    Promise.all([laufLesen(), letzteAktualisierung()])
      .then(([l, d]) => {
        setLauf(l);
        setLetzte(d);
        setPhase({ art: "start" });
      })
      .catch((x) => setMeldung(fehlertext(x)));
  }, []);

  const karten = useMemo(() => (anlagen && lauf ? kartenDesLaufs(anlagen, lauf, heute) : []), [anlagen, lauf, heute]);

  // Verschwindet die aktuelle Karte (z. B. Anlage in den Papierkorb gelegt), zur ersten offenen.
  useEffect(() => {
    if (phase.art === "karten" && anlagen && lauf && !karten.some((a) => a.position.id === phase.positionId)) {
      const offen = karten.find((a) => !erledigt(a, lauf));
      // Keine offene mehr: zurück zum Anfang, statt einer leeren Seite (KAN-297)
      setPhase(offen ? { art: "karten", positionId: offen.position.id } : { art: "start" });
    }
  }, [karten, phase, anlagen, lauf]);

  async function beginnen(neu: boolean) {
    if (laeuft) return;
    setLaeuft(true);
    setMeldung(null);
    try {
      const l = neu || !lauf ? await laufStarten(heute) : lauf;
      setLauf(l);
      const a = (await laden()) ?? [];
      const liste = kartenDesLaufs(a, l, heute);
      const offen = liste.find((x) => !erledigt(x, l));
      if (offen) setPhase({ art: "karten", positionId: offen.position.id });
      else await abschliessen();
    } catch (x) {
      setMeldung(fehlertext(x));
    } finally {
      setLaeuft(false);
    }
  }

  async function abschliessen() {
    const a = (await laden()) ?? [];
    const saetze = zusammenfassungText(zusammenfassen(a, letzte, heute), letzte);
    await laufBeenden(heute);
    setLauf(null);
    // Danach eine Sicherung; scheitert sie, nur ein Hinweis (die Daten sind gespeichert).
    let warnung: string | null = null;
    try {
      await db.sichern();
    } catch (x) {
      warnung = `Die automatische Sicherung hat nicht geklappt (${fehlertext(x)}). Deine Eingaben sind trotzdem gespeichert.`;
    }
    setPhase({ art: "ende", saetze, warnung });
  }

  /** Nach „Weiter“: die nächste Karte; nach der letzten eine noch offene (z. B. nach „Rückgängig“), sonst Abschluss. */
  async function naechste(nachId: number) {
    if (!lauf) return;
    const i = karten.findIndex((a) => a.position.id === nachId);
    const danach = karten[i + 1] ?? karten.find((a) => a.position.id !== nachId && !erledigt(a, lauf));
    if (danach) {
      setPhase({ art: "karten", positionId: danach.position.id });
      return;
    }
    try {
      setLaeuft(true);
      await abschliessen();
    } catch (x) {
      setMeldung(fehlertext(x));
    } finally {
      setLaeuft(false);
    }
  }

  if (meldung && phase.art === "laden") return <Fehlermeldung>{meldung}</Fehlermeldung>;
  if (phase.art === "laden" || !anlagen) return null;

  if (phase.art === "ende") {
    return (
      <Paper withBorder p="lg">
        <Stack>
          <Title order={2}>Fertig!</Title>
          {phase.saetze.map((s) => (
            <Text key={s} size="lg">
              {s}
            </Text>
          ))}
          {phase.warnung && <Alert color="orange">{phase.warnung}</Alert>}
          <Group>
            <Button size="md" onClick={fertig}>
              Schließen
            </Button>
          </Group>
        </Stack>
      </Paper>
    );
  }

  if (phase.art === "start") {
    const offen = anlagen.filter((a) => kartenArt(a, heute) !== null);
    const konten = new Set(offen.map((a) => a.konto.id)).size;
    const laufende = anlagen.filter((a) => a.position.beendet_am === null && a.typ.eingabeart === "betrag_zins_laufzeit" && kartenArt(a, heute) === null).length;
    const schonErledigt = lauf ? kartenDesLaufs(anlagen, lauf, heute).filter((a) => erledigt(a, lauf)).length : 0;
    return (
      <Paper withBorder p="lg">
        <Stack>
          <Title order={2}>Werte aktualisieren</Title>
          {offen.length === 0 && !lauf ? (
            <Text>Es gibt noch keine Anlagen zum Aktualisieren. Leg sie unter „Meine Anlagen“ an.</Text>
          ) : lauf ? (
            <>
              <Text size="lg">
                Du hast am {zeigeDatum(lauf.begonnen)} angefangen und {schonErledigt} {schonErledigt === 1 ? "Anlage" : "Anlagen"} schon
                aktualisiert. Es geht dort weiter, wo du aufgehört hast.
              </Text>
              <Group>
                <Button size="lg" loading={laeuft} onClick={() => beginnen(false)}>
                  Weitermachen
                </Button>
                <Button size="md" variant="default" disabled={laeuft} onClick={() => beginnen(true)}>
                  Von vorn beginnen
                </Button>
              </Group>
            </>
          ) : (
            <>
              <Text size="lg">
                Leg deine Auszüge bereit. Wir gehen Konto für Konto durch: {offen.length} {offen.length === 1 ? "Anlage" : "Anlagen"} bei{" "}
                {konten} {konten === 1 ? "Bank" : "Banken"}. Du tippst jeweils den neuen Wert ab und drückst „Weiter“.
              </Text>
              {laufende > 0 && (
                <Text c="dimmed">
                  {laufende === 1 ? "Ein Festgeld läuft" : `${laufende} Festgelder laufen`} noch und {laufende === 1 ? "wird" : "werden"} übersprungen.
                </Text>
              )}
              <Text c="dimmed">Du kannst jederzeit aufhören. Was du eingegeben hast, bleibt gespeichert.</Text>
              <Group>
                <Button size="lg" loading={laeuft} onClick={() => beginnen(false)}>
                  Los geht's
                </Button>
              </Group>
            </>
          )}
          {meldung && <Fehlermeldung>{meldung}</Fehlermeldung>}
          <Group>
            <Button variant="default" onClick={fertig}>
              Schließen
            </Button>
          </Group>
        </Stack>
      </Paper>
    );
  }

  // ---------------------------------------------------------------- Karten
  const i = karten.findIndex((a) => a.position.id === phase.positionId);
  if (i < 0 || !lauf) return null;
  const a = karten[i];
  const kontoIds = [...new Set(karten.map((k) => k.konto.id))];
  const imKonto = karten.filter((k) => k.konto.id === a.konto.id);
  const fortschritt = {
    konto: kontoIds.indexOf(a.konto.id) + 1,
    konten: kontoIds.length,
    anlage: imKonto.indexOf(a) + 1,
    anlagen: imKonto.length,
    prozent: Math.round((karten.filter((k) => erledigt(k, lauf)).length / karten.length) * 100),
  };
  const g = gemerkt(a.position.id);
  const art: KartenArt | null = g?.art ?? kartenArt(a, heute);

  return (
    <Stack>
      <Group justify="space-between" align="flex-end">
        <div>
          <Text c="dimmed">
            Bank {fortschritt.konto} von {fortschritt.konten} · Anlage {fortschritt.anlage} von {fortschritt.anlagen}
          </Text>
          <Title order={2}>{kontoName(a.konto)}</Title>
        </div>
        <Button variant="default" onClick={fertig}>
          Später weitermachen
        </Button>
      </Group>
      <Progress value={fortschritt.prozent} size="lg" aria-label={`${fortschritt.prozent} % erledigt`} />
      {meldung && (
        <Fehlermeldung withCloseButton onClose={() => setMeldung(null)}>
          {meldung}
        </Fehlermeldung>
      )}
      {erledigt(a, lauf) && !g ? (
        <Erledigt a={a} heute={heute} zurueck={i > 0 ? () => setPhase({ art: "karten", positionId: karten[i - 1].position.id }) : null} weiter={() => naechste(a.position.id)} />
      ) : art === null ? null : (
        <Karte
          key={`${a.position.id}-${g?.wertstand.id ?? 0}`}
          a={a}
          art={art}
          heute={heute}
          alle={anlagen}
          letzte={i === karten.length - 1}
          schonErledigt={erledigt(a, lauf)}
          zurueck={i > 0 ? () => setPhase({ art: "karten", positionId: karten[i - 1].position.id }) : null}
          weiter={() => naechste(a.position.id)}
        />
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------- Bereits erledigt (nach einem Neustart)

function Erledigt({ a, heute, zurueck, weiter }: { a: AnlageDaten; heute: string; zurueck: (() => void) | null; weiter: () => void }) {
  const w = wertZum(positionDaten(a), heute);
  return (
    <Paper withBorder p="lg">
      <Stack>
        <Title order={3}>{a.position.name}</Title>
        <Text>
          Diese Anlage hast du in diesem Durchgang schon aktualisiert
          {w.erfasst && euroZuCent(w.euro) !== null ? `: ${zeigeBetrag(euroZuCent(w.euro)!)} am ${zeigeDatum(w.datum)}` : ""}.
        </Text>
        <Group justify="space-between">
          {zurueck ? (
            <Button variant="default" onClick={zurueck}>
              Zurück
            </Button>
          ) : (
            <span />
          )}
          <Button size="md" onClick={weiter}>
            Weiter
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

// ---------------------------------------------------------------- Eine Karte

interface KarteProps {
  a: AnlageDaten;
  art: KartenArt;
  heute: string;
  alle: AnlageDaten[];
  letzte: boolean;
  /** In diesem Lauf schon gespeichert (Zeilen in der Datenbank) */
  schonErledigt: boolean;
  zurueck: (() => void) | null;
  weiter: () => void;
}

function Karte({ a: original, art, heute, alle, letzte, schonErledigt, zurueck, weiter }: KarteProps) {
  const g = gemerkt(original.position.id);
  // Bei einer Korrektur gilt der Stand vor dieser Karte, ohne ihre eigenen Zeilen.
  const a = useMemo(() => ohneEigeneZeilen(original), [original]);
  const [e, setE] = useState<KartenEingabe>(() => g?.eingabe ?? vorbelegen(a, art, heute));
  const [fehler, setFehler] = useState<KartenFehler>({});
  const [warnung, setWarnung] = useState<{ text: string; fuer: string } | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  // Kaufwert-Vorschlag folgt Kurs und Stückzahl, bis der Nutzer ihn selbst ändert.
  const [kaufwertSelbst, setKaufwertSelbst] = useState(g !== null);

  const setze = (x: Partial<KartenEingabe>) => setE((alt) => ({ ...alt, ...x }));

  const vorschlag = art === "wertpapier" ? kaufwertVorschlag(a, e, heute) : null;
  useEffect(() => {
    if (!kaufwertSelbst) setze({ kaufwert: vorschlag === null ? "" : centAlsEingabe(vorschlag) });
  }, [vorschlag, kaufwertSelbst]);

  async function absenden(ev: React.FormEvent) {
    ev.preventDefault();
    if (laeuft) return;
    setMeldung(null);
    // Nach „Zurück“ ohne Änderung: nichts neu speichern. Nur, wenn das Gespeicherte noch da ist
    // (nicht von „Rückgängig“ zurückgenommen), sonst bliebe die Karte für immer offen (KAN-297).
    if (g && schonErledigt && gleicheEingabe(e, g.eingabe)) return weiter();
    const r = karteAuswerten(a, art, e, heute);
    if (!r.ok) {
      setFehler(r.fehler);
      return;
    }
    setFehler({});
    const schluessel = JSON.stringify(e);
    if (r.warnung && warnung?.fuer !== schluessel) {
      setWarnung({ text: r.warnung, fuer: schluessel });
      return;
    }
    setLaeuft(true);
    try {
      await karteSpeichern(original, art, e, r.ergebnis);
      weiter();
    } catch (x) {
      setMeldung(fehlertext(x));
    } finally {
      setLaeuft(false);
    }
  }

  const fremd = a.position.waehrung !== "EUR";
  const s = letzterStand(a, heute);
  const w = wertZum(positionDaten(a), heute);
  const letzterWert = w.erfasst && euroZuCent(w.euro) !== null ? zeigeBetrag(euroZuCent(w.euro)!) : null;
  const warnungAktiv = warnung !== null && warnung.fuer === JSON.stringify(e);

  return (
    <Paper withBorder p="lg">
      <form onSubmit={absenden}>
        <Stack gap="lg">
          <div>
            <Title order={3}>{a.position.name}</Title>
            <Text c="dimmed">
              {a.typ.name}
              {letzterWert && s && (
                <>
                  {" · "}Letzter Wert: <b>{letzterWert}</b> vom {zeigeDatum(s.datum)}
                </>
              )}
            </Text>
          </div>

          {fremd && (
            <TextInput
              label={
                <>
                  1 {a.position.waehrung} sind wie viel Euro? <Erklaerung wort="umrechnungskurs" />
                </>
              }
              description="Steht meist auf dem Auszug neben dem Kurs."
              placeholder="z. B. 0,92"
              value={e.umrechnung}
              onChange={(x) => setze({ umrechnung: x.currentTarget.value })}
              error={fehler.umrechnung}
              size="md"
              maw={360}
            />
          )}

          {art === "wertpapier" && <Wertpapier a={a} e={e} setze={setze} fehler={fehler} heute={heute} setKaufwertSelbst={setKaufwertSelbst} />}
          {art === "betrag" && <Betrag a={a} e={e} setze={setze} fehler={fehler} heute={heute} />}
          {art === "festgeld" && <Festgeld a={a} e={e} setze={setze} fehler={fehler} alle={alle} heute={heute} />}

          {warnungAktiv && (
            <Alert color="yellow" title="Bitte prüf das noch einmal">
              {warnung.text} Wenn der Wert stimmt, drück „Trotzdem weiter“.
            </Alert>
          )}
          {meldung && <Fehlermeldung>{meldung}</Fehlermeldung>}

          <Group justify="space-between">
            {zurueck ? (
              <Button variant="default" onClick={zurueck} disabled={laeuft}>
                Zurück
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" size="md" loading={laeuft} color={warnungAktiv ? "yellow" : undefined}>
              {warnungAktiv ? "Trotzdem weiter" : letzte ? "Speichern und abschließen" : "Weiter"}
            </Button>
          </Group>
        </Stack>
      </form>
    </Paper>
  );
}

interface TeilProps {
  a: AnlageDaten;
  e: KartenEingabe;
  setze: (x: Partial<KartenEingabe>) => void;
  fehler: KartenFehler;
}

const waehrung = (a: AnlageDaten) => (a.position.waehrung === "EUR" ? "Euro" : a.position.waehrung);

function Wertpapier({ a, e, setze, fehler, heute, setKaufwertSelbst }: TeilProps & { heute: string; setKaufwertSelbst: (j: boolean) => void }) {
  const anleihe = a.typ.eingabeart === "nennwert_kurs_prozent";
  const s = letzterStand(a, heute);
  const alt = bisherigeStueck(a, heute);
  const neu = anleihe ? leseNennwert(e.stueck) : leseStueckzahl(e.stueck);
  const diff = neu.ok ? Big(neu.wert).minus(alt) : null;
  const kurs = leseKurs(e.kurs);
  // Vorschau des neuen Werts (nur Euro; bei Fremdwährung rechnet der Rechenkern beim Speichern)
  let vorschau: string | null = null;
  if (kurs.ok && neu.ok && a.position.waehrung === "EUR") {
    const wert = wertVonStand(a.typ.eingabeart, "EUR", { datum: heute, stueckzahl: neu.wert, kurs: kurs.wert, betrag: null, umrechnungskurs: null });
    const cent = wert === null ? null : euroZuCent(wert);
    if (cent !== null) vorschau = zeigeBetrag(cent);
  }
  return (
    <Stack>
      <TextInput
        label={
          <>
            {anleihe ? "Kurs in % laut Auszug" : `Kurs in ${waehrung(a)} laut Auszug`} <Erklaerung wort="kurs" />
          </>
        }
        description={s?.kurs ? `Zuletzt: ${zeigeZahl(s.kurs, { min: 2, max: 4 })}${anleihe ? " %" : ""}` : undefined}
        placeholder={anleihe ? "z. B. 98,5" : "z. B. 98,40"}
        value={e.kurs}
        onChange={(x) => setze({ kurs: x.currentTarget.value })}
        error={fehler.kurs}
        size="md"
        maw={360}
        data-autofocus
        autoFocus
      />
      <TextInput
        label={
          anleihe ? (
            <>
              Nennwert in Euro <Erklaerung wort="nennwert" />
            </>
          ) : (
            <>
              Stückzahl <Erklaerung wort="stueckzahl" />
            </>
          )
        }
        description="Nur ändern, wenn du gekauft oder verkauft hast."
        value={e.stueck}
        onChange={(x) => setze({ stueck: x.currentTarget.value })}
        error={fehler.stueck}
        size="md"
        maw={360}
      />
      {diff && !diff.eq(0) && a.position.erfassung === "einfach" && (
        <TextInput
          label={
            <>
              Was hast du jetzt insgesamt dafür bezahlt? <Erklaerung wort="einstand" />
            </>
          }
          description={
            diff.gt(0)
              ? "Vorschlag: bisher bezahlt + zusätzliche Stück × heutiger Kurs. Ändere ihn, wenn auf der Abrechnung etwas anderes steht."
              : "Vorschlag: bisher bezahlt, anteilig gesenkt. Ändere ihn, wenn du es anders weißt."
          }
          value={e.kaufwert}
          onChange={(x) => {
            setKaufwertSelbst(true);
            setze({ kaufwert: x.currentTarget.value });
          }}
          error={fehler.kaufwert}
          size="md"
          maw={360}
        />
      )}
      {diff && !diff.eq(0) && a.position.erfassung === "genau" && (
        <TextInput
          label={
            diff.gt(0)
              ? `Du hast ${zeigeZahl(diff, { max: 6 })} ${anleihe ? "€ Nennwert" : "Stück"} nachgekauft. Wie viel Euro hat das laut Abrechnung gekostet?`
              : `Du hast ${zeigeZahl(diff.abs(), { max: 6 })} ${anleihe ? "€ Nennwert" : "Stück"} verkauft. Wie viel Euro hast du laut Abrechnung bekommen?`
          }
          description="Der Betrag laut Abrechnung, mit Gebühren."
          value={e.abrechnung}
          onChange={(x) => setze({ abrechnung: x.currentTarget.value })}
          error={fehler.abrechnung}
          size="md"
          maw={360}
        />
      )}
      {vorschau && (
        <Text>
          Neuer Wert: <b>{vorschau}</b>
        </Text>
      )}
    </Stack>
  );
}

function Betrag({ a, e, setze, fehler, heute }: TeilProps & { heute: string }) {
  const s = letzterStand(a, heute);
  // Was heute schon gebucht wurde, z. B. ein umgebuchtes Festgeld: nicht noch einmal eintragen.
  const heuteGebucht = a.buchungen.filter((b) => b.datum === heute);
  // Veränderung ohne Ein- und Auszahlungen (bei Tagesgeld: die Zinsen)
  let zinsen: number | null = null;
  const neu = leseBetragCent(e.betrag);
  if (a.position.waehrung === "EUR" && s?.betrag != null && neu.ok && e.betrag.trim()) {
    const bw = e.bewegung === "nein" ? 0 : leseBetragCent(e.bewegungBetrag);
    const bewegung = typeof bw === "number" ? bw : bw.ok ? bw.wert : null;
    // Heute schon Gebuchtes (z. B. ein umgebuchtes Festgeld) ist kein Zins (KAN-297)
    const heuteNetto = heuteGebucht.reduce((n, b) => n + (b.art === "einzahlung" || b.art === "kauf" ? b.betrag : -b.betrag), 0);
    if (bewegung !== null) zinsen = neu.wert - s.betrag - heuteNetto - (e.bewegung === "aus" ? -bewegung : bewegung);
  }
  return (
    <Stack>
      <TextInput
        label={`Betrag in ${waehrung(a)} laut Auszug`}
        placeholder="z. B. 10.250,00"
        value={e.betrag}
        onChange={(x) => setze({ betrag: x.currentTarget.value })}
        error={fehler.betrag}
        size="md"
        maw={360}
        data-autofocus
        autoFocus
      />
      {heuteGebucht.length > 0 && (
        <Alert color="blue">
          Heute schon eingetragen:{" "}
          {heuteGebucht.map((b) => `${b.art === "einzahlung" || b.art === "kauf" ? "Einzahlung" : "Auszahlung"} ${zeigeBetrag(b.betrag)}`).join(", ")}. Das
          musst du unten nicht noch einmal angeben.
        </Alert>
      )}
      <Radio.Group
        label="Hast du seit dem letzten Mal Geld eingezahlt oder abgehoben?"
        value={e.bewegung}
        onChange={(v) => setze({ bewegung: v as KartenEingabe["bewegung"] })}
      >
        <Stack gap="xs" mt="xs">
          <Radio value="nein" label="Nein" />
          <Radio value="ein" label="Ja, eingezahlt" />
          <Radio value="aus" label="Ja, abgehoben" />
        </Stack>
      </Radio.Group>
      {e.bewegung !== "nein" && (
        <TextInput
          label={e.bewegung === "ein" ? "Wie viel Euro hast du eingezahlt?" : "Wie viel Euro hast du abgehoben?"}
          description="Alles zusammen seit dem letzten Mal."
          value={e.bewegungBetrag}
          onChange={(x) => setze({ bewegungBetrag: x.currentTarget.value })}
          error={fehler.bewegungBetrag}
          size="md"
          maw={360}
        />
      )}
      {zinsen !== null && zinsen !== 0 && (
        <Text c="dimmed">
          Veränderung ohne Ein- und Auszahlungen: {zeigeBetrag(zinsen, { vorzeichen: true })}
          {a.typ.eingabeart !== "nur_betrag" && zinsen > 0 ? " (Zinsen)" : ""}
        </Text>
      )}
    </Stack>
  );
}

function Festgeld({ a, e, setze, fehler, alle, heute }: TeilProps & { alle: AnlageDaten[]; heute: string }) {
  const ziele = umbuchungsZiele(alle, a);
  const ziel = ziele.find((z) => z.position.id === e.ziel);
  // Ist das Ziel heute schon dran gewesen, hat der Nutzer die Einzahlung dort evtl. schon angegeben (KAN-297).
  // Die Einzahlung, die diese Karte selbst gebucht hat, zählt nicht mit.
  const eigene = gemerkt(a.position.id)?.ziel?.id ?? null;
  const dortEingezahlt = ziel ? heuteEingezahltCent({ ...ziel, buchungen: ziel.buchungen.filter((b) => b.id !== eigene) }, heute) : 0;
  // Häkchen nur, solange die Frage zu sehen ist
  useEffect(() => {
    if (e.zielSchonGebucht && (e.festgeld !== "umgebucht" || dortEingezahlt === 0)) setze({ zielSchonGebucht: false });
  }, [e.zielSchonGebucht, e.festgeld, dortEingezahlt]);
  return (
    <Stack>
      <Text size="lg">
        Dieses Festgeld ist am <b>{a.position.faellig_am ? zeigeDatum(a.position.faellig_am) : "?"}</b> fällig geworden{" "}
        <Erklaerung wort="faelligkeit" />. Was ist mit dem Geld passiert?
      </Text>
      <Radio.Group value={e.festgeld ?? ""} onChange={(v) => setze({ festgeld: v as KartenEingabe["festgeld"] })} error={fehler.festgeld}>
        <Stack gap="xs">
          <Radio value="ausgezahlt" label="Ausgezahlt (z. B. aufs Girokonto)" />
          <Radio value="verlaengert" label="Verlängert (neu angelegt)" />
          <Radio value="umgebucht" label="Auf eine andere Anlage umgebucht (z. B. Tagesgeld)" disabled={ziele.length === 0} />
        </Stack>
      </Radio.Group>
      {e.festgeld !== null && (
        <TextInput
          label={
            e.festgeld === "verlaengert"
              ? `Wie viel ist jetzt angelegt? (in ${waehrung(a)}, mit den Zinsen)`
              : e.festgeld === "ausgezahlt"
                ? `Wie viel wurde ausgezahlt? (in ${waehrung(a)})`
                : `Wie viel wurde umgebucht? (in ${waehrung(a)})`
          }
          description="Vorgeschlagen ist der Betrag mit den Zinsen bis zur Fälligkeit. Ändere ihn, wenn auf dem Auszug etwas anderes steht."
          value={e.betrag}
          onChange={(x) => setze({ betrag: x.currentTarget.value })}
          error={fehler.betrag}
          size="md"
          maw={360}
        />
      )}
      {e.festgeld === "verlaengert" && (
        <Group align="flex-start">
          <TextInput
            label="Neuer Zinssatz in % pro Jahr (freiwillig)"
            placeholder="z. B. 3,25"
            value={e.zinssatz}
            onChange={(x) => setze({ zinssatz: x.currentTarget.value })}
            error={fehler.zinssatz}
            size="md"
            maw={300}
          />
          <TextInput
            label="Neu fällig am"
            placeholder="z. B. 01.12.2027"
            value={e.faellig}
            onChange={(x) => setze({ faellig: x.currentTarget.value })}
            error={fehler.faellig}
            size="md"
            maw={300}
          />
        </Group>
      )}
      {e.festgeld === "umgebucht" && (
        <Select
          label="Wohin?"
          data={ziele.map((z) => ({ value: String(z.position.id), label: `${z.position.name} (${kontoName(z.konto)})` }))}
          value={e.ziel === null ? null : String(e.ziel)}
          onChange={(v) => setze({ ziel: v === null ? null : Number(v), zielSchonGebucht: false })}
          error={fehler.ziel}
          allowDeselect={false}
          size="md"
          maw={480}
        />
      )}
      {e.festgeld === "umgebucht" && ziel && dortEingezahlt > 0 && (
        <Checkbox
          size="md"
          label={`Bei „${ziel.position.name}“ hast du heute schon ${zeigeBetrag(dortEingezahlt)} als Einzahlung angegeben. Ist das dieses Geld?`}
          description="Dann wird es dort nicht noch einmal eingezahlt."
          checked={e.zielSchonGebucht}
          onChange={(x) => setze({ zielSchonGebucht: x.currentTarget.checked })}
        />
      )}
      {e.festgeld === "ausgezahlt" && <Text c="dimmed">Das Festgeld ist danach beendet und wird nicht mehr abgefragt.</Text>}
    </Stack>
  );
}

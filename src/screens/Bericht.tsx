// Vermögensbericht zum Ausdrucken (KAN-71): Monat oder Jahr wählen, Vorschau ansehen, „Drucken“.
// Gedruckt wird über das Druckfenster von Windows (`window.print()`); eine PDF-Datei entsteht mit dem
// Drucker „Microsoft Print to PDF“, ohne Zusatz-Plugin. Für den Druck steht der Bericht ein zweites
// Mal außerhalb des Programmfensters (Portal), damit Kopfleiste und Menü nicht mitgedruckt werden.
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { type Bericht as BerichtWerte, berichtBerechnen, type BerichtDaten, veraenderungTitel } from "../lib/bericht";
import { useVerlauf } from "../lib/daten/aenderungen";
import { berichtDatenLaden } from "../lib/daten/bericht";
import { fehlertext } from "../lib/db";
import type { Block, Summe, Zeile } from "../lib/meineAnlagen";
import type { Veraenderung } from "../lib/uebersicht";
import type { Dezimal } from "../lib/rechnen/dezimal";
import { zeigeBetrag, zeigeDatum, zeigeProzent } from "../lib/rechnen/anzeige";
import { heuteIso } from "../lib/rechnen/eingabe";
import { useZeitraum, ZeitraumLeiste } from "../komponenten/Zeitraum";
import { Fehlermeldung } from "../komponenten/FehlerMelden";

const DRUCKEN = "drucke-bericht";

function veraenderungText(v: Veraenderung | null): string {
  if (v === null) return "–";
  return v.prozent === null
    ? zeigeBetrag(v.cent, { vorzeichen: true })
    : `${zeigeBetrag(v.cent, { vorzeichen: true })} (${zeigeProzent(v.prozent, { vorzeichen: true })})`;
}

/** In Tabellen: Betrag, darunter klein der Prozentwert (sonst wird die Spalte auf A4 zu breit). */
function VeraenderungZelle({ v }: { v: Veraenderung | null }) {
  if (v === null) return <>–</>;
  return (
    <>
      {zeigeBetrag(v.cent, { vorzeichen: true })}
      {v.prozent !== null && <div className="klein">{zeigeProzent(v.prozent, { vorzeichen: true })}</div>}
    </>
  );
}

const anteilText = (a: Dezimal | null) => (a === null ? "–" : zeigeProzent(a));
const alleZeilen = (b: Block): Zeile[] => b.tabellen.flatMap((t) => t.gruppen.flatMap((g) => g.zeilen));

function AnlagenTabelle({ block, schuld, mitErtraegen }: { block: Block; schuld: boolean; mitErtraegen: boolean }) {
  const summe: Summe = block.summe;
  return (
    <section className="bericht-klasse">
      <h3>{block.klasse.name}</h3>
      <table>
        <thead>
          <tr>
            <th>{schuld ? "Schuld" : "Anlage"}</th>
            <th className="zahl">{schuld ? "Betrag" : "Wert"}</th>
            {!schuld && <th className="zahl">Seit Kauf</th>}
            {!schuld && <th className="zahl">Im Zeitraum</th>}
            {!schuld && mitErtraegen && <th className="zahl">Erträge</th>}
            {!schuld && <th className="zahl">Anteil</th>}
          </tr>
        </thead>
        <tbody>
          {alleZeilen(block).map((z) => (
            <tr key={z.anlage.position.id}>
              <td>
                {z.anlage.position.name}
                <div className="klein">
                  {z.anlage.konto.bank} · {z.anlage.konto.name}
                </div>
              </td>
              <td className="zahl">
                {z.wertCent === null ? "nicht erfasst" : zeigeBetrag(z.wertCent)}
                {z.standVom && <div className="klein">Stand vom {zeigeDatum(z.standVom)}</div>}
              </td>
              {!schuld && <td className="zahl"><VeraenderungZelle v={z.veraenderung} /></td>}
              {!schuld && <td className="zahl"><VeraenderungZelle v={z.zeitraum} /></td>}
              {!schuld && mitErtraegen && <td className="zahl">{zeigeBetrag(z.ertraegeCent)}</td>}
              {!schuld && <td className="zahl">{anteilText(z.anteil)}</td>}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Summe {block.klasse.name}</td>
            <td className="zahl">{zeigeBetrag(summe.wertCent)}</td>
            {!schuld && <td className="zahl"><VeraenderungZelle v={summe.veraenderung} /></td>}
            {!schuld && <td className="zahl"><VeraenderungZelle v={summe.zeitraum} /></td>}
            {!schuld && mitErtraegen && <td className="zahl">{zeigeBetrag(summe.ertraegeCent)}</td>}
            {!schuld && <td className="zahl">{anteilText(summe.anteil)}</td>}
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

/** Der Bericht selbst: einfache Tabellen, die auf Papier gut lesbar sind (Stil in `app.css`, `.bericht`). */
export function BerichtInhalt({ b }: { b: BerichtWerte }) {
  const { uebersicht: u, blatt, rebalancing: r } = b;
  return (
    <div className="bericht">
      <header>
        <h1>{b.titel}</h1>
        <p>
          Werte am {zeigeDatum(b.grenzen.stichtag)}
          {b.grenzen.laufend && " (der Zeitraum läuft noch)"} · erstellt am {zeigeDatum(b.erstelltAm)}
        </p>
      </header>

      <section className="bericht-block">
        <h2>Auf einen Blick</h2>
        <p className="bericht-gross">Gesamtvermögen: {zeigeBetrag(u.gesamtCent)}</p>
        <p>
          {veraenderungTitel(b)}: <strong>{veraenderungText(u.imZeitraum)}</strong>
        </p>
        <p className="klein">Die Veränderung zählt nur Kursgewinne, Zinsen und Verluste; eingezahltes und abgehobenes Geld ist herausgerechnet.</p>
        {u.ohneWert > 0 && (
          <p className="klein">
            {u.ohneWert === 1 ? "Eine Anlage hat" : `${u.ohneWert} Anlagen haben`} keinen erfassten Wert und fehlen in den Summen.
          </p>
        )}

        <h2>Aufteilung nach Klasse</h2>
        <table>
          <thead>
            <tr>
              <th>Klasse</th>
              <th className="zahl">Betrag</th>
              <th className="zahl">Anteil</th>
              <th className="balken-spalte" aria-hidden />
            </tr>
          </thead>
          <tbody>
            {u.kacheln.map((k) => (
              <tr key={k.klasse.id}>
                <td>
                  {k.klasse.name}
                  {k.klasse.zaehlt_als === "schuld" && <span className="klein"> (Schulden)</span>}
                </td>
                <td className="zahl">{zeigeBetrag(k.klasse.zaehlt_als === "schuld" ? -k.cent : k.cent)}</td>
                <td className="zahl">{anteilText(k.anteil)}</td>
                <td className="balken-spalte">
                  {k.anteil !== null && (
                    <div
                      className="balken"
                      style={{ width: `${Math.min(100, Math.max(0, Number(k.anteil.toFixed(1))))}%`, background: k.klasse.farbe }}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="bericht-block neue-seite">
        <h2>Meine Anlagen</h2>
        <p className="klein">
          „Seit Kauf“: Wert minus das, was du hineingesteckt hast. „Im Zeitraum“: {veraenderungTitel(b)}.
        </p>
        {blatt.bloecke.map((block) => (
          <AnlagenTabelle key={block.klasse.id} block={block} schuld={false} mitErtraegen={blatt.mitErtraegen} />
        ))}
        {blatt.schulden.map((block) => (
          <AnlagenTabelle key={block.klasse.id} block={block} schuld mitErtraegen={false} />
        ))}
        {b.beendet.length > 0 && (
          <section className="bericht-klasse">
            <h3>In diesem Zeitraum beendet</h3>
            <p className="klein">Diese Anlagen gibt es am Ende des Zeitraums nicht mehr. Was sie im Zeitraum gebracht haben, steckt in der Veränderung oben.</p>
            <table>
              <thead>
                <tr>
                  <th>Anlage</th>
                  <th>Beendet am</th>
                  <th className="zahl">Im Zeitraum</th>
                </tr>
              </thead>
              <tbody>
                {b.beendet.map(({ anlage: a, veraenderungCent }) => (
                  <tr key={a.position.id}>
                    <td>
                      {a.position.name}
                      <div className="klein">
                        {a.konto.bank} · {a.konto.name}
                      </div>
                    </td>
                    <td>{zeigeDatum(a.position.beendet_am!)}</td>
                    <td className="zahl">{veraenderungCent === null ? "–" : zeigeBetrag(veraenderungCent, { vorzeichen: true })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        <table className="bericht-gesamt">
          <tbody>
            {/* Ohne Schulden wären „Vermögen“ und „Gesamtvermögen“ gleich: dann nur die Summe (KAN-318) */}
            {blatt.schuldenCent !== 0 && (
              <>
                <tr>
                  <td>Vermögen</td>
                  <td className="zahl">{zeigeBetrag(blatt.gesamt.wertCent)}</td>
                </tr>
                <tr>
                  <td>Schulden</td>
                  <td className="zahl">{zeigeBetrag(-blatt.schuldenCent)}</td>
                </tr>
              </>
            )}
            <tr>
              <td>
                <strong>Gesamtvermögen</strong>
              </td>
              <td className="zahl">
                <strong>{zeigeBetrag(blatt.nettoCent)}</strong>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      {r && (
        <section className="bericht-block neue-seite">
          <h2>Rebalancing</h2>
          <p className="klein">
            Wie das Geld auf die Töpfe verteilt ist und wie weit das vom Ziel entfernt ist. „Außerhalb“ heißt: weiter weg als die
            erlaubte Abweichung.
          </p>
          <table>
            <thead>
              <tr>
                <th>Topf</th>
                <th className="zahl">Betrag</th>
                <th className="zahl">Anteil</th>
                <th className="zahl">Ziel</th>
                <th className="zahl">Umschichten</th>
                <th>Stand</th>
              </tr>
            </thead>
            <tbody>
              {r.zeilen.map((z) => (
                <tr key={z.topf.id}>
                  <td>{z.topf.name}</td>
                  <td className="zahl">{zeigeBetrag(z.istCent)}</td>
                  <td className="zahl">{anteilText(z.istProzent)}</td>
                  <td className="zahl">
                    {zeigeProzent(z.zielProzent)} ± {zeigeProzent(z.toleranz)}
                  </td>
                  <td className="zahl">
                    {z.differenzCent === 0 ? "nichts" : z.differenzCent > 0 ? `${zeigeBetrag(z.differenzCent)} dazulegen` : `${zeigeBetrag(-z.differenzCent)} herausnehmen`}
                  </td>
                  <td>{z.ausserhalb ? <strong>außerhalb</strong> : "im Rahmen"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!r.zielSumme.eq(100) && (
            <p>
              <strong>Die Zielquoten ergeben zusammen {zeigeProzent(r.zielSumme)}, nicht 100 %.</strong> Die Ziele in Euro stimmen deshalb nicht
              ganz.
            </p>
          )}
          <p className="klein">Schulden zählen hier nicht mit. Die Zielquoten sind so, wie sie heute eingestellt sind.</p>
          {r.ohneTopfCent !== 0 && <p className="klein">{zeigeBetrag(r.ohneTopfCent)} liegen in Anlagearten ohne Topf und zählen hier nicht mit.</p>}
          {r.ohneWert > 0 && (
            <p className="klein">
              {r.ohneWert === 1 ? "Eine Anlage fehlt" : `${r.ohneWert} Anlagen fehlen`} in der Rechnung, weil eine Angabe fehlt.
            </p>
          )}
        </section>
      )}
    </div>
  );
}

export function Bericht({ zurueck }: { zurueck: () => void }) {
  const { stand } = useVerlauf();
  const heute = heuteIso();
  const [periode, setPeriode] = useZeitraum(heute);
  const [daten, setDaten] = useState<BerichtDaten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    berichtDatenLaden()
      .then((d) => {
        setDaten(d);
        setFehler(null);
      })
      .catch((e) => setFehler(fehlertext(e)));
  }, [stand]);

  // Solange der Bericht offen ist, druckt das Programm den Bericht (auch mit Strg+P); die Klasse wirkt nur beim Drucken
  useEffect(() => {
    document.body.classList.add(DRUCKEN);
    return () => document.body.classList.remove(DRUCKEN);
  }, []);

  const bericht = useMemo(() => (daten && periode ? berichtBerechnen(daten, periode, heute) : null), [daten, periode, heute]);
  const fruehestes = useMemo(
    () => (daten ? (daten.anlagen.flatMap((a) => [...a.staende, ...a.buchungen].map((x) => x.datum)).sort()[0] ?? null) : null),
    [daten],
  );

  // „Microsoft Print to PDF“ schlägt den Fenstertitel als Dateinamen vor: „Vermögensbericht Dezember 2026“
  const titel = bericht?.titel;
  useEffect(() => {
    if (!titel) return;
    const vorher = document.title;
    document.title = titel;
    return () => {
      document.title = vorher;
    };
  }, [titel]);

  const kopf = (
    <Group justify="space-between">
      <Title order={2}>Bericht zum Ausdrucken</Title>
      <Button variant="default" onClick={zurueck}>
        Zurück zur Übersicht
      </Button>
    </Group>
  );

  if (fehler) return <Stack>{kopf}<Fehlermeldung>Der Bericht ließ sich nicht laden: {fehler}</Fehlermeldung></Stack>;
  if (!bericht || !periode) return kopf;

  return (
    <Stack gap="lg">
      {kopf}
      <Text>
        Wähl den Monat oder das Jahr und klick auf „Drucken“. Möchtest du eine PDF-Datei statt Papier, wähl im Druckfenster als Drucker
        „Microsoft Print to PDF“ und dann einen Ort zum Speichern.
      </Text>
      <ZeitraumLeiste periode={periode} setPeriode={setPeriode} heute={heute} fruehestes={fruehestes} />
      <Group>
        <Button size="lg" onClick={() => window.print()} disabled={bericht.uebersicht.leer}>
          Drucken
        </Button>
      </Group>
      {bericht.uebersicht.leer ? (
        <Text>Noch keine Anlagen angelegt: Es gibt nichts zu berichten.</Text>
      ) : (
        <Paper withBorder p="xl">
          <BerichtInhalt b={bericht} />
        </Paper>
      )}
      {!bericht.uebersicht.leer &&
        createPortal(
          <div className="bericht-druck">
            <BerichtInhalt b={bericht} />
          </div>,
          document.body,
        )}
    </Stack>
  );
}

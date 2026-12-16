# Vermögensblick

Offline-Vermögensübersicht für Windows: eine einzelne `Vermögensblick.exe`, Daten in einer
verschlüsselten SQLite-Datei daneben. Kein Internet, kein Server, keine Installation.

Gebaut für einen Nutzer, der mit Computern wenig zu tun hat: Er klickt doppelt auf das Desktop-Symbol, gibt ein
Passwort ein und trägt einmal im Monat mit „Werte aktualisieren“ die neuen Stände von Depot,
Festgeld und Tagesgeld ein. Die Oberfläche ist deutsch, duzt, erklärt jedes Fachwort und
lässt Funktionen, die niemand nutzt, unsichtbar. Kurse kommen nicht aus dem Internet, sondern
werden von Hand eingetragen.

Das Projekt ist ein privates Werkzeug und öffentlich nur zum Anschauen. Es gibt keine Lizenz,
alle Rechte sind vorbehalten. Vorgangsnummern wie `KAN-31` verweisen auf das (nicht öffentliche)
Jira-Board.

## Funktionen

- **Sicherheit:** Datenbank mit SQLCipher verschlüsselt, Passwort beim Start,
  Wiederherstellungscode zum Ausdrucken, automatische Sperre. Die App hat keine Netzwerkrechte
  und keine Plugins außer „nur ein Fenster“.
- **Sicherungen:** automatisch beim Start (älter als 20 Stunden), Aufbewahrung 30 Tage
  (je Tag die erste und die letzte Sicherung) + 12 Monate, eigene Sicherung vor jeder Datenbank-Migration. Knopf „Auf USB-Stick sichern“
  (verschlüsselte Kopie mit `schluessel.json` im Ordner `Vermoegensblick-Sicherung` auf dem Stick),
  Hinweis auf der Übersicht, wenn die letzte USB-Sicherung mehr als 30 Tage her ist.
  Wiederherstellen aus einer Liste mit Datum und Gesamtvermögen; der jetzige Stand wird vorher gesichert.
- **Anlagen erfassen:** Konten, Klassen, Typen und eigene Felder frei anlegbar. Startvorschläge sind nur
  Vorschläge. Käufe und Verkäufe je Anlage entweder einfach (Stückzahl + Kaufwert) oder genau
  (einzelne Buchungen). Rückgängig und Papierkorb für jede Änderung.
- **Werte aktualisieren:** Assistent führt Anlage für Anlage durch die monatlichen Stände und
  fragt bei fälligem Festgeld nach Auszahlung oder Verlängerung.
- **Auswertung:** Übersicht mit Gesamtvermögen, Anteilen und Hinweisen (Festgeld fällig,
  Einlagensicherung je Bank). „Meine Anlagen“ als Blatt nach Art oder Bank, wählbarer Zeitraum,
  Jahresvergleich, Verlauf als Diagramm, Zinsrechner für Festgeld. Vermögensbericht für einen Monat
  oder ein Jahr zum Ausdrucken (Übersicht › „Bericht drucken“), als PDF über den Windows-Drucker
  „Microsoft Print to PDF“. Export aller Anlagen als CSV für Excel (Einstellungen › „Export für Excel“).
- **Rebalancing:** Töpfe aus Klassen mit Zielquote (Start 60 % Wertpapiere / 40 % Fest- und
  Tagesgeld, Toleranz ±3 Prozentpunkte), Umschichtbeträge und Rechner „Ich lege Geld an – wohin?“.
- **Bedienung:** einstellbare Schriftgröße, Fragezeichen mit Erklärungen, Fehlerprotokoll ohne
  Beträge und Namen. Knopf „Fehler melden“ unter Einstellungen und in jeder roten Fehlermeldung:
  legt einen Fehlerbericht als Textdatei an (siehe unten).

## Stand

| Phase | Inhalt | Stand |
| --- | --- | --- |
| 1 | Grundgerüst, verschlüsselte Datenbank, Passwort, Migrationen | fertig |
| 2 | Anlagearten, Konten, Anlegen, Werte-Assistent, Buchungen, Rechenregeln | fertig, Test mit dem Nutzer offen |
| 3 | Übersicht, Meine Anlagen, Verlauf, Zeitraum, Vergleich, Zinsen | fertig |
| 4 | Rebalancing, USB-Sicherung, Wiederherstellen, Fehler melden, Export, PDF-Bericht | fertig, Tests von Hand offen |
| 5 | Feinschliff mit dem Nutzer, Hilfe in der App | offen |
| 6 | Zusatzfunktionen | offen |

## Voraussetzungen zum Bauen (nur auf dem Entwicklerrechner)

- Node.js, Rust (MSVC-Toolchain), Visual Studio Build Tools mit C++
- **Strawberry Perl** (für das eingebaute OpenSSL von SQLCipher):
  `winget install StrawberryPerl.StrawberryPerl`
  Perl muss vor dem Git-Perl im `PATH` stehen, z. B. in PowerShell:
  `$env:PATH = "C:\Strawberry\perl\bin;" + $env:PATH`

## Befehle

```powershell
npm install
npm run tauri dev       # Entwicklung; Daten landen in src-tauri/target/debug/Daten
cd src-tauri; cargo test  # Rust-Tests (Schlüssel, Datenbank, Sicherungen, SQLCipher)
npm test                # Vitest: Rechenkern und Datenzugriff
npx tsc --noEmit        # Typprüfung
npm run tauri build     # erzeugt src-tauri/target/release/Vermögensblick.exe
```

Vitest immer über `npm test` starten (Einzeldatei: `npm test -- src/lib/…test.ts`), nicht direkt
mit `npx vitest`: Unter Windows lädt sich Vitest sonst je nach Schreibweise des Laufwerks (`c:` statt
`C:`) doppelt und meldet „no tests“ (KAN-291). `scripts/vitest.mjs` gleicht das aus.

Mit der Umgebungsvariable `VERMOEGENSBLICK_DATEN` lässt sich ein anderer Daten-Ordner
wählen, z. B. für eine Beispiel-Datenbank.

### Beispiel-Datenbank (KAN-31)

Erfundene Konten, Anlagen und Werte zum Entwickeln, Vorführen und für den Prüfstein. Sie liegt
getrennt von echten Daten im Ordner `beispiel-daten` (nicht im Repo).

```powershell
cd src-tauri
cargo run --example beispiel                          # Stichtag heute, Ordner beispiel-daten neben dem Projekt
cargo run --example beispiel -- --stichtag 2026-12-09  # fester Stichtag
cd ..
$env:VERMOEGENSBLICK_DATEN = "$PWD/beispiel-daten"; npm run tauri dev
```

- **Passwort:** `beispiel123`. Der Wiederherstellungscode steht nach dem Erzeugen in der Ausgabe.
- **Reproduzierbar:** Gleicher Stichtag ergibt dieselben Werte. Ohne `--stichtag` gilt heute, damit
  „bald fällig“ und „Stand vom“ zur Vorführung passen.
- **Sicher:** Das Skript ersetzt einen Ordner nur, wenn er leer ist oder schon eine Beispiel-Datenbank
  enthält (Datei `BEISPIEL.txt`). Echte Daten werden nie überschrieben.
- **Anderer Ordner:** `cargo run --example beispiel -- C:\Pfad\zum\Ordner`.
- **Karte „Festgeld fällig“ testen:** Mit einem Stichtag mindestens 20 Tage vor heute ist das
  „Festgeld 1 Jahr“ heute schon fällig, und „Werte aktualisieren“ fragt nach Auszahlung oder Verlängerung.
- **Wie benutzt:** „Zuletzt aktualisiert“ steht auf dem Ende des Vormonats, der Wiederherstellungscode
  gilt als ausgedruckt.
- **Für die fertige Exe** (Prüfstein): den Ordner `beispiel-daten` neben die Exe legen und die Exe mit
  gesetzter Umgebungsvariable starten, z. B. per Verknüpfung auf eine `.cmd`-Datei mit
  `set VERMOEGENSBLICK_DATEN=%~dp0beispiel-daten` und `start "" "%~dp0Vermögensblick.exe"`.

Inhalt (Stichtag = Tag des Erzeugens; „Monat 0“ = Ende des Vormonats):

| Konto | Anlage | Art | Besonderheit |
| --- | --- | --- | --- |
| Nordbank – Depot A | Welt-Aktien ETF | ETF, einfach | Nachkauf vor 10 Monaten |
| | Schwellenländer ETF | ETF, einfach | Sparplan 100 € monatlich, Ausschüttung |
| | Beispiel AG | Aktie, **genau** | 2 Käufe, 1 Verkauf mit Gewinn, Dividende |
| Südbank – Depot B | Mischfonds Ausgewogen | Fonds, einfach | Ausschüttung |
| | APO Vermögensfonds | APO, einfach | zuletzt vor 3 Monaten gepflegt („Stand vom“) |
| | Muster Energy Inc. | Aktie, einfach | in US-Dollar |
| Bank C – Fest- und Tagesgeld | Festgeld 2 Jahre | Festgeld | 60.000 €, läuft noch etwa 4 Monate |
| | Festgeld 1 Jahr | Festgeld | 30.000 €, **in 20 Tagen fällig** |
| | Tagesgeld | Tagesgeld | 2,5 % Zins, zusammen mit dem Festgeld über 100.000 € bei einer Bank |

Wertstände gibt es monatlich über 16 Monate, mit einer Lücke von zwei Monaten (vor 5 und 6 Monaten;
gekauft wird dort trotzdem). Festgeld hat wie in der App nur einen Wertstand (hier am Beginn), weil „Werte aktualisieren“ laufendes Festgeld überspringt.
Der Test `src-tauri/tests/beispiel.rs` prüft diese Punkte.

## Einrichtung auf dem Zielrechner

1. Ordner `Dokumente\Vermögensblick` anlegen, `Vermögensblick.exe` hineinlegen.
2. Verknüpfung „Vermögensblick“ auf den Desktop legen.
3. Beim ersten Start einmal die SmartScreen-Warnung bestätigen („Trotzdem ausführen“).
4. Passwort festlegen, Wiederherstellungscode ausdrucken.

Die Daten liegen in `Dokumente\Vermögensblick\Daten`:

| Datei | Inhalt |
| --- | --- |
| `vermoegensblick.db` | verschlüsselte Datenbank |
| `schluessel.json` | Datenbankschlüssel, verschlüsselt mit Passwort und mit Wiederherstellungscode |
| `Sicherungen\` | automatische Sicherungen, jeweils mit Kopie von `schluessel.json` |
| `Sicherungen\Vor Updates\` | Sicherungen vor jeder Datenbank-Migration, die letzten fünf |
| `Sicherungen\Vor Wiederherstellen\` | Stand vor jeder Wiederherstellung, die letzten fünf |

Exporte für Excel liegen in `Dokumente\Vermögensblick\Export\Vermoegen_JJJJ-MM-TT.csv`
(Semikolon, deutsche Zahlen ohne Tausenderpunkte, UTF-8 mit BOM). Sie sind **nicht** verschlüsselt.

Auf dem USB-Stick liegt `Vermoegensblick-Sicherung\vermoegensblick_JJJJ-MM-TT.db` (eine je Tag,
am selben Tag ersetzt) mit `schluessel.json` daneben.

`vermoegensblick.db` ist ohne `schluessel.json` nicht zu öffnen. Wer Daten von Hand kopiert,
nimmt immer beide Dateien mit. Fehlt `schluessel.json` oder ist sie beschädigt, liest das
Programm automatisch die Kopie aus `Sicherungen\`.

## Fehlerberichte

Die App spricht nie mit dem Internet. Fehler kommen so zum Entwickler:

1. **In der App:** Knopf „Fehler melden“ (Einstellungen › Fehler melden oder in einer roten
   Fehlermeldung). Der Nutzer schreibt einen Satz zu „Was ist passiert?“, sieht den ganzen Bericht
   und speichert ihn. Die Datei `Fehlerbericht_JJJJ-MM-TT.txt` (am selben Tag `_2`, `_3` …) liegt
   im Hauptordner des ersten eingesteckten USB-Sticks, sonst (oder wenn der Stick voll oder
   schreibgeschützt ist) auf dem Desktop. Die App sagt, wo, und erklärt, wie die Datei zu Jan kommt
   (E-Mail-Anhang oder Stick).
2. **Inhalt:** Programm-, Windows- und Datenbankversion, die angezeigte Fehlermeldung, die
   Beschreibung und die letzten 20 Einträge aus `Daten\fehlerprotokoll.txt`. Beschreibung und
   Meldung laufen durch dieselbe Bereinigung wie das Protokoll: Zahlen werden `#`, Text in
   Anführungszeichen `„…“`, Pfade `<Daten>`/`<Benutzer>`. Namen ohne Anführungszeichen im
   freien Text erkennt das Programm nicht; deshalb bittet das Feld darum, keine zu schreiben, und
   der Nutzer sieht den ganzen Bericht vor dem Speichern.
3. **Beim Entwickler:** Aus jedem Bericht wird ein `Bug` in Jira (Projekt KAN) unter dem Epic der
   betroffenen Phase, mit den Labels `fehlerbericht` und `phase-N`, bei Rückmeldung vom Nutzer
   zusätzlich `nutzer-feedback`. Den Bericht als Anhang ans Ticket hängen, die Beschreibung in
   den Ticket-Text übernehmen. Behoben wird auf einem Branch `fix/KAN-<nr>-<kurzname>`.

Ein zweiter Doppelklick auf das Symbol öffnet kein zweites Programm, sondern holt das
offene Fenster nach vorn.

## Aufbau

Tauri 2 (Rust) hinten, React/TypeScript mit Mantine und Mantine Charts vorn.

| Pfad | Inhalt |
| --- | --- |
| `src-tauri/src/crypto.rs` | Schlüsselverwaltung (Argon2id + XChaCha20-Poly1305) |
| `src-tauri/src/db.rs` | Öffnen, Migrationen, Sicherungen, allgemeine Abfragen |
| `src-tauri/src/befehle.rs` | Tauri-Befehle, die die Oberfläche aufrufen kann |
| `src-tauri/src/laufwerke.rs` | USB-Sticks finden (Windows-Schnittstelle direkt, ohne Plugin) |
| `src-tauri/src/protokoll.rs` | Fehlerprotokoll, entfernt Zahlen, Namen und Pfade |
| `src-tauri/src/ablage.rs` | Textdateien mit Datum anlegen, ohne zu überschreiben (Fehlerbericht, Export) |
| `src-tauri/src/fehlerbericht.rs` | Fehlerbericht für „Fehler melden“: Inhalt, Windows-Version, Desktop, Datei anlegen |
| `src-tauri/migrations/` | SQL-Migrationen; nur hinten anhängen, nie ändern |
| `src-tauri/examples/beispiel.rs` | erzeugt die Beispiel-Datenbank |
| `src/lib/rechnen/` | Rechenkern: Wert, Einstand, Veränderung, Zinsen, Dezimalrechnung |
| `src/lib/*.ts` | Rechnung und Prüfung je Bereich (Übersicht, Verlauf, Rebalancing, Anlegen …), mit Tests |
| `src/lib/daten/` | Laden und Speichern; jede Änderung über `aenderungen.ts` (Rückgängig) |
| `src/lib/db.ts` | Zugriff der Oberfläche auf die Befehle |
| `src/screens/` | Fenster und Reiter (Übersicht, Meine Anlagen, Verlauf, Rebalancing, Einstellungen …) |
| `src/komponenten/` | gemeinsame Bausteine (Bedienung, Erklärungen, Zeitraum, Fehlergrenze, Fehler melden) |

Regeln im Code:

- Beträge als ganze Cent (Integer), Stückzahl und Kurs als Dezimaltext. Kommazahlen als
  SQL-Parameter werden abgelehnt.
- Bestand, Einstand, Gewinn und Anteile werden immer berechnet, nie gespeichert.
- Texte für den Nutzer auf Deutsch in Du-Form, Fachwörter nur mit Erklärung.

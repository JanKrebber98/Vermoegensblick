# Vermögensblick

Offline-Vermögensübersicht: eine einzelne `Vermögensblick.exe`, Daten in einer
verschlüsselten SQLite-Datei daneben. Kein Internet, kein Server, keine Installation.

## Stand

Phase 1 (Grundgerüst):

- Tauri 2 + React/TypeScript + Mantine
- Verschlüsselte Datenbank (SQLCipher über `rusqlite`, OpenSSL eingebaut)
- Passwort beim Start, Wiederherstellungscode zum Ausdrucken, Passwort ändern
- Schema Version 1 mit allen Tabellen aus dem Plan, Startvorschläge für Klassen und Typen
- Migrationen über `PRAGMA user_version`, Sicherung vor jeder Migration
- Automatische Sicherung beim Start (älter als 20 Stunden), Aufbewahrung 30 Tage + 12 Monate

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

`vermoegensblick.db` ist ohne `schluessel.json` nicht zu öffnen. Wer Daten von Hand kopiert,
nimmt immer beide Dateien mit. Fehlt `schluessel.json` oder ist sie beschädigt, liest das
Programm automatisch die Kopie aus `Sicherungen\`.

Ein zweiter Doppelklick auf das Symbol öffnet kein zweites Programm, sondern holt das
offene Fenster nach vorn.

## Aufbau

| Pfad | Inhalt |
| --- | --- |
| `src-tauri/src/crypto.rs` | Schlüsselverwaltung (Argon2id + XChaCha20-Poly1305) |
| `src-tauri/src/db.rs` | Öffnen, Migrationen, Sicherungen, allgemeine Abfragen |
| `src-tauri/src/befehle.rs` | Tauri-Befehle, die die Oberfläche aufrufen kann |
| `src-tauri/migrations/` | SQL-Migrationen; nur hinten anhängen, nie ändern |
| `src/lib/db.ts` | Zugriff der Oberfläche auf die Befehle |
| `src/screens/` | Einrichten, Anmelden, Hauptfenster, Einstellungen |

Regeln im Code: Beträge als ganze Cent (Integer), Stückzahl und Kurs als Dezimaltext.
Kommazahlen als SQL-Parameter werden abgelehnt.

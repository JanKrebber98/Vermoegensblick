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

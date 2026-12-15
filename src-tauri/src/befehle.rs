//! Tauri-Befehle: die einzige Schnittstelle zwischen Oberfläche und Datenbank.

use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use rusqlite::Connection;
use serde::Serialize;
use serde_json::{Map, Value as JsonValue};
use tauri::State;

use crate::crypto::{self, DbKey, Schluesseldatei};
use crate::db::{self, Befehl, Ergebnis, Sicherung, DB_DATEI, SCHLUESSEL_DATEI, SICHERUNGS_ORDNER};
use crate::laufwerke::{self, Laufwerk};
use crate::protokoll;

pub struct Sitzung {
    pub conn: Connection,
}

pub struct AppZustand {
    pub daten_ordner: PathBuf,
    pub sitzung: Mutex<Option<Sitzung>>,
    /// Hält Einrichten, Anmelden und Schlüsseländerungen gegenseitig aus. Ohne diese Sperre
    /// könnten zwei gleichzeitige `einrichten`-Aufrufe (doppeltes Enter) die Schlüsseldatei
    /// mit einem Schlüssel überschreiben, der nicht zur Datenbank passt.
    vorgang: Mutex<()>,
    /// Letzte nicht-blockierende Warnung, z. B. eine fehlgeschlagene automatische Sicherung.
    warnung: Mutex<Option<String>>,
}

/// Legt eine Datei neu an (nie überschreiben) und füllt sie. Scheitert das Füllen (z. B. Platte voll),
/// wird die halbe Datei wieder entfernt: Sonst gälte das Programm als eingerichtet und ließe sich
/// weder einrichten noch öffnen (KAN-302).
fn neu_anlegen(pfad: &std::path::Path, fuellen: impl FnOnce(&mut std::fs::File) -> std::io::Result<()>) -> Result<(), String> {
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(pfad)
        .map_err(|e| format!("Schlüsseldatei nicht anlegbar: {e}"))?;
    if let Err(e) = fuellen(&mut f) {
        drop(f);
        let _ = std::fs::remove_file(pfad);
        return Err(format!("Schlüsseldatei nicht geschrieben: {e}"));
    }
    Ok(())
}

const GESPERRT: &str = "Die Datenbank ist gesperrt. Bitte zuerst anmelden.";

fn sperre<T>(m: &Mutex<T>) -> Result<std::sync::MutexGuard<'_, T>, String> {
    m.lock().map_err(|_| "Interne Sperre defekt. Bitte das Programm neu starten.".to_string())
}

impl AppZustand {
    pub fn neu() -> Result<Self, String> {
        Ok(Self {
            daten_ordner: db::daten_ordner().map_err(|e| e.to_string())?,
            sitzung: Mutex::new(None),
            vorgang: Mutex::new(()),
            warnung: Mutex::new(None),
        })
    }

    fn schluessel_pfad(&self) -> PathBuf {
        self.daten_ordner.join(SCHLUESSEL_DATEI)
    }

    fn schluessel_alt_pfad(&self) -> PathBuf {
        self.daten_ordner.join("schluessel.json.alt")
    }

    fn schluessel_sicherung_pfad(&self) -> PathBuf {
        self.daten_ordner.join(SICHERUNGS_ORDNER).join(SCHLUESSEL_DATEI)
    }

    fn db_pfad(&self) -> PathBuf {
        self.daten_ordner.join(DB_DATEI)
    }

    /// Orte, an denen eine Schlüsseldatei liegen kann, in der Reihenfolge, in der sie gelesen werden.
    fn schluessel_orte(&self) -> [PathBuf; 3] {
        [self.schluessel_pfad(), self.schluessel_alt_pfad(), self.schluessel_sicherung_pfad()]
    }

    fn schluessel_vorhanden(&self) -> bool {
        self.schluessel_orte().iter().any(|p| p.exists())
    }

    /// Liest die erste lesbare Schlüsseldatei: die aktuelle, sonst die vorherige, sonst die
    /// Kopie in den Sicherungen (z. B. nach einem Stromausfall beim Schreiben).
    fn schluessel_lesen(&self) -> Result<Schluesseldatei, String> {
        let mut letzter_fehler = String::from("Keine Schlüsseldatei gefunden.");
        for pfad in self.schluessel_orte() {
            match std::fs::read_to_string(&pfad) {
                Ok(text) => match serde_json::from_str(&text) {
                    Ok(datei) => return Ok(datei),
                    Err(e) => letzter_fehler = format!("{} beschädigt: {e}", pfad.display()),
                },
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => letzter_fehler = format!("{} nicht lesbar: {e}", pfad.display()),
            }
        }
        Err(letzter_fehler)
    }

    /// Erste Schlüsseldatei: nur anlegen, nie überschreiben.
    fn schluessel_neu_schreiben(&self, datei: &Schluesseldatei) -> Result<(), String> {
        let json = serde_json::to_string_pretty(datei).map_err(|e| e.to_string())?;
        neu_anlegen(&self.schluessel_pfad(), |f| {
            f.write_all(json.as_bytes())?;
            f.sync_all()
        })
    }

    /// Ersetzt die Schlüsseldatei sicher: neue Datei vollständig auf die Platte schreiben,
    /// die bisherige als `.alt` behalten, dann umbenennen. Die Kopie in den Sicherungen
    /// wird mit aktualisiert, damit dort kein altes Passwort gültig bleibt.
    fn schluessel_ersetzen(&self, datei: &Schluesseldatei) -> Result<(), String> {
        let json = serde_json::to_string_pretty(datei).map_err(|e| e.to_string())?;
        let tmp = self.daten_ordner.join("schluessel.json.neu");
        {
            let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
            f.write_all(json.as_bytes()).map_err(|e| e.to_string())?;
            f.sync_all().map_err(|e| e.to_string())?;
        }
        if self.schluessel_pfad().exists() {
            std::fs::copy(self.schluessel_pfad(), self.schluessel_alt_pfad()).map_err(|e| e.to_string())?;
        }
        std::fs::rename(&tmp, self.schluessel_pfad()).map_err(|e| e.to_string())?;
        let vor_updates = self.daten_ordner.join(SICHERUNGS_ORDNER).join(db::VOR_UPDATE_ORDNER).join(SCHLUESSEL_DATEI);
        for kopie in [self.schluessel_sicherung_pfad(), vor_updates] {
            if kopie.exists() {
                std::fs::copy(self.schluessel_pfad(), &kopie).map_err(|e| e.to_string())?;
            }
        }
        // Die `.alt`-Datei enthält noch das alte Passwort. Sie wird nur für den Moment des
        // Umbenennens gebraucht und danach entfernt.
        let _ = std::fs::remove_file(self.schluessel_alt_pfad());
        Ok(())
    }

    /// Schreibt einen unerwarteten Fehler ins Fehlerprotokoll (KAN-276).
    pub fn protokollieren(&self, quelle: &str, meldung: &str) {
        protokoll::schreiben(&self.daten_ordner, quelle, meldung, None);
    }

    /// Gibt das Ergebnis unverändert weiter und schreibt einen Fehler vorher ins Protokoll.
    /// „Gesperrt“ ist erwartet (automatisches Sperren, während noch eine Abfrage läuft).
    fn mitschreiben<T>(&self, quelle: &str, r: Result<T, String>) -> Result<T, String> {
        if let Err(e) = &r {
            if e != GESPERRT {
                self.protokollieren(quelle, e);
            }
        }
        r
    }

    /// Fehler beim Entschlüsseln: falsches Passwort oder falscher Code sind erwartet, alles andere
    /// (Schlüsseldatei beschädigt, keine Zufallszahlen) kommt ins Protokoll.
    fn krypto<T>(&self, quelle: &str, r: Result<T, crypto::KryptoFehler>) -> Result<T, String> {
        r.map_err(|e| {
            let text = e.to_string();
            if !matches!(e, crypto::KryptoFehler::FalschesPasswort | crypto::KryptoFehler::FalscherCode) {
                self.protokollieren(quelle, &text);
            }
            text
        })
    }

    fn warnen(&self, text: String) {
        eprintln!("{text}");
        self.protokollieren("warnung", &text);
        if let Ok(mut w) = self.warnung.lock() {
            *w = Some(text);
        }
    }

    /// Migriert und sichert eine geöffnete Datenbank und macht sie zur aktiven Sitzung.
    fn sitzung_starten(&self, mut conn: Connection) -> Result<(), String> {
        let version = db::schemaversion(&conn).map_err(|e| e.to_string())?;
        if version > 0 && version < db::ziel_schemaversion() {
            // Diese Sicherung ist Pflicht: ohne sie keine Migration.
            db::sichern_vor_migration(&conn, &self.daten_ordner, version)
                .map_err(|e| format!("Sicherung vor dem Update fehlgeschlagen, es wurde nichts geändert: {e}"))?;
        }
        db::migrieren(&mut conn).map_err(|e| e.to_string())?;
        // Die tägliche Sicherung darf scheitern (Platte voll, Datei gesperrt), ohne den Nutzer auszusperren.
        if let Err(e) = db::sichern_falls_faellig(&conn, &self.daten_ordner) {
            self.warnen(format!("Die automatische Sicherung ist fehlgeschlagen: {e}"));
        }
        *sperre(&self.sitzung)? = Some(Sitzung { conn });
        Ok(())
    }

    fn anmelden(&self, key: DbKey) -> Result<(), String> {
        let r = db::oeffnen(&self.db_pfad(), &key)
            .map_err(|e| e.to_string())
            .and_then(|conn| self.sitzung_starten(conn));
        self.mitschreiben("anmelden", r)
    }

    fn ist_entsperrt(&self) -> Result<bool, String> {
        Ok(sperre(&self.sitzung)?.is_some())
    }

    fn mit_sitzung<T>(&self, f: impl FnOnce(&mut Sitzung) -> Result<T, String>) -> Result<T, String> {
        let mut guard = sperre(&self.sitzung)?;
        let sitzung = guard.as_mut().ok_or(GESPERRT)?;
        f(sitzung)
    }

    /// Prüft vor dem Einrichten, ob im Daten-Ordner geschrieben werden darf
    /// (z. B. nicht unter `C:\Program Files`).
    fn ordner_beschreibbar(&self) -> Result<(), String> {
        let hinweis = |e: std::io::Error| {
            format!(
                "Im Ordner {} kann nicht gespeichert werden ({e}). Bitte Vermögensblick.exe in einen eigenen Ordner unter Dokumente legen.",
                self.daten_ordner.display()
            )
        };
        std::fs::create_dir_all(&self.daten_ordner).map_err(hinweis)?;
        let probe = self.daten_ordner.join(".schreibprobe");
        std::fs::write(&probe, b"ok").map_err(hinweis)?;
        let _ = std::fs::remove_file(probe);
        Ok(())
    }
}

#[derive(Serialize)]
pub struct Status {
    /// `neu` | `gesperrt` | `entsperrt` | `schluessel_fehlt` | `daten_fehlen`
    zustand: &'static str,
    daten_ordner: String,
    warnung: Option<String>,
}

#[tauri::command]
pub fn status(zustand: State<'_, AppZustand>) -> Result<Status, String> {
    let schluessel = zustand.schluessel_vorhanden();
    let daten = zustand.db_pfad().exists();
    let z = if zustand.ist_entsperrt()? {
        "entsperrt"
    } else {
        match (schluessel, daten) {
            (false, false) => "neu",
            (true, true) => "gesperrt",
            (false, true) => "schluessel_fehlt",
            (true, false) => "daten_fehlen",
        }
    };
    Ok(Status {
        zustand: z,
        daten_ordner: zustand.daten_ordner.display().to_string(),
        warnung: sperre(&zustand.warnung)?.take(),
    })
}

/// Erster Start: Passwort festlegen. Gibt den Wiederherstellungscode zurück.
#[tauri::command]
pub async fn einrichten(zustand: State<'_, AppZustand>, passwort: String) -> Result<String, String> {
    if passwort.chars().count() < 6 {
        return Err("Das Passwort muss mindestens 6 Zeichen haben.".into());
    }
    let _v = sperre(&zustand.vorgang)?;
    // Unter der Sperre prüfen: ein zweiter Aufruf sieht die Dateien des ersten.
    if zustand.schluessel_vorhanden() || zustand.db_pfad().exists() {
        return Err("Es sind bereits Daten vorhanden. Bitte mit dem Passwort anmelden.".into());
    }
    zustand.mitschreiben("einrichten", zustand.ordner_beschreibbar())?;
    let e = zustand.krypto("einrichten", crypto::einrichten(&passwort))?;
    zustand.mitschreiben("einrichten", zustand.schluessel_neu_schreiben(&e.datei))?;
    let ergebnis = db::anlegen(&zustand.db_pfad(), &e.db_key)
        .map_err(|e| e.to_string())
        .and_then(|conn| zustand.sitzung_starten(conn));
    if let Err(fehler) = ergebnis {
        // Halb eingerichtet ist schlimmer als gar nicht: alles zurück auf Anfang.
        *sperre(&zustand.sitzung)? = None;
        let _ = std::fs::remove_file(zustand.db_pfad());
        let _ = std::fs::remove_file(zustand.schluessel_pfad());
        let _ = std::fs::remove_dir_all(zustand.daten_ordner.join(SICHERUNGS_ORDNER));
        let text = format!("Einrichten fehlgeschlagen, bitte erneut versuchen: {fehler}");
        zustand.protokollieren("einrichten", &text);
        return Err(text);
    }
    Ok(e.wiederherstellungscode)
}

#[tauri::command]
pub async fn entsperren(zustand: State<'_, AppZustand>, passwort: String) -> Result<(), String> {
    let _v = sperre(&zustand.vorgang)?;
    if zustand.ist_entsperrt()? {
        return Ok(());
    }
    let datei = zustand.mitschreiben("anmelden", zustand.schluessel_lesen())?;
    let key = zustand.krypto("anmelden", crypto::mit_passwort(&datei, &passwort))?;
    zustand.anmelden(key)
}

/// Passwort vergessen: mit dem Wiederherstellungscode anmelden und ein neues Passwort setzen.
#[tauri::command]
pub async fn mit_code_entsperren(
    zustand: State<'_, AppZustand>,
    code: String,
    neues_passwort: String,
) -> Result<(), String> {
    if neues_passwort.chars().count() < 6 {
        return Err("Das neue Passwort muss mindestens 6 Zeichen haben.".into());
    }
    let _v = sperre(&zustand.vorgang)?;
    let mut datei = zustand.mitschreiben("anmelden mit code", zustand.schluessel_lesen())?;
    let key = zustand.krypto("anmelden mit code", crypto::mit_code(&datei, &code))?;
    let r = (|| {
        // Erst prüfen, dass die Datenbank mit diesem Schlüssel aufgeht, dann das Passwort ändern.
        let conn = db::oeffnen(&zustand.db_pfad(), &key).map_err(|e| e.to_string())?;
        crypto::passwort_setzen(&mut datei, &key, &neues_passwort).map_err(|e| e.to_string())?;
        zustand.schluessel_ersetzen(&datei)?;
        if zustand.ist_entsperrt()? {
            return Ok(());
        }
        zustand.sitzung_starten(conn)
    })();
    zustand.mitschreiben("anmelden mit code", r)
}

#[tauri::command]
pub async fn passwort_aendern(
    zustand: State<'_, AppZustand>,
    altes: String,
    neues: String,
) -> Result<(), String> {
    if neues.chars().count() < 6 {
        return Err("Das neue Passwort muss mindestens 6 Zeichen haben.".into());
    }
    let _v = sperre(&zustand.vorgang)?;
    let mut datei = zustand.mitschreiben("passwort aendern", zustand.schluessel_lesen())?;
    let key = zustand.krypto("passwort aendern", crypto::mit_passwort(&datei, &altes))?;
    let r = crypto::passwort_setzen(&mut datei, &key, &neues)
        .map_err(|e| e.to_string())
        .and_then(|_| zustand.schluessel_ersetzen(&datei));
    zustand.mitschreiben("passwort aendern", r)
}

/// Neuer Wiederherstellungscode (z. B. wenn der alte nie ausgedruckt wurde). Der alte wird ungültig.
#[tauri::command]
pub async fn neuer_wiederherstellungscode(zustand: State<'_, AppZustand>, passwort: String) -> Result<String, String> {
    let _v = sperre(&zustand.vorgang)?;
    let mut datei = zustand.mitschreiben("neuer code", zustand.schluessel_lesen())?;
    let key = zustand.krypto("neuer code", crypto::mit_passwort(&datei, &passwort))?;
    let r = crypto::code_erneuern(&mut datei, &key)
        .map_err(|e| e.to_string())
        .and_then(|code| zustand.schluessel_ersetzen(&datei).map(|_| code));
    zustand.mitschreiben("neuer code", r)
}

// Die folgenden Befehle laufen nicht auf dem Haupt-Thread (`async`), damit z. B. eine
// Sicherung die Oberfläche nicht einfriert.

#[tauri::command(async)]
pub fn abfrage(zustand: State<'_, AppZustand>, befehl: Befehl) -> Result<Vec<Map<String, JsonValue>>, String> {
    let r = zustand.mit_sitzung(|s| db::abfrage(&s.conn, &befehl).map_err(|e| e.to_string()));
    zustand.mitschreiben("befehl abfrage", r)
}

#[tauri::command(async)]
pub fn ausfuehren(zustand: State<'_, AppZustand>, befehle: Vec<Befehl>) -> Result<Vec<Ergebnis>, String> {
    let r = zustand.mit_sitzung(|s| db::ausfuehren(&mut s.conn, &befehle).map_err(|e| e.to_string()));
    zustand.mitschreiben("befehl ausfuehren", r)
}

#[tauri::command(async)]
pub fn sichern(zustand: State<'_, AppZustand>) -> Result<Sicherung, String> {
    let ordner = zustand.daten_ordner.join(SICHERUNGS_ORDNER);
    let r = zustand.mit_sitzung(|s| {
        let sicherung = db::sichern(&s.conn, &zustand.daten_ordner, &ordner).map_err(|e| e.to_string())?;
        // Aufräumen darf scheitern, die Sicherung ist trotzdem gültig.
        let _ = db::aufraeumen(&ordner);
        Ok(sicherung)
    });
    zustand.mitschreiben("sicherung", r)
}

#[tauri::command(async)]
pub fn sicherungen(zustand: State<'_, AppZustand>) -> Result<Vec<Sicherung>, String> {
    let r = db::sicherungen_auflisten(&zustand.daten_ordner.join(SICHERUNGS_ORDNER)).map_err(|e| e.to_string());
    zustand.mitschreiben("sicherungen", r)
}

/// Schlüssel in `einstellung`: Tag der letzten USB-Sicherung (`JJJJ-MM-TT`), für den Hinweis auf der Übersicht.
pub const USB_SICHERUNG_AM: &str = "usb_sicherung_am";

/// Eingesteckte USB-Sticks (KAN-68). Eine leere Liste ist kein Fehler: dann bittet die Oberfläche um den Stick.
#[tauri::command(async)]
pub fn usb_laufwerke() -> Vec<Laufwerk> {
    laufwerke::wechseldatentraeger()
}

/// Sichert auf den USB-Stick mit diesem Buchstaben und merkt sich den Tag. Nur ein gerade eingesteckter
/// Wechseldatenträger wird angenommen, kein beliebiger Pfad aus der Oberfläche.
#[tauri::command(async)]
pub fn usb_sichern(zustand: State<'_, AppZustand>, laufwerk: String) -> Result<Sicherung, String> {
    // Stick inzwischen abgezogen: erwartet, kommt nicht ins Protokoll
    let lw = laufwerke::finden(&laufwerk).ok_or(STICK_WEG)?;
    // Wird der Stick mittendrin abgezogen, kein Windows-Fenster „Kein Datenträger“
    let _still = laufwerke::OhneFehlerfenster::an();
    let r = zustand.mit_sitzung(|s| {
        Ok(usb_sichern_in(&s.conn, &zustand.daten_ordner, &lw.wurzel(), chrono::Local::now().date_naive()).map_err(|f| match f {
            UsbFehler::Sicherung(e) => match erwarteter_usb_fehler(&e) {
                Some(text) => UsbMeldung::Erwartet(text.into()),
                None if laufwerke::finden(&lw.buchstabe).is_none() => UsbMeldung::Erwartet(STICK_WEG.into()),
                None => UsbMeldung::Unerwartet(e.to_string()),
            },
            UsbFehler::Datum(text) => UsbMeldung::Unerwartet(text),
        }))
    });
    match r {
        Ok(Ok(s)) => Ok(s),
        Ok(Err(UsbMeldung::Erwartet(text))) => Err(text),
        Ok(Err(UsbMeldung::Unerwartet(text))) => zustand.mitschreiben("usb sicherung", Err(text)),
        Err(e) => zustand.mitschreiben("usb sicherung", Err(e)),
    }
}

const STICK_WEG: &str = "Der USB-Stick ist nicht mehr da. Bitte steck ihn wieder ein und versuch es noch einmal.";

#[derive(Debug)]
enum UsbFehler {
    Sicherung(db::DbFehler),
    Datum(String),
}

/// Erwartet (voll, schreibgeschützt, abgezogen): verständliche Meldung, nicht ins Protokoll.
enum UsbMeldung {
    Erwartet(String),
    Unerwartet(String),
}

/// Meldung für Fehler, die am Stick liegen und nicht am Programm; `None` für alles andere.
fn erwarteter_usb_fehler(e: &db::DbFehler) -> Option<&'static str> {
    use rusqlite::ErrorCode;
    use std::io::ErrorKind;
    const VOLL: &str = "Auf dem USB-Stick ist nicht genug Platz. Lösch dort alte Dateien oder nimm einen anderen Stick.";
    const GESCHUETZT: &str =
        "Auf den USB-Stick lässt sich nicht schreiben. Vielleicht ist er schreibgeschützt: Manche Sticks haben dafür einen kleinen Schieber an der Seite.";
    match e {
        db::DbFehler::Datei(io) => match io.kind() {
            ErrorKind::StorageFull => Some(VOLL),
            ErrorKind::ReadOnlyFilesystem | ErrorKind::PermissionDenied => Some(GESCHUETZT),
            _ => None,
        },
        db::DbFehler::Sql(s) => match s.sqlite_error_code() {
            Some(ErrorCode::DiskFull) => Some(VOLL),
            Some(ErrorCode::ReadOnly) => Some(GESCHUETZT),
            _ => None,
        },
        _ => None,
    }
}

fn usb_sichern_in(conn: &Connection, daten_ordner: &std::path::Path, wurzel: &std::path::Path, tag: chrono::NaiveDate) -> Result<Sicherung, UsbFehler> {
    let sicherung = db::auf_laufwerk_sichern(conn, daten_ordner, wurzel, tag).map_err(UsbFehler::Sicherung)?;
    conn.execute(
        "INSERT INTO einstellung (schluessel, wert) VALUES (?1, ?2) ON CONFLICT(schluessel) DO UPDATE SET wert = excluded.wert",
        [USB_SICHERUNG_AM, &tag.format("%Y-%m-%d").to_string()],
    )
    .map_err(|e| UsbFehler::Datum(format!("Die Sicherung liegt auf dem Stick, aber das Datum ließ sich nicht merken: {e}")))?;
    Ok(sicherung)
}

/// Fehler aus der Oberfläche (Absturz, unbehandelte Promise) ins Protokoll; scheitert nie.
#[tauri::command(async)]
pub fn fehler_melden(zustand: State<'_, AppZustand>, quelle: String, meldung: String, stapel: Option<String>) {
    protokoll::schreiben(&zustand.daten_ordner, &quelle, &meldung, stapel.as_deref());
}

#[tauri::command]
pub fn sperren(zustand: State<'_, AppZustand>) -> Result<(), String> {
    *sperre(&zustand.sitzung)? = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn zustand(ordner: &std::path::Path) -> AppZustand {
        AppZustand {
            daten_ordner: ordner.to_path_buf(),
            sitzung: Mutex::new(None),
            vorgang: Mutex::new(()),
            warnung: Mutex::new(None),
        }
    }

    #[test]
    fn erwartete_fehler_kommen_nicht_ins_protokoll() {
        let ordner = tempfile::tempdir().unwrap();
        let z = zustand(ordner.path());
        let r: Result<(), String> = z.krypto("anmelden", Err(crypto::KryptoFehler::FalschesPasswort));
        assert_eq!(r.unwrap_err(), "Das Passwort ist falsch.");
        let _ = z.krypto::<()>("anmelden mit code", Err(crypto::KryptoFehler::FalscherCode));
        let _ = z.mitschreiben::<()>("befehl abfrage", Err(GESPERRT.into()));
        let _ = z.mit_sitzung(|_| Ok(()));
        assert_eq!(protokoll::lesen(ordner.path()), "");
    }

    #[test]
    fn unerwartete_fehler_kommen_ins_protokoll_und_bleiben_unveraendert() {
        let ordner = tempfile::tempdir().unwrap();
        let z = zustand(ordner.path());
        let r = z.krypto::<()>("anmelden", Err(crypto::KryptoFehler::Beschaedigt("Feld fehlt".into())));
        assert_eq!(r.unwrap_err(), "Die Schlüsseldatei ist beschädigt: Feld fehlt");
        let r = z.mitschreiben::<()>("befehl ausfuehren", Err("Datenbankfehler: UNIQUE constraint failed: konto.name".into()));
        assert_eq!(r.unwrap_err(), "Datenbankfehler: UNIQUE constraint failed: konto.name");
        let inhalt = protokoll::lesen(ordner.path());
        assert_eq!(inhalt.lines().count(), 2, "{inhalt}");
        assert!(inhalt.contains("| anmelden | Die Schlüsseldatei ist beschädigt: Feld fehlt"));
        assert!(inhalt.contains("| befehl ausfuehren | Datenbankfehler: UNIQUE constraint failed: konto.name"));
    }

    #[test]
    fn halbe_schluesseldatei_wird_entfernt() {
        let ordner = tempfile::tempdir().unwrap();
        let pfad = ordner.path().join(SCHLUESSEL_DATEI);
        let r = neu_anlegen(&pfad, |f| {
            f.write_all(b"{\"halb")?;
            Err(std::io::Error::other("Platte voll"))
        });
        assert_eq!(r.unwrap_err(), "Schlüsseldatei nicht geschrieben: Platte voll");
        assert!(!pfad.exists(), "die halbe Datei muss weg sein");
        // Gelingt das Schreiben, bleibt sie; eine vorhandene Datei wird nie überschrieben oder gelöscht
        neu_anlegen(&pfad, |f| f.write_all(b"ganz")).unwrap();
        assert!(neu_anlegen(&pfad, |_| Err(std::io::Error::other("x"))).is_err());
        assert_eq!(std::fs::read(&pfad).unwrap(), b"ganz");
    }

    #[test]
    fn usb_sicherung_merkt_sich_den_tag() {
        let daten = tempfile::tempdir().unwrap();
        let stick = tempfile::tempdir().unwrap();
        let key: DbKey = [3u8; 32];
        let mut conn = db::anlegen(&daten.path().join(DB_DATEI), &key).unwrap();
        db::migrieren(&mut conn).unwrap();
        std::fs::write(daten.path().join(SCHLUESSEL_DATEI), "{}").unwrap();
        let am = |conn: &Connection| -> Option<String> {
            conn.query_row("SELECT wert FROM einstellung WHERE schluessel = ?1", [USB_SICHERUNG_AM], |r| r.get(0)).ok()
        };
        assert_eq!(am(&conn), None);
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        let s = usb_sichern_in(&conn, daten.path(), stick.path(), tag).unwrap();
        assert_eq!(s.datei, "vermoegensblick_2026-12-15.db");
        assert_eq!(am(&conn).as_deref(), Some("2026-12-15"));
        usb_sichern_in(&conn, daten.path(), stick.path(), tag.succ_opt().unwrap()).unwrap();
        assert_eq!(am(&conn).as_deref(), Some("2026-12-16"));

        // Scheitert die Sicherung, bleibt das alte Datum stehen
        let kein_laufwerk = daten.path().join("abgezogen");
        std::fs::write(&kein_laufwerk, b"").unwrap();
        assert!(usb_sichern_in(&conn, daten.path(), &kein_laufwerk, tag.succ_opt().unwrap().succ_opt().unwrap()).is_err());
        assert_eq!(am(&conn).as_deref(), Some("2026-12-16"));
    }

    #[test]
    fn abbruch_laesst_die_vorige_usb_sicherung_heil() {
        let daten = tempfile::tempdir().unwrap();
        let stick = tempfile::tempdir().unwrap();
        let key: DbKey = [4u8; 32];
        let mut conn = db::anlegen(&daten.path().join(DB_DATEI), &key).unwrap();
        db::migrieren(&mut conn).unwrap();
        std::fs::write(daten.path().join(SCHLUESSEL_DATEI), "{}").unwrap();
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        let s = usb_sichern_in(&conn, daten.path(), stick.path(), tag).unwrap();
        let datei = stick.path().join(db::USB_ORDNER).join(&s.datei);
        let vorher = std::fs::read(&datei).unwrap();

        // Am selben Tag neuer Stand, aber die Schlüsseldatei lässt sich nicht kopieren: Abbruch mittendrin
        conn.execute("INSERT INTO konto (profil_id, bank, name) VALUES (1, 'Sparkasse', 'Tagesgeld')", []).unwrap();
        std::fs::remove_file(daten.path().join(SCHLUESSEL_DATEI)).unwrap();
        assert!(usb_sichern_in(&conn, daten.path(), stick.path(), tag).is_err());
        assert_eq!(std::fs::read(&datei).unwrap(), vorher, "die vorige Sicherung bleibt unverändert");
        assert!(db::oeffnen(&datei, &key).is_ok());
    }

    #[test]
    fn voller_oder_geschuetzter_stick_ist_erwartet() {
        use std::io::{Error, ErrorKind};
        let io = |k: ErrorKind| db::DbFehler::Datei(Error::from(k));
        assert!(erwarteter_usb_fehler(&io(ErrorKind::StorageFull)).unwrap().contains("nicht genug Platz"));
        assert!(erwarteter_usb_fehler(&io(ErrorKind::ReadOnlyFilesystem)).unwrap().contains("schreibgeschützt"));
        assert!(erwarteter_usb_fehler(&io(ErrorKind::PermissionDenied)).unwrap().contains("schreibgeschützt"));
        let sql = |code: i32| db::DbFehler::Sql(rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(code), None));
        assert!(erwarteter_usb_fehler(&sql(rusqlite::ffi::SQLITE_FULL)).unwrap().contains("nicht genug Platz"));
        assert!(erwarteter_usb_fehler(&sql(rusqlite::ffi::SQLITE_READONLY)).unwrap().contains("schreibgeschützt"));
        // Alles andere ist unerwartet und kommt ins Protokoll
        assert!(erwarteter_usb_fehler(&io(ErrorKind::InvalidData)).is_none());
        assert!(erwarteter_usb_fehler(&sql(rusqlite::ffi::SQLITE_CORRUPT)).is_none());
        assert!(erwarteter_usb_fehler(&db::DbFehler::FalscherSchluessel).is_none());
    }

    #[test]
    fn schluesselfehler_ohne_schluessel_in_der_meldung() {
        // KAN-301: Keine Fehlermeldung beim Öffnen enthält den Schlüssel oder den SQL-Text dazu
        let ordner = tempfile::tempdir().unwrap();
        let pfad = ordner.path().join("kaputt.db");
        std::fs::write(&pfad, b"keine Datenbank").unwrap();
        let key: DbKey = [7u8; 32];
        let fehler = db::oeffnen(&pfad, &key).err().map(|e| e.to_string()).unwrap_or_default();
        assert!(!fehler.contains(&hex::encode(key)), "{fehler}");
        assert!(!fehler.contains("PRAGMA"), "{fehler}");
    }
}

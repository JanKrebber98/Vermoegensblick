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
use crate::{ablage, fehlerbericht, protokoll};

pub struct Sitzung {
    pub conn: Connection,
    /// Schlüssel der offenen Datenbank: öffnet auch alle Sicherungen (KAN-69)
    key: DbKey,
}

/// Zuletzt gelesene Sicherung (KAN-69). Eine Sicherung mit älterem Schema wird dafür als
/// verschlüsselte Kopie im Temp-Ordner auf den aktuellen Stand gebracht; die Kopie verschwindet
/// mit diesem Wert.
struct Lesend {
    ort: db::Ort,
    datei: String,
    conn: Connection,
    _kopie: Option<tempfile_ordner::Ordner>,
}

/// Temporärer Ordner, der beim Verwerfen gelöscht wird.
mod tempfile_ordner {
    const PRAEFIX: &str = "vermoegensblick-lesen-";

    pub struct Ordner(pub std::path::PathBuf);

    /// Reste eines früheren Programmlaufs (beim Beenden laufen keine Aufräumarbeiten).
    pub fn alte_entfernen() {
        if let Ok(eintraege) = std::fs::read_dir(std::env::temp_dir()) {
            for e in eintraege.flatten() {
                if e.file_name().to_string_lossy().starts_with(PRAEFIX) {
                    let _ = std::fs::remove_dir_all(e.path());
                }
            }
        }
    }
    impl Ordner {
        pub fn neu() -> std::io::Result<Self> {
            let mut zufall = [0u8; 8];
            getrandom::fill(&mut zufall).map_err(|e| std::io::Error::other(e.to_string()))?;
            let pfad = std::env::temp_dir().join(format!("{PRAEFIX}{}", hex::encode(zufall)));
            std::fs::create_dir_all(&pfad)?;
            Ok(Self(pfad))
        }
    }
    impl Drop for Ordner {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

pub struct AppZustand {
    pub daten_ordner: PathBuf,
    pub sitzung: Mutex<Option<Sitzung>>,
    lesend: Mutex<Option<Lesend>>,
    #[cfg(test)]
    test_scheitern: Mutex<Option<String>>,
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
        tempfile_ordner::alte_entfernen();
        Ok(Self {
            daten_ordner: db::daten_ordner().map_err(|e| e.to_string())?,
            sitzung: Mutex::new(None),
            vorgang: Mutex::new(()),
            warnung: Mutex::new(None),
            lesend: Mutex::new(None),
            #[cfg(test)]
            test_scheitern: Mutex::new(None),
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
    fn sitzung_starten(&self, mut conn: Connection, key: DbKey) -> Result<(), String> {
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
        *sperre(&self.sitzung)? = Some(Sitzung { conn, key });
        Ok(())
    }

    fn anmelden(&self, key: DbKey) -> Result<(), String> {
        let r = db::oeffnen(&self.db_pfad(), &key)
            .map_err(|e| e.to_string())
            .and_then(|conn| self.sitzung_starten(conn, key));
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
        .and_then(|conn| zustand.sitzung_starten(conn, e.db_key));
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
        zustand.sitzung_starten(conn, key)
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

/// Alle Sicherungen: automatisch, vor Updates, vor einer Wiederherstellung (KAN-69).
#[tauri::command(async)]
pub fn sicherungen_alle(zustand: State<'_, AppZustand>) -> Result<Vec<db::Eintrag>, String> {
    let r = db::alle_sicherungen(&zustand.daten_ordner).map_err(|e| e.to_string());
    zustand.mitschreiben("sicherungen", r)
}

/// Liest aus einer Sicherung (nur lesende Befehle), z. B. um das Gesamtvermögen zu dem Zeitpunkt zu
/// berechnen. Die Oberfläche rechnet mit denselben Regeln wie für die offenen Daten.
#[tauri::command(async)]
pub fn sicherung_abfrage(
    zustand: State<'_, AppZustand>,
    ort: db::Ort,
    datei: String,
    befehl: Befehl,
) -> Result<Vec<Map<String, JsonValue>>, String> {
    let r = zustand.aus_sicherung_lesen(ort, &datei, &befehl);
    zustand.melden("sicherung lesen", r)
}

#[derive(Serialize, Debug)]
pub struct Wiederhergestellt {
    /// Zeitpunkt des wiederhergestellten Stands
    pub zeitpunkt: String,
    /// Wo der Stand davor liegt (Ordner „Vor Wiederherstellen“)
    pub vorher: Sicherung,
}

/// Stellt eine Sicherung wieder her (KAN-69). Vorher wird der aktuelle Stand gesichert; ohne diese
/// Sicherung passiert nichts.
#[tauri::command(async)]
pub fn wiederherstellen(zustand: State<'_, AppZustand>, ort: db::Ort, datei: String) -> Result<Wiederhergestellt, String> {
    let r = zustand.wiederherstellen(ort, &datei);
    zustand.melden("wiederherstellen", r)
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
                Some(text) => Meldung::Erwartet(text.into()),
                None if laufwerke::finden(&lw.buchstabe).is_none() => Meldung::Erwartet(STICK_WEG.into()),
                None => Meldung::Unerwartet(e.to_string()),
            },
            UsbFehler::Datum(text) => Meldung::Unerwartet(text),
        }))
    });
    zustand.melden("usb sicherung", r.map_err(Meldung::from).and_then(|x| x))
}

const STICK_WEG: &str = "Der USB-Stick ist nicht mehr da. Bitte steck ihn wieder ein und versuch es noch einmal.";

#[derive(Debug)]
enum UsbFehler {
    Sicherung(db::DbFehler),
    Datum(String),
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

/// Datenbankversion für den Fehlerbericht; wartet nicht, falls gerade ein Vorgang läuft.
fn datenbank_stand(zustand: &AppZustand) -> String {
    let ziel = db::ziel_schemaversion();
    match zustand.sitzung.try_lock() {
        Ok(g) => match g.as_ref() {
            Some(s) => match db::schemaversion(&s.conn) {
                Ok(v) => format!("Version {v} von {ziel}"),
                Err(_) => format!("Version nicht lesbar (Programm kennt {ziel})"),
            },
            None => format!("gesperrt, nicht angemeldet (Programm kennt Version {ziel})"),
        },
        Err(std::sync::TryLockError::WouldBlock) => format!("gerade beschäftigt (Programm kennt Version {ziel})"),
        Err(std::sync::TryLockError::Poisoned(_)) => format!("Sperre nach einem Absturz blockiert (Programm kennt Version {ziel})"),
    }
}

fn fehlerbericht_text(zustand: &AppZustand, beschreibung: &str, meldung: Option<&str>) -> String {
    let zeit = chrono::Local::now().format("%Y-%m-%d %H:%M").to_string();
    let benutzer = std::env::var("USERPROFILE").ok();
    fehlerbericht::text(&fehlerbericht::Angaben {
        zeit: &zeit,
        windows: &fehlerbericht::windows_version(),
        datenbank: &datenbank_stand(zustand),
        beschreibung,
        meldung,
        protokoll: &protokoll::lesen(&zustand.daten_ordner),
        daten_ordner: &zustand.daten_ordner,
        benutzer_ordner: benutzer.as_deref(),
    })
}

/// Text des Fehlerberichts zum Ansehen vor dem Speichern (KAN-277).
#[tauri::command(async)]
pub fn fehlerbericht_vorschau(zustand: State<'_, AppZustand>, beschreibung: String, meldung: Option<String>) -> String {
    fehlerbericht_text(&zustand, &beschreibung, meldung.as_deref())
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "art", rename_all = "snake_case")]
pub enum BerichtOrt {
    Stick { buchstabe: String, name: String },
    Desktop,
}

#[derive(Serialize, Debug)]
pub struct BerichtGespeichert {
    datei: String,
    ort: BerichtOrt,
}

/// Speichert genau den Text, den der Nutzer gesehen hat: auf dem ersten USB-Stick, sonst (oder wenn
/// der Stick voll oder schreibgeschützt ist) auf dem Desktop.
#[tauri::command(async)]
pub fn fehlerbericht_speichern(zustand: State<'_, AppZustand>, text: String) -> Result<BerichtGespeichert, String> {
    let tag = chrono::Local::now().date_naive();
    let r = fehlerbericht_ablegen(&text, tag, laufwerke::wechseldatentraeger().into_iter().next(), fehlerbericht::desktop());
    zustand.melden("fehlerbericht", r)
}

fn fehlerbericht_ablegen(
    text: &str,
    tag: chrono::NaiveDate,
    stick: Option<Laufwerk>,
    desktop: Option<PathBuf>,
) -> Result<BerichtGespeichert, Meldung> {
    if text.len() > fehlerbericht::MAX_TEXT {
        return Err(Meldung::Unerwartet(format!("Fehlerbericht zu lang ({} Bytes)", text.len())));
    }
    let name = |p: &std::path::Path| p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if let Some(lw) = stick {
        let _still = laufwerke::OhneFehlerfenster::an();
        // Voller, schreibgeschützter oder gerade abgezogener Stick: dann eben auf den Desktop
        if let Ok(p) = fehlerbericht::speichern_in(&lw.wurzel(), tag, text) {
            return Ok(BerichtGespeichert { datei: name(&p), ort: BerichtOrt::Stick { buchstabe: lw.buchstabe, name: lw.name } });
        }
    }
    let desktop = desktop.ok_or_else(|| Meldung::Unerwartet("Desktop-Ordner nicht gefunden".into()))?;
    let p = fehlerbericht::speichern_in(&desktop, tag, text).map_err(|e| Meldung::Unerwartet(format!("Fehlerbericht nicht gespeichert: {e}")))?;
    Ok(BerichtGespeichert { datei: name(&p), ort: BerichtOrt::Desktop })
}

/// Export-Ordner (KAN-70, Entscheidung Jan 15.12.2026): neben dem Daten-Ordner, also
/// `Dokumente\Vermögensblick\Export`.
fn export_ordner_von(daten_ordner: &std::path::Path) -> PathBuf {
    daten_ordner.parent().unwrap_or(daten_ordner).join("Export")
}

/// Obergrenze für eine Export-Datei (eine Zeile je Anlage; mehr ist ein Fehler der Oberfläche).
const MAX_EXPORT: usize = 20_000_000;
const EXPORT_STAMM: &str = "Vermoegen";

#[derive(Serialize, Debug)]
pub struct ExportGespeichert {
    datei: String,
    ordner: String,
}

/// Wo der Export landet, zum Anzeigen vor dem Speichern.
#[tauri::command]
pub fn export_ordner(zustand: State<'_, AppZustand>) -> String {
    export_ordner_von(&zustand.daten_ordner).display().to_string()
}

/// Speichert die CSV-Datei als `Vermoegen_JJJJ-MM-TT.csv` im Export-Ordner (nie überschreiben).
#[tauri::command(async)]
pub fn export_speichern(zustand: State<'_, AppZustand>, text: String) -> Result<ExportGespeichert, String> {
    let r = export_ablegen(&export_ordner_von(&zustand.daten_ordner), &text, chrono::Local::now().date_naive());
    zustand.melden("export", r)
}

fn export_ablegen(ordner: &std::path::Path, text: &str, tag: chrono::NaiveDate) -> Result<ExportGespeichert, Meldung> {
    if text.len() > MAX_EXPORT {
        return Err(Meldung::Unerwartet(format!("Export zu groß ({} Bytes)", text.len())));
    }
    let gespeichert = std::fs::create_dir_all(ordner).and_then(|_| ablage::textdatei_anlegen(ordner, EXPORT_STAMM, "csv", tag, text));
    let p = gespeichert.map_err(|e| match e.kind() {
        std::io::ErrorKind::StorageFull => Meldung::Erwartet("Auf der Festplatte ist nicht genug Platz für den Export.".into()),
        std::io::ErrorKind::AlreadyExists => {
            Meldung::Erwartet("Heute sind schon 99 Exporte gespeichert. Lösch alte Dateien im Export-Ordner und versuch es dann noch einmal.".into())
        }
        _ => Meldung::Unerwartet(format!("Export nicht gespeichert: {e}")),
    })?;
    Ok(ExportGespeichert {
        datei: p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        ordner: ordner.display().to_string(),
    })
}

/// Nur ein Dateiname, wie `export_speichern` ihn vergibt: kein Pfad, keine fremde Datei.
fn ist_exportname(datei: &str) -> bool {
    datei.starts_with(&format!("{EXPORT_STAMM}_"))
        && datei.ends_with(".csv")
        && datei.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
        && !datei.contains("..")
}

/// `/select,"Pfad"` genau so an den Explorer: Er trennt sonst an Kommas im Pfad, und die übliche
/// Maskierung setzt die Anführungszeichen um das ganze Argument statt um den Pfad. Der Pfad kommt aus dem
/// Programm (Export-Ordner + geprüfter Dateiname) und kann kein `"` enthalten.
#[cfg(windows)]
fn explorer_argument<'a>(explorer: &'a mut std::process::Command, datei: &std::path::Path) -> &'a mut std::process::Command {
    use std::os::windows::process::CommandExt;
    explorer.raw_arg(format!("/select,\"{}\"", datei.display()))
}

#[cfg(not(windows))]
fn explorer_argument<'a>(explorer: &'a mut std::process::Command, datei: &std::path::Path) -> &'a mut std::process::Command {
    explorer.arg(datei)
}

/// Öffnet den Export-Ordner im Explorer, mit der Datei markiert, wenn sie angegeben ist und existiert.
#[tauri::command]
pub fn export_zeigen(zustand: State<'_, AppZustand>, datei: Option<String>) -> Result<(), String> {
    let ordner = export_ordner_von(&zustand.daten_ordner);
    let r = (|| {
        std::fs::create_dir_all(&ordner).map_err(|e| format!("Export-Ordner nicht anlegbar: {e}"))?;
        let mut explorer = std::process::Command::new("explorer.exe");
        match datei.filter(|d| ist_exportname(d)).map(|d| ordner.join(d)).filter(|p| p.is_file()) {
            Some(p) => explorer_argument(&mut explorer, &p),
            None => explorer.arg(&ordner),
        };
        // Der Explorer meldet auch bei Erfolg oft Code 1: nur ein Startfehler zählt
        explorer.spawn().map(|_| ()).map_err(|e| format!("Explorer nicht gestartet: {e}"))
    })();
    zustand.mitschreiben("export zeigen", r)
}

#[tauri::command]
pub fn sperren(zustand: State<'_, AppZustand>) -> Result<(), String> {
    *sperre(&zustand.sitzung)? = None;
    *sperre(&zustand.lesend)? = None;
    Ok(())
}

/// Fehler eines Befehls: erwartet (verständliche Meldung, nicht ins Protokoll) oder unerwartet.
#[derive(Debug)]
enum Meldung {
    Erwartet(String),
    Unerwartet(String),
}

impl From<String> for Meldung {
    fn from(text: String) -> Self {
        Meldung::Unerwartet(text)
    }
}

impl From<&str> for Meldung {
    fn from(text: &str) -> Self {
        Meldung::Unerwartet(text.into())
    }
}

const NICHT_DEINE: &str = "Diese Sicherung gehört nicht zu deinen Daten und lässt sich nicht öffnen. Es wurde nichts geändert.";
const NEUERE_VERSION: &str =
    "Diese Sicherung stammt aus einer neueren Programmversion. Bitte die neueste Version von Vermögensblick.exe verwenden. Es wurde nichts geändert.";

/// Fehler beim Öffnen einer Sicherung: falscher Schlüssel, verschwunden, nicht in der Liste sind erwartet.
fn oeffnen_fehler(e: db::DbFehler) -> Meldung {
    match e {
        db::DbFehler::FalscherSchluessel => Meldung::Erwartet(NICHT_DEINE.into()),
        db::DbFehler::DateiFehlt(_) => Meldung::Erwartet("Diese Sicherung gibt es nicht mehr. Bitte die Liste neu öffnen.".into()),
        db::DbFehler::Sonstiges(t) => Meldung::Erwartet(t),
        andere => Meldung::Unerwartet(andere.to_string()),
    }
}

impl AppZustand {
    /// Erwartete Fehler gehen unverändert an die Oberfläche, unerwartete zusätzlich ins Protokoll.
    fn melden<T>(&self, quelle: &str, r: Result<T, Meldung>) -> Result<T, String> {
        match r {
            Ok(x) => Ok(x),
            Err(Meldung::Erwartet(t)) => Err(t),
            Err(Meldung::Unerwartet(t)) => self.mitschreiben(quelle, Err(t)),
        }
    }

    /// Für Tests: lässt einen Schritt des Wiederherstellens scheitern.
    #[cfg(test)]
    fn testfehler(&self, schritt: &str) -> Result<(), String> {
        if self.test_scheitern.lock().unwrap().as_deref() == Some(schritt) {
            return Err(format!("Testfehler bei {schritt}"));
        }
        Ok(())
    }

    #[cfg(not(test))]
    fn testfehler(&self, _schritt: &str) -> Result<(), String> {
        Ok(())
    }

    fn schluessel_der_sitzung(&self) -> Result<DbKey, String> {
        Ok(sperre(&self.sitzung)?.as_ref().ok_or(GESPERRT)?.key)
    }

    fn aus_sicherung_lesen(&self, ort: db::Ort, datei: &str, befehl: &Befehl) -> Result<Vec<Map<String, JsonValue>>, Meldung> {
        let key = self.schluessel_der_sitzung()?;
        let mut lesend = sperre(&self.lesend)?;
        let passt = lesend.as_ref().is_some_and(|l| l.ort == ort && l.datei == datei);
        if !passt {
            *lesend = None;
            *lesend = Some(self.sicherung_zum_lesen(ort, datei, &key)?);
        }
        let l = lesend.as_ref().expect("eben gesetzt");
        Ok(db::nur_lesen(&l.conn, befehl).map_err(|e| e.to_string())?)
    }

    fn sicherung_zum_lesen(&self, ort: db::Ort, datei: &str, key: &DbKey) -> Result<Lesend, Meldung> {
        let (pfad, _) = db::sicherung_finden(&self.daten_ordner, ort, datei).map_err(oeffnen_fehler)?;
        let conn = db::oeffnen_lesend(&pfad, key).map_err(oeffnen_fehler)?;
        let version = db::schemaversion(&conn).map_err(|e| e.to_string())?;
        if version > db::ziel_schemaversion() {
            return Err(Meldung::Erwartet(NEUERE_VERSION.into()));
        }
        if version == db::ziel_schemaversion() {
            return Ok(Lesend { ort, datei: datei.into(), conn, _kopie: None });
        }
        // Älterer Stand: verschlüsselte Kopie auf das aktuelle Schema bringen, die Sicherung bleibt unberührt
        let ordner = tempfile_ordner::Ordner::neu().map_err(|e| e.to_string())?;
        let kopie = ordner.0.join(DB_DATEI);
        let kopie_str = kopie.to_str().ok_or("Pfad im Temp-Ordner ist ungültig")?;
        conn.execute("VACUUM INTO ?1", [kopie_str]).map_err(|e| e.to_string())?;
        drop(conn);
        {
            let mut c = db::oeffnen(&kopie, key).map_err(|e| e.to_string())?;
            db::migrieren(&mut c).map_err(|e| e.to_string())?;
        }
        // Danach nur noch lesend: auch über die Kopie lässt sich nichts schreiben oder anhängen
        let conn = db::oeffnen_lesend(&kopie, key).map_err(|e| e.to_string())?;
        Ok(Lesend { ort, datei: datei.into(), conn, _kopie: Some(ordner) })
    }

    fn wiederherstellen(&self, ort: db::Ort, datei: &str) -> Result<Wiederhergestellt, Meldung> {
        let _v = sperre(&self.vorgang)?;
        let key = self.schluessel_der_sitzung()?;
        *sperre(&self.lesend)? = None;
        let (quelle, eintrag) = db::sicherung_finden(&self.daten_ordner, ort, datei).map_err(oeffnen_fehler)?;

        // 1. Prüfen, bevor irgendetwas angefasst wird: passt zum Schlüssel, nicht neuer als das Programm, heil
        {
            let probe = db::oeffnen_lesend(&quelle, &key).map_err(oeffnen_fehler)?;
            let version = db::schemaversion(&probe).map_err(|e| e.to_string())?;
            if version > db::ziel_schemaversion() {
                return Err(Meldung::Erwartet(NEUERE_VERSION.into()));
            }
            let pruefung: String = probe.query_row("PRAGMA quick_check", [], |r| r.get(0)).map_err(|e| e.to_string())?;
            if pruefung != "ok" {
                // Unerwartet: kommt ins Protokoll
                return Err("Diese Sicherung ist beschädigt. Bitte eine andere wählen. Es wurde nichts geändert.".into());
            }
        }

        // 2. Vollständige Kopie neben die Datenbank legen
        let neu = self.daten_ordner.join(format!("{DB_DATEI}.neu"));
        let _ = std::fs::remove_file(&neu);
        let kopieren = || -> std::io::Result<()> {
            std::fs::copy(&quelle, &neu)?;
            std::fs::OpenOptions::new().write(true).open(&neu)?.sync_all()
        };
        if let Err(e) = kopieren() {
            let _ = std::fs::remove_file(&neu);
            return Err(format!("Die Sicherung ließ sich nicht kopieren, es wurde nichts geändert: {e}").into());
        }

        // 3. Sitzung schließen und den jetzigen Stand sichern. Ab hier ändert niemand mehr etwas.
        let Some(alt) = sperre(&self.sitzung)?.take() else {
            let _ = std::fs::remove_file(&neu);
            return Err(GESPERRT.into());
        };
        let vorher = match self.testfehler("sichern").map_err(db::DbFehler::Sonstiges).and_then(|_| db::sichern_vor_wiederherstellen(&alt.conn, &self.daten_ordner)) {
            Ok(s) => s,
            Err(e) => {
                *sperre(&self.sitzung)? = Some(alt);
                let _ = std::fs::remove_file(&neu);
                return Err(format!("Der jetzige Stand ließ sich nicht sichern, darum wurde nichts geändert: {e}").into());
            }
        };
        drop(alt);

        // 4a. Ersetzen. Scheitert schon das, ist die Datenbank unberührt: einfach wieder öffnen.
        if let Err(e) = self.testfehler("umbenennen").and_then(|_| std::fs::rename(&neu, self.db_pfad()).map_err(|e| e.to_string())) {
            let _ = std::fs::remove_file(&neu);
            let r = db::oeffnen(&self.db_pfad(), &key).map_err(|e| e.to_string()).and_then(|conn| self.sitzung_starten(conn, key));
            return Err(match r {
                Ok(()) => format!("Das Wiederherstellen hat nicht geklappt ({e}). Es wurde nichts geändert."),
                Err(e2) => format!("Das Wiederherstellen hat nicht geklappt ({e}), und deine Daten ließen sich danach nicht öffnen ({e2}). Bitte das Programm neu starten."),
            }
            .into());
        }

        // 4b. Öffnen und ggf. migrieren; scheitert das, kommt der Stand von eben zurück
        let ergebnis = self
            .testfehler("oeffnen")
            .and_then(|_| db::oeffnen(&self.db_pfad(), &key).map_err(|e| e.to_string()))
            .and_then(|conn| self.sitzung_starten(conn, key));
        if let Err(fehler) = ergebnis {
            let r = self.zuruecklegen(&vorher, &key);
            return Err(match r {
                Ok(()) => format!("Das Wiederherstellen hat nicht geklappt ({fehler}). Deine Daten sind wieder wie vorher."),
                Err(e2) => format!(
                    "Das Wiederherstellen hat nicht geklappt ({fehler}), und der vorige Stand ließ sich nicht öffnen ({e2}). Bitte Jan Bescheid geben: Der vorige Stand liegt im Ordner „Sicherungen\\{}“.",
                    db::VOR_WIEDERHERSTELLEN_ORDNER
                ),
            }
            .into());
        }
        Ok(Wiederhergestellt { zeitpunkt: eintrag.zeitpunkt, vorher })
    }

    /// Legt den Stand von vor dem Wiederherstellen zurück: erst vollständig als `.neu`, dann umbenennen,
    /// damit nie eine halb kopierte Datei an der Stelle der Datenbank steht.
    fn zuruecklegen(&self, vorher: &Sicherung, key: &DbKey) -> Result<(), String> {
        let quelle = db::Ort::VorWiederherstellen.ordner(&self.daten_ordner).join(&vorher.datei);
        let neu = self.daten_ordner.join(format!("{DB_DATEI}.neu"));
        let r = std::fs::copy(&quelle, &neu)
            .and_then(|_| std::fs::OpenOptions::new().write(true).open(&neu)?.sync_all())
            .and_then(|_| std::fs::rename(&neu, self.db_pfad()))
            .map_err(|e| e.to_string());
        if r.is_err() {
            let _ = std::fs::remove_file(&neu);
        }
        r?;
        let conn = db::oeffnen(&self.db_pfad(), key).map_err(|e| e.to_string())?;
        self.sitzung_starten(conn, *key)
    }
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
            lesend: Mutex::new(None),
            #[cfg(test)]
            test_scheitern: Mutex::new(None),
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

    /// Eingerichteter, angemeldeter Zustand mit einer Datenbank auf aktuellem Schema.
    fn angemeldet(ordner: &std::path::Path) -> (AppZustand, DbKey) {
        let key: DbKey = [5u8; 32];
        let z = zustand(ordner);
        let mut conn = db::anlegen(&z.db_pfad(), &key).unwrap();
        db::migrieren(&mut conn).unwrap();
        std::fs::write(z.schluessel_pfad(), "{}").unwrap();
        *z.sitzung.lock().unwrap() = Some(Sitzung { conn, key });
        (z, key)
    }

    fn konto(z: &AppZustand, bank: &str) {
        z.mit_sitzung(|s| {
            s.conn.execute("INSERT INTO konto (profil_id, bank, name) VALUES (1, ?1, 'Konto')", [bank]).map_err(|e| e.to_string())
        })
        .unwrap();
    }

    fn banken(conn: &Connection) -> Vec<String> {
        let mut st = conn.prepare("SELECT bank FROM konto WHERE bank LIKE 'Test %' ORDER BY id").unwrap();
        st.query_map([], |r| r.get(0)).unwrap().map(|x| x.unwrap()).collect()
    }

    fn erwartet<T: std::fmt::Debug>(r: Result<T, Meldung>) -> String {
        match r {
            Err(Meldung::Erwartet(t)) => t,
            anders => panic!("erwarteter Fehler gesucht, bekommen: {anders:?}"),
        }
    }

    fn unerwartet<T: std::fmt::Debug>(r: Result<T, Meldung>) -> String {
        match r {
            Err(Meldung::Unerwartet(t)) => t,
            anders => panic!("unerwarteter Fehler gesucht, bekommen: {anders:?}"),
        }
    }

    fn automatische(z: &AppZustand) -> Vec<db::Eintrag> {
        db::alle_sicherungen(&z.daten_ordner).unwrap().into_iter().filter(|e| e.ort == db::Ort::Automatisch).collect()
    }

    #[test]
    fn wiederherstellen_bringt_den_alten_stand_und_sichert_vorher() {
        let ordner = tempfile::tempdir().unwrap();
        let (z, key) = angemeldet(ordner.path());
        konto(&z, "Test A");
        z.mit_sitzung(|s| db::sichern(&s.conn, &z.daten_ordner, &db::Ort::Automatisch.ordner(&z.daten_ordner)).map_err(|e| e.to_string()))
            .unwrap();
        konto(&z, "Test B");
        let eintrag = automatische(&z).remove(0);

        let w = z.wiederherstellen(db::Ort::Automatisch, &eintrag.datei).unwrap();
        assert_eq!(w.zeitpunkt, eintrag.zeitpunkt);
        assert_eq!(z.mit_sitzung(|s| Ok(banken(&s.conn))).unwrap(), ["Test A"]);
        // Der Stand davor liegt in „Vor Wiederherstellen“ und enthält Konto B
        let vorher = db::Ort::VorWiederherstellen.ordner(ordner.path()).join(&w.vorher.datei);
        assert_eq!(banken(&db::oeffnen(&vorher, &key).unwrap()), ["Test A", "Test B"]);
        assert!(!ordner.path().join(format!("{DB_DATEI}.neu")).exists());
        // Und lässt sich genauso zurückholen
        let liste = db::alle_sicherungen(ordner.path()).unwrap();
        let zurueck = liste.iter().find(|e| e.ort == db::Ort::VorWiederherstellen).unwrap();
        z.wiederherstellen(zurueck.ort, &zurueck.datei).unwrap();
        assert_eq!(z.mit_sitzung(|s| Ok(banken(&s.conn))).unwrap(), ["Test A", "Test B"]);
    }

    #[test]
    fn fremde_unbekannte_oder_neuere_sicherung_aendert_nichts() {
        let ordner = tempfile::tempdir().unwrap();
        let (z, _) = angemeldet(ordner.path());
        konto(&z, "Test A");
        let automatisch = db::Ort::Automatisch.ordner(ordner.path());
        std::fs::create_dir_all(&automatisch).unwrap();

        // Mit anderem Schlüssel verschlüsselt
        let mut fremd = db::anlegen(&automatisch.join("vermoegensblick_2026-01-01_080000.db"), &[9u8; 32]).unwrap();
        db::migrieren(&mut fremd).unwrap();
        drop(fremd);
        let e = erwartet(z.wiederherstellen(db::Ort::Automatisch, "vermoegensblick_2026-01-01_080000.db"));
        assert!(e.contains("gehört nicht zu deinen Daten"), "{e}");
        // Auch beim Lesen für die Liste: erwartet, nicht ins Protokoll
        let b = Befehl { sql: "SELECT 1".into(), params: vec![] };
        erwartet(z.aus_sicherung_lesen(db::Ort::Automatisch, "vermoegensblick_2026-01-01_080000.db", &b));

        // Aus einer neueren Programmversion
        let neuer = z.mit_sitzung(|s| db::sichern(&s.conn, &z.daten_ordner, &automatisch).map_err(|e| e.to_string())).unwrap();
        {
            let c = db::oeffnen(&automatisch.join(&neuer.datei), &[5u8; 32]).unwrap();
            c.pragma_update(None, "user_version", (db::ziel_schemaversion() + 1) as i64).unwrap();
        }
        let e = erwartet(z.wiederherstellen(db::Ort::Automatisch, &neuer.datei));
        assert!(e.contains("neueren Programmversion"), "{e}");

        // Nicht in der Liste, auch nicht über einen Umweg
        erwartet(z.wiederherstellen(db::Ort::Automatisch, "..\\vermoegensblick.db"));
        erwartet(z.wiederherstellen(db::Ort::VorUpdate, &neuer.datei));
        // Nichts davon steht im Fehlerprotokoll
        assert_eq!(protokoll::lesen(ordner.path()), "");

        // Daten unverändert, nichts vorher gesichert
        assert_eq!(z.mit_sitzung(|s| Ok(banken(&s.conn))).unwrap(), ["Test A"]);
        assert!(!db::Ort::VorWiederherstellen.ordner(ordner.path()).exists());
    }

    /// Sicherung mit Konto A, danach Konto B in den offenen Daten.
    fn mit_sicherung_und_neuerem_stand(z: &AppZustand) -> db::Eintrag {
        konto(z, "Test A");
        z.mit_sitzung(|s| db::sichern(&s.conn, &z.daten_ordner, &db::Ort::Automatisch.ordner(&z.daten_ordner)).map_err(|e| e.to_string()))
            .unwrap();
        konto(z, "Test B");
        automatische(z).remove(0)
    }

    #[test]
    fn scheitert_das_oeffnen_nach_dem_ersetzen_kommt_der_stand_von_vorher_zurueck() {
        let ordner = tempfile::tempdir().unwrap();
        let (z, _) = angemeldet(ordner.path());
        let e = mit_sicherung_und_neuerem_stand(&z);
        *z.test_scheitern.lock().unwrap() = Some("oeffnen".into());
        let fehler = unerwartet(z.wiederherstellen(e.ort, &e.datei));
        assert!(fehler.contains("wieder wie vorher"), "{fehler}");
        // Angemeldet, mit dem Stand von vorher
        assert_eq!(z.mit_sitzung(|s| Ok(banken(&s.conn))).unwrap(), ["Test A", "Test B"]);
        assert!(!ordner.path().join(format!("{DB_DATEI}.neu")).exists());
    }

    #[test]
    fn scheitert_das_umbenennen_bleibt_alles_wie_es_war() {
        let ordner = tempfile::tempdir().unwrap();
        let (z, _) = angemeldet(ordner.path());
        let e = mit_sicherung_und_neuerem_stand(&z);
        *z.test_scheitern.lock().unwrap() = Some("umbenennen".into());
        let fehler = unerwartet(z.wiederherstellen(e.ort, &e.datei));
        assert!(fehler.contains("nichts geändert"), "{fehler}");
        assert_eq!(z.mit_sitzung(|s| Ok(banken(&s.conn))).unwrap(), ["Test A", "Test B"]);
        assert!(!ordner.path().join(format!("{DB_DATEI}.neu")).exists());
    }

    #[test]
    fn ohne_sicherung_vorher_wird_nichts_wiederhergestellt() {
        let ordner = tempfile::tempdir().unwrap();
        let (z, _) = angemeldet(ordner.path());
        let e = mit_sicherung_und_neuerem_stand(&z);
        *z.test_scheitern.lock().unwrap() = Some("sichern".into());
        let fehler = unerwartet(z.wiederherstellen(e.ort, &e.datei));
        assert!(fehler.contains("nicht sichern, darum wurde nichts geändert"), "{fehler}");
        assert_eq!(z.mit_sitzung(|s| Ok(banken(&s.conn))).unwrap(), ["Test A", "Test B"]);
        assert!(!ordner.path().join(format!("{DB_DATEI}.neu")).exists());
    }

    #[test]
    fn nach_passwortwechsel_oeffnet_eine_alte_sicherung_mit_dem_neuen_passwort() {
        let ordner = tempfile::tempdir().unwrap();
        let z = zustand(ordner.path());
        let e = crypto::einrichten("altes123").unwrap();
        z.schluessel_neu_schreiben(&e.datei).unwrap();
        let mut conn = db::anlegen(&z.db_pfad(), &e.db_key).unwrap();
        db::migrieren(&mut conn).unwrap();
        *z.sitzung.lock().unwrap() = Some(Sitzung { conn, key: e.db_key });
        let sicherung = mit_sicherung_und_neuerem_stand(&z);

        // Passwort ändern: nur die Schlüsseldatei wird neu verpackt
        let mut datei = z.schluessel_lesen().unwrap();
        crypto::passwort_setzen(&mut datei, &e.db_key, "neues456").unwrap();
        z.schluessel_ersetzen(&datei).unwrap();
        let schluessel_vorher = std::fs::read(z.schluessel_pfad()).unwrap();

        z.wiederherstellen(sicherung.ort, &sicherung.datei).unwrap();
        // Die Schlüsseldatei bleibt, und das neue Passwort öffnet den wiederhergestellten Stand
        assert_eq!(std::fs::read(z.schluessel_pfad()).unwrap(), schluessel_vorher);
        let key = crypto::mit_passwort(&z.schluessel_lesen().unwrap(), "neues456").unwrap();
        assert_eq!(banken(&db::oeffnen(&z.db_pfad(), &key).unwrap()), ["Test A"]);
        assert!(crypto::mit_passwort(&z.schluessel_lesen().unwrap(), "altes123").is_err());
    }

    #[test]
    fn gesperrt_wird_nichts_wiederhergestellt_oder_gelesen() {
        let ordner = tempfile::tempdir().unwrap();
        let (z, _) = angemeldet(ordner.path());
        let s = z.mit_sitzung(|s| db::sichern(&s.conn, &z.daten_ordner, &db::Ort::Automatisch.ordner(&z.daten_ordner)).map_err(|e| e.to_string()))
            .unwrap();
        *z.sitzung.lock().unwrap() = None;
        assert_eq!(z.melden("wiederherstellen", z.wiederherstellen(db::Ort::Automatisch, &s.datei)).unwrap_err(), GESPERRT);
        let b = Befehl { sql: "SELECT 1".into(), params: vec![] };
        assert_eq!(z.melden("lesen", z.aus_sicherung_lesen(db::Ort::Automatisch, &s.datei, &b)).unwrap_err(), GESPERRT);
        assert_eq!(protokoll::lesen(ordner.path()), "");
    }

    #[test]
    fn sicherung_mit_altem_schema_wird_gelesen_und_wiederhergestellt() {
        let ordner = tempfile::tempdir().unwrap();
        let (z, key) = angemeldet(ordner.path());
        let automatisch = db::Ort::Automatisch.ordner(ordner.path());
        std::fs::create_dir_all(&automatisch).unwrap();
        let name = "vermoegensblick_2026-01-01_080000.db";
        let alt_version = db::ziel_schemaversion() - 1;
        {
            let mut alt = db::anlegen(&automatisch.join(name), &key).unwrap();
            db::migrieren_bis(&mut alt, alt_version).unwrap();
        }
        let vorher = std::fs::read(automatisch.join(name)).unwrap();

        // Lesen mit dem aktuellen Schema (Spalte aus der letzten Migration), die Sicherung bleibt unberührt
        let b = Befehl { sql: "SELECT count(*) AS n FROM buchung WHERE im_papierkorb = 0".into(), params: vec![] };
        let zeilen = z.aus_sicherung_lesen(db::Ort::Automatisch, name, &b).unwrap();
        assert_eq!(zeilen[0]["n"], 0);
        // Ändern geht nicht
        let aendern = Befehl { sql: "DELETE FROM konto".into(), params: vec![] };
        assert!(unerwartet(z.aus_sicherung_lesen(db::Ort::Automatisch, name, &aendern)).contains("nur gelesen"));
        // Auch über die aktualisierte Kopie lässt sich keine Datei anhängen
        let anhaengen = Befehl { sql: "ATTACH ?1 AS x".into(), params: vec![ordner.path().join("x.db").to_string_lossy().to_string().into()] };
        assert!(z.aus_sicherung_lesen(db::Ort::Automatisch, name, &anhaengen).is_err());
        assert!(!ordner.path().join("x.db").exists());
        *z.lesend.lock().unwrap() = None;
        assert_eq!(std::fs::read(automatisch.join(name)).unwrap(), vorher);

        // Wiederherstellen bringt sie auf das aktuelle Schema, mit Sicherung vor dem Update
        z.wiederherstellen(db::Ort::Automatisch, name).unwrap();
        assert_eq!(z.mit_sitzung(|s| db::schemaversion(&s.conn).map_err(|e| e.to_string())).unwrap(), db::ziel_schemaversion());
        assert!(db::alle_sicherungen(ordner.path()).unwrap().iter().any(|e| e.ort == db::Ort::VorUpdate));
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

    #[test]
    fn fehlerbericht_zeigt_datenbankversion_oder_gesperrt() {
        let ordner = tempfile::tempdir().unwrap();
        let z = zustand(ordner.path());
        assert!(datenbank_stand(&z).starts_with("gesperrt"), "{}", datenbank_stand(&z));
        let (z, _) = angemeldet(ordner.path());
        let ziel = db::ziel_schemaversion();
        assert_eq!(datenbank_stand(&z), format!("Version {ziel} von {ziel}"));
        // Läuft gerade ein Vorgang, wartet der Bericht nicht
        let _g = z.sitzung.lock().unwrap();
        assert!(datenbank_stand(&z).starts_with("gerade beschäftigt"));
    }

    #[test]
    fn fehlerbericht_enthaelt_protokoll_und_keine_beschreibungszahlen() {
        let ordner = tempfile::tempdir().unwrap();
        let (z, _) = angemeldet(ordner.path());
        protokoll::schreiben(ordner.path(), "befehl ausfuehren", "Datenbankfehler: no such table: x", None);
        let t = fehlerbericht_text(&z, "Beim Kauf über 500 € kam ein Fehler", Some("Das ließ sich nicht speichern"));
        assert!(t.contains("| befehl ausfuehren | Datenbankfehler: no such table: x"));
        assert!(t.contains("Beim Kauf über # € kam ein Fehler"));
        assert!(t.contains("Das ließ sich nicht speichern"));
        // Der Bericht selbst kommt nicht ins Protokoll
        assert_eq!(protokoll::lesen(ordner.path()).lines().count(), 1);
    }

    #[test]
    fn fehlerbericht_landet_auf_dem_desktop_wenn_der_stick_nicht_geht() {
        let ordner = tempfile::tempdir().unwrap();
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        // Ein Stick, auf den sich nicht schreiben lässt (Laufwerk gibt es nicht)
        let weg = Laufwerk { buchstabe: "Ö:".into(), name: "WEG".into() };
        let g = fehlerbericht_ablegen("Bericht", tag, Some(weg), Some(ordner.path().to_path_buf())).unwrap();
        assert_eq!(g.ort, BerichtOrt::Desktop);
        assert_eq!(g.datei, "Fehlerbericht_2026-12-15.txt");
        assert!(ordner.path().join("Fehlerbericht_2026-12-15.txt").exists());
        let g = fehlerbericht_ablegen("Bericht", tag, None, Some(ordner.path().to_path_buf())).unwrap();
        assert_eq!(g.datei, "Fehlerbericht_2026-12-15_2.txt");
        // Ohne Desktop und bei zu langem Text: unerwartet
        assert!(unerwartet(fehlerbericht_ablegen("x", tag, None, None)).contains("Desktop"));
        let lang = "x".repeat(fehlerbericht::MAX_TEXT + 1);
        assert!(unerwartet(fehlerbericht_ablegen(&lang, tag, None, Some(ordner.path().to_path_buf()))).contains("zu lang"));
    }

    #[test]
    fn export_im_ordner_neben_den_daten_ohne_ueberschreiben() {
        let wurzel = tempfile::tempdir().unwrap();
        let daten = wurzel.path().join("Daten");
        let ordner = export_ordner_von(&daten);
        assert_eq!(ordner, wurzel.path().join("Export"));
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        let a = export_ablegen(&ordner, "Anlage;Wert\nFonds;1,00", tag).unwrap();
        let b = export_ablegen(&ordner, "x", tag).unwrap();
        assert_eq!(a.datei, "Vermoegen_2026-12-15.csv");
        assert_eq!(b.datei, "Vermoegen_2026-12-15_2.csv");
        assert_eq!(std::fs::read(ordner.join(&a.datei)).unwrap(), "\u{FEFF}Anlage;Wert\r\nFonds;1,00".as_bytes());
        let lang = "x".repeat(MAX_EXPORT + 1);
        assert!(unerwartet(export_ablegen(&ordner, &lang, tag)).contains("zu groß"));
        // Nach 99 Dateien an einem Tag: verständliche Meldung, nicht ins Protokoll
        for n in 3..=ablage::MAX_NUMMER {
            std::fs::write(ordner.join(ablage::dateiname(EXPORT_STAMM, "csv", tag, n)), "x").unwrap();
        }
        assert!(erwartet(export_ablegen(&ordner, "x", tag)).contains("99 Exporte"));
    }

    #[test]
    fn explorer_bekommt_nur_eigene_exportnamen() {
        assert!(ist_exportname("Vermoegen_2026-12-15.csv"));
        assert!(ist_exportname("Vermoegen_2026-12-15_2.csv"));
        for fremd in [r"..\Daten\vermoegensblick.db", "Vermoegen_..csv", "Vermoegen_x.csv\\..\\a.csv", "C:\\Windows\\a.csv", "schluessel.json", "Vermoegen_1.csv,/e"] {
            assert!(!ist_exportname(fremd), "{fremd}");
        }
    }
}

//! Fehlerbericht (KAN-277): Eine Textdatei für Jan, aus der ein Bug-Ticket wird. Die App bleibt
//! offline; der Nutzer schickt die Datei selbst (E-Mail oder USB-Stick).
//!
//! Inhalt: Programm-, Windows- und Datenbankversion, die angezeigte Meldung, die Beschreibung des
//! Nutzers und die letzten Einträge des Fehlerprotokolls. Keine Finanzdaten: Beschreibung und
//! Meldung laufen durch dieselbe Bereinigung wie das Protokoll (Zahlen → `#`, Namen → `„…“`),
//! das Protokoll ist schon bereinigt. Der Nutzer sieht den Text, bevor er gespeichert wird.
//!
//! Ablage: auf dem ersten eingesteckten USB-Stick, sonst auf dem Desktop; nie wird eine
//! vorhandene Datei überschrieben (`Fehlerbericht_JJJJ-MM-TT_2.txt` usw.).

use std::io::Write;
use std::path::{Path, PathBuf};

use crate::protokoll;

/// Länger als ein paar Sätze muss die Beschreibung nicht sein.
pub const MAX_BESCHREIBUNG: usize = 1_000;
const MAX_MELDUNG: usize = 1_000;
/// So viele der jüngsten Protokolleinträge kommen in den Bericht.
pub const MAX_EINTRAEGE: usize = 20;
/// Obergrenze für den gespeicherten Text (das Protokoll selbst ist auf 1 MB begrenzt).
pub const MAX_TEXT: usize = 200_000;
const MAX_NUMMER: u32 = 99;

pub struct Angaben<'a> {
    pub zeit: &'a str,
    pub windows: &'a str,
    pub datenbank: &'a str,
    pub beschreibung: &'a str,
    /// Die Fehlermeldung, bei der der Nutzer auf „Fehler melden“ geklickt hat
    pub meldung: Option<&'a str>,
    pub protokoll: &'a str,
    pub daten_ordner: &'a Path,
    pub benutzer_ordner: Option<&'a str>,
}

fn kuerzen(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut t: String = text.chars().take(max).collect();
    t.push('…');
    t
}

/// Freitext des Nutzers ohne Zahlen, Namen und Pfade, auf eine vernünftige Länge gekürzt.
fn freitext(text: &str, max: usize, daten_ordner: &Path, benutzer_ordner: Option<&str>) -> String {
    let t = protokoll::pfade_ersetzen(text.trim(), daten_ordner, benutzer_ordner);
    kuerzen(&protokoll::bereinigen(&t), max).replace("\r\n", "\n")
}

/// Die jüngsten `n` Einträge des Protokolls. Ein Eintrag beginnt mit einer nicht eingerückten Zeile;
/// eingerückte Zeilen darunter (Aufrufstapel) gehören dazu.
pub fn letzte_eintraege(protokoll: &str, n: usize) -> Vec<String> {
    let mut eintraege: Vec<String> = Vec::new();
    for zeile in protokoll.lines() {
        if zeile.trim().is_empty() {
            continue;
        }
        match eintraege.last_mut() {
            Some(e) if zeile.starts_with(' ') => {
                e.push('\n');
                e.push_str(zeile);
            }
            _ => eintraege.push(zeile.to_string()),
        }
    }
    let start = eintraege.len().saturating_sub(n);
    eintraege.split_off(start)
}

/// Der ganze Bericht als Text (Zeilenende `\n`; beim Speichern wird daraus `\r\n`).
pub fn text(a: &Angaben) -> String {
    let beschreibung = freitext(a.beschreibung, MAX_BESCHREIBUNG, a.daten_ordner, a.benutzer_ordner);
    let mut t = String::new();
    t.push_str("FEHLERBERICHT VERMÖGENSBLICK\n");
    t.push_str("============================\n\n");
    t.push_str(&format!("Erstellt:         {}\n", a.zeit));
    t.push_str(&format!("Programmversion:  {}\n", env!("CARGO_PKG_VERSION")));
    t.push_str(&format!("Windows:          {}\n", a.windows));
    t.push_str(&format!("Datenbank:        {}\n\n", a.datenbank));

    t.push_str("Was ist passiert?\n-----------------\n");
    t.push_str(if beschreibung.is_empty() { "(keine Beschreibung)" } else { &beschreibung });
    t.push_str("\n\n");

    if let Some(m) = a.meldung.map(|m| freitext(m, MAX_MELDUNG, a.daten_ordner, a.benutzer_ordner)).filter(|m| !m.is_empty()) {
        t.push_str("Angezeigte Meldung\n------------------\n");
        t.push_str(&m);
        t.push_str("\n\n");
    }

    let eintraege = letzte_eintraege(a.protokoll, MAX_EINTRAEGE);
    t.push_str(&format!("Fehlerprotokoll (die letzten {MAX_EINTRAEGE} Einträge, neueste unten)\n"));
    t.push_str("------------------------------------------------------\n");
    if eintraege.is_empty() {
        t.push_str("(keine Einträge)\n");
    }
    for e in &eintraege {
        t.push_str(e);
        t.push('\n');
    }
    t.push_str("\nZahlen stehen in diesem Bericht als #, Text in Anführungszeichen als „…“.\n");
    t
}

pub fn dateiname(tag: chrono::NaiveDate, nummer: u32) -> String {
    let datum = tag.format("%Y-%m-%d");
    if nummer <= 1 { format!("Fehlerbericht_{datum}.txt") } else { format!("Fehlerbericht_{datum}_{nummer}.txt") }
}

/// Legt den Bericht im Ordner an, ohne eine vorhandene Datei zu überschreiben. Für Windows-Editor:
/// UTF-8 mit BOM und `\r\n`. Scheitert das Schreiben, bleibt keine halbe Datei liegen.
pub fn speichern_in(ordner: &Path, tag: chrono::NaiveDate, text: &str) -> std::io::Result<PathBuf> {
    let inhalt = format!("\u{FEFF}{}", text.replace("\r\n", "\n").replace('\n', "\r\n"));
    for nummer in 1..=MAX_NUMMER {
        let pfad = ordner.join(dateiname(tag, nummer));
        let mut f = match std::fs::OpenOptions::new().write(true).create_new(true).open(&pfad) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        };
        if let Err(e) = f.write_all(inhalt.as_bytes()).and_then(|_| f.sync_all()) {
            drop(f);
            let _ = std::fs::remove_file(&pfad);
            return Err(e);
        }
        return Ok(pfad);
    }
    Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "zu viele Fehlerberichte an diesem Tag"))
}

#[cfg(windows)]
mod win {
    use std::ffi::c_void;

    /// `RTL_OSVERSIONINFOW`
    #[repr(C)]
    pub struct Version {
        pub groesse: u32,
        pub haupt: u32,
        pub neben: u32,
        pub build: u32,
        pub plattform: u32,
        pub zusatz: [u16; 128],
    }

    #[repr(C)]
    pub struct Guid {
        pub a: u32,
        pub b: u16,
        pub c: u16,
        pub d: [u8; 8],
    }

    /// `FOLDERID_Desktop` {B4BFCC3A-DB2C-424C-B029-7FE99A87C641}
    pub const DESKTOP: Guid = Guid { a: 0xB4BF_CC3A, b: 0xDB2C, c: 0x424C, d: [0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41] };

    #[link(name = "ntdll")]
    unsafe extern "system" {
        pub fn RtlGetVersion(info: *mut Version) -> i32;
    }

    #[link(name = "shell32")]
    unsafe extern "system" {
        pub fn SHGetKnownFolderPath(ordner: *const Guid, flags: u32, token: *mut c_void, pfad: *mut *mut u16) -> i32;
    }

    #[link(name = "ole32")]
    unsafe extern "system" {
        pub fn CoTaskMemFree(p: *mut c_void);
    }
}

/// Windows-Version wie „Windows 11 (10.0.26100)“. `RtlGetVersion` meldet die echte Version, auch
/// ohne Kompatibilitätsangabe im Manifest.
#[cfg(windows)]
pub fn windows_version() -> String {
    let mut v = win::Version { groesse: std::mem::size_of::<win::Version>() as u32, haupt: 0, neben: 0, build: 0, plattform: 0, zusatz: [0; 128] };
    // SAFETY: `v` ist ein gültiger, beschreibbarer `RTL_OSVERSIONINFOW` mit gesetzter Größe.
    if unsafe { win::RtlGetVersion(&mut v) } != 0 {
        return "unbekannt".into();
    }
    let name = match (v.haupt, v.build) {
        (10, b) if b >= 22_000 => "Windows 11",
        (10, _) => "Windows 10",
        _ => "Windows",
    };
    format!("{name} ({}.{}.{})", v.haupt, v.neben, v.build)
}

#[cfg(not(windows))]
pub fn windows_version() -> String {
    "kein Windows".into()
}

/// Der Desktop des Nutzers, auch wenn er umgezogen ist (z. B. nach OneDrive).
#[cfg(windows)]
pub fn desktop() -> Option<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    let mut p: *mut u16 = std::ptr::null_mut();
    // SAFETY: Gültige GUID und Ausgabezeiger; der gelieferte Speicher wird mit CoTaskMemFree
    // freigegeben, auch wenn der Aufruf scheitert (laut Doku ist er dann null oder freizugeben).
    let ok = unsafe { win::SHGetKnownFolderPath(&win::DESKTOP, 0, std::ptr::null_mut(), &mut p) } == 0;
    let pfad = if ok && !p.is_null() {
        // SAFETY: `p` zeigt auf einen nullterminierten UTF-16-Text.
        let laenge = (0..).take_while(|&i| unsafe { *p.add(i) } != 0).count();
        let teile = unsafe { std::slice::from_raw_parts(p, laenge) };
        Some(PathBuf::from(std::ffi::OsString::from_wide(teile)))
    } else {
        None
    };
    if !p.is_null() {
        unsafe { win::CoTaskMemFree(p.cast()) };
    }
    pfad.filter(|d| d.is_dir())
        .or_else(|| std::env::var_os("USERPROFILE").map(|u| PathBuf::from(u).join("Desktop")).filter(|d| d.is_dir()))
}

#[cfg(not(windows))]
pub fn desktop() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Desktop")).filter(|d| d.is_dir())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn angaben<'a>(beschreibung: &'a str, meldung: Option<&'a str>, protokoll: &'a str) -> Angaben<'a> {
        Angaben {
            zeit: "2026-12-15 10:00",
            windows: "Windows 11 (10.0.26100)",
            datenbank: "Version 5 von 5",
            beschreibung,
            meldung,
            protokoll,
            daten_ordner: Path::new(r"C:\Users\Hans Müller\Vermögensblick\Daten"),
            benutzer_ordner: Some(r"C:\Users\Hans Müller"),
        }
    }

    #[test]
    fn bericht_hat_versionen_beschreibung_und_protokoll_aber_keine_finanzdaten() {
        let protokoll = "2026-12-14 09:00:00 | Version 0.1.0 | befehl | alt\n2026-12-15 09:00:00 | Version 0.1.0 | oberflaeche | TypeError: x\n    at speichern (index.js:1:2)\n";
        let t = text(&angaben(
            "Beim Speichern von „Sparkasse Giro“ mit 1.234,56 € kam ein Fehler, IBAN DE89370400440532013000",
            Some("Die Anlage „MSCI World“ ließ sich nicht speichern: C:\\Users\\Hans Müller\\x"),
            protokoll,
        ));
        assert!(t.contains(&format!("Programmversion:  {}", env!("CARGO_PKG_VERSION"))));
        assert!(t.contains("Windows:          Windows 11 (10.0.26100)"));
        assert!(t.contains("Datenbank:        Version 5 von 5"));
        assert!(t.contains("Beim Speichern von „…“ mit # € kam ein Fehler, IBAN DE#"));
        assert!(t.contains("Die Anlage „…“ ließ sich nicht speichern: <Benutzer>\\x"));
        assert!(t.contains("| oberflaeche | TypeError: x\n    at speichern (index.js:1:2)\n"));
        for geheim in ["1.234", "Sparkasse Giro", "MSCI", "8937", "Hans"] {
            assert!(!t.contains(geheim), "{geheim} steht im Bericht");
        }
    }

    #[test]
    fn ohne_beschreibung_meldung_und_protokoll() {
        let t = text(&angaben("   ", None, ""));
        assert!(t.contains("(keine Beschreibung)"));
        assert!(!t.contains("Angezeigte Meldung"));
        assert!(t.contains("(keine Einträge)"));
    }

    #[test]
    fn lange_beschreibung_wird_gekuerzt() {
        let lang = "a".repeat(5_000);
        let t = text(&angaben(&lang, None, ""));
        assert!(t.contains(&format!("{}…", "a".repeat(MAX_BESCHREIBUNG))));
        assert!(!t.contains(&"a".repeat(MAX_BESCHREIBUNG + 1)));
    }

    #[test]
    fn nur_die_juengsten_eintraege_mit_ihrem_stapel() {
        let mut p = String::new();
        for i in 0..30 {
            p.push_str(&format!("Eintrag {i}\n    at f{i} (a.js:1:1)\n"));
        }
        let e = letzte_eintraege(&p, MAX_EINTRAEGE);
        assert_eq!(e.len(), MAX_EINTRAEGE);
        assert_eq!(e[0], "Eintrag 10\n    at f10 (a.js:1:1)");
        assert_eq!(e[MAX_EINTRAEGE - 1], "Eintrag 29\n    at f29 (a.js:1:1)");
        assert!(letzte_eintraege("", 5).is_empty());
    }

    #[test]
    fn datei_mit_datum_ohne_ueberschreiben() {
        let ordner = tempfile::tempdir().unwrap();
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        let a = speichern_in(ordner.path(), tag, "eins\nzwei").unwrap();
        let b = speichern_in(ordner.path(), tag, "drei").unwrap();
        assert_eq!(a.file_name().unwrap(), "Fehlerbericht_2026-12-15.txt");
        assert_eq!(b.file_name().unwrap(), "Fehlerbericht_2026-12-15_2.txt");
        let inhalt = std::fs::read(&a).unwrap();
        assert_eq!(inhalt, "\u{FEFF}eins\r\nzwei".as_bytes());
        assert_eq!(std::fs::read_to_string(&b).unwrap(), "\u{FEFF}drei");
    }

    #[test]
    fn nach_neunundneunzig_berichten_am_tag_ist_schluss() {
        let ordner = tempfile::tempdir().unwrap();
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        for n in 1..=MAX_NUMMER {
            std::fs::write(ordner.path().join(dateiname(tag, n)), "alt").unwrap();
        }
        assert!(speichern_in(ordner.path(), tag, "neu").is_err());
        // Keine vorhandene Datei überschrieben
        assert_eq!(std::fs::read_to_string(ordner.path().join(dateiname(tag, 1))).unwrap(), "alt");
    }

    #[test]
    fn fehlender_ordner_ist_ein_fehler() {
        let ordner = tempfile::tempdir().unwrap();
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        assert!(speichern_in(&ordner.path().join("gibt es nicht"), tag, "x").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn windows_und_desktop_werden_gefunden() {
        assert!(windows_version().starts_with("Windows"), "{}", windows_version());
        // Auf dem Entwicklungsrechner gibt es einen Desktop
        assert!(desktop().is_some_and(|d| d.is_dir()));
    }
}

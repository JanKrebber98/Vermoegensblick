//! Fehlerprotokoll (KAN-276): unerwartete Fehler mit Zeit, Programmversion und Meldung in eine
//! Textdatei im Daten-Ordner. Grundlage für den Knopf „Fehler melden“ (KAN-277).
//!
//! Regeln:
//! - Ohne Finanzdaten: In jeder Meldung werden Ziffern zu `#` und Text in Anführungszeichen
//!   (Namen von Anlagen, Konten, Banken) zu `„…“`. Passwörter und Schlüssel kommen in keiner
//!   Meldung vor; Parameter von Datenbankbefehlen werden nie mitgeschrieben.
//! - Vom Aufrufstapel der Oberfläche bleiben nur die Zeilen mit Funktions- und Dateinamen
//!   („at …“); die erste Zeile mit der Meldung fällt weg.
//! - Größe begrenzt: Wird die Datei größer als `MAX_BYTES`, bleibt nur die jüngere Hälfte stehen.
//! - Schreiben darf nie selbst einen Fehler auslösen: Alles hier ist „so gut es geht“.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const PROTOKOLL_DATEI: &str = "fehlerprotokoll.txt";
pub const MAX_BYTES: u64 = 1_000_000;
/// Längere Meldungen werden abgeschnitten, damit ein Eintrag die Datei nicht allein füllt.
const MAX_MELDUNG: usize = 2_000;
const MAX_STAPEL_ZEILEN: usize = 15;

pub fn pfad(daten_ordner: &Path) -> PathBuf {
    daten_ordner.join(PROTOKOLL_DATEI)
}

/// Zeichen, die einen Namen schließen können, je öffnendem Zeichen (deutsche, englische,
/// französische und einfache Anführungszeichen).
fn schliesser(c: char) -> Option<&'static [char]> {
    Some(match c {
        '„' => &['“', '”'],
        '“' => &['”', '“'],
        '”' => &['”'],
        '"' => &['"'],
        '«' => &['»'],
        '»' => &['«'],
        '‚' => &['‘', '’'],
        '‘' => &['’', '‘'],
        '›' => &['‹'],
        '‹' => &['›'],
        '\'' => &['\''],
        _ => return None,
    })
}

/// Entfernt, was Finanzdaten sein könnten: Zahlen und Text in Anführungszeichen. Ein Name kann selbst
/// Anführungszeichen enthalten (`„Fonds „Alpha“ Plus“`, JSON mit `\"`); deshalb reicht ein Name bis
/// zum letzten passenden schließenden Zeichen der Zeile (lieber zu viel entfernt als zu wenig).
pub fn bereinigen(text: &str) -> String {
    let z: Vec<char> = text.chars().collect();
    let mut aus = String::with_capacity(text.len());
    let mut i = 0;
    while i < z.len() {
        let c = z[i];
        // ASCII-Apostroph nur als Anführungszeichen, wenn davor kein Buchstabe steht (sonst „geht's“)
        let oeffnet = schliesser(c).filter(|_| c != '\'' || i == 0 || !z[i - 1].is_alphanumeric());
        if let Some(ende) = oeffnet {
            let zeilenende = z[i + 1..].iter().position(|&n| n == '\n').map_or(z.len(), |p| i + 1 + p);
            match z[i + 1..zeilenende].iter().rposition(|n| ende.contains(n)) {
                Some(p) => {
                    aus.push_str("„…“");
                    i = i + 1 + p + 1;
                }
                None => {
                    aus.push_str("„…");
                    i = zeilenende;
                }
            }
            continue;
        }
        if c.is_numeric() {
            // Eine Zahl (auch 1.234,56 oder ein Datum) wird ein einziges #
            i += 1;
            while i < z.len() {
                if z[i].is_numeric() || ((z[i] == '.' || z[i] == ',') && z.get(i + 1).is_some_and(|d| d.is_numeric())) {
                    i += 1;
                } else {
                    break;
                }
            }
            aus.push('#');
            continue;
        }
        aus.push(c);
        i += 1;
    }
    aus
}

/// Vom Aufrufstapel nur die Zeilen „at Funktion (Datei:Zeile:Spalte)“; die enthalten keine Daten.
pub fn stapel_bereinigen(stapel: &str) -> Vec<String> {
    stapel
        .lines()
        .map(str::trim)
        .filter(|z| z.starts_with("at ") || z.starts_with("in "))
        .take(MAX_STAPEL_ZEILEN)
        .map(|z| {
            // Text in Anführungszeichen trotzdem entfernen, Zeilennummern bleiben
            let mut kurz: String = z.chars().take(300).collect();
            if kurz.chars().any(|c| schliesser(c).is_some()) {
                kurz = bereinigen(&kurz);
            }
            kurz
        })
        .collect()
}

fn abschneiden(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        text.to_string()
    } else {
        let mut t: String = text.chars().take(max).collect();
        t.push('…');
        t
    }
}

/// Ein Eintrag: Kopfzeile mit Zeit, Version, Quelle und bereinigter Meldung, darunter eingerückt
/// der bereinigte Aufrufstapel.
pub fn eintrag(zeit: &str, quelle: &str, meldung: &str, stapel: Option<&str>) -> String {
    let meldung = abschneiden(&bereinigen(meldung).replace(['\r', '\n'], " "), MAX_MELDUNG);
    let quelle: String = quelle.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == ' ').take(40).collect();
    let mut text = format!("{zeit} | Version {} | {quelle} | {meldung}\n", env!("CARGO_PKG_VERSION"));
    for zeile in stapel.map(stapel_bereinigen).unwrap_or_default() {
        text.push_str("    ");
        text.push_str(&zeile);
        text.push('\n');
    }
    text
}

/// Pfade enthalten oft den Windows-Benutzernamen, also den echten Namen: durch Platzhalter ersetzen.
pub fn pfade_ersetzen(text: &str, daten_ordner: &Path, benutzer_ordner: Option<&str>) -> String {
    let mut t = text.replace(&daten_ordner.display().to_string(), "<Daten>");
    if let Some(b) = benutzer_ordner.filter(|b| !b.is_empty()) {
        t = t.replace(b, "<Benutzer>");
    }
    t
}

/// Hält mehrere Threads auseinander, die gleichzeitig schreiben oder kürzen.
static SCHREIBEN: Mutex<()> = Mutex::new(());

/// Hängt einen Eintrag an und hält die Datei klein. Scheitert still (Ausgabe nur auf stderr).
pub fn schreiben(daten_ordner: &Path, quelle: &str, meldung: &str, stapel: Option<&str>) {
    let _sperre = SCHREIBEN.lock().unwrap_or_else(|e| e.into_inner());
    schreiben_ohne_sperre(daten_ordner, quelle, meldung, stapel);
}

/// Für einen Absturz: schreibt nur, wenn gerade niemand schreibt. Stürzt das Programm beim Schreiben
/// selbst ab, würde Warten auf die Sperre das Programm hängen lassen.
pub fn schreiben_im_absturz(daten_ordner: &Path, meldung: &str) {
    // Eine durch einen früheren Absturz „vergiftete“ Sperre ist frei und darf benutzt werden
    let sperre = match SCHREIBEN.try_lock() {
        Ok(s) => Some(s),
        Err(std::sync::TryLockError::Poisoned(p)) => Some(p.into_inner()),
        Err(std::sync::TryLockError::WouldBlock) => None,
    };
    if sperre.is_some() {
        schreiben_ohne_sperre(daten_ordner, "absturz", meldung, None);
    }
}

fn schreiben_ohne_sperre(daten_ordner: &Path, quelle: &str, meldung: &str, stapel: Option<&str>) {
    let zeit = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let benutzer = std::env::var("USERPROFILE").ok();
    let meldung = pfade_ersetzen(meldung, daten_ordner, benutzer.as_deref());
    if let Err(e) = anhaengen(daten_ordner, &eintrag(&zeit, quelle, &meldung, stapel), MAX_BYTES) {
        eprintln!("Fehlerprotokoll nicht geschrieben: {e}");
    }
}

fn anhaengen(daten_ordner: &Path, text: &str, max_bytes: u64) -> std::io::Result<()> {
    std::fs::create_dir_all(daten_ordner)?;
    let datei = pfad(daten_ordner);
    {
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&datei)?;
        f.write_all(text.as_bytes())?;
    }
    if std::fs::metadata(&datei)?.len() > max_bytes {
        kuerzen(&datei, max_bytes / 2)?;
    }
    Ok(())
}

/// Behält die jüngsten Einträge, höchstens `behalten` Bytes, und schneidet an einem Eintragsanfang.
fn kuerzen(datei: &Path, behalten: u64) -> std::io::Result<()> {
    let inhalt = std::fs::read(datei)?;
    let behalten = behalten as usize;
    let mut start = inhalt.len().saturating_sub(behalten);
    // Bis zum nächsten Eintrag vorrücken: Zeilenanfang, der nicht eingerückt ist
    while start < inhalt.len() {
        if (start == 0 || inhalt[start - 1] == b'\n') && inhalt[start] != b' ' {
            break;
        }
        start += 1;
    }
    let neu = datei.with_extension("txt.neu");
    std::fs::write(&neu, &inhalt[start..])?;
    std::fs::rename(&neu, datei)
}

/// Inhalt des Protokolls (für den Fehlerbericht, KAN-277); fehlt die Datei, leer.
pub fn lesen(daten_ordner: &Path) -> String {
    std::fs::read_to_string(pfad(daten_ordner)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keine_zahlen_und_namen() {
        let t = bereinigen("„MSCI World“ bei der Sparkasse: 1.234,56 € am 01.06.2026, Konto \"Depot 7\"");
        assert_eq!(t, "„…“ bei der Sparkasse: # € am #, Konto „…“");
        assert!(!t.chars().any(|c| c.is_ascii_digit()));
        // Satzpunkt nach einer Zahl bleibt
        assert_eq!(bereinigen("Kommazahl 12.5 als Parameter."), "Kommazahl # als Parameter.");
        assert_eq!(bereinigen("Version 5."), "Version #.");
        // Nicht geschlossenes Anführungszeichen: Rest der Zeile weg
        assert_eq!(bereinigen("Name „Geheim\nweiter"), "Name „…\nweiter");
    }

    #[test]
    fn namen_mit_eigenen_anfuehrungszeichen_bleiben_ganz_weg() {
        // KAN-301: JSON mit maskiertem Anführungszeichen, Name mit typografischen Anführungszeichen
        assert_eq!(bereinigen(r#"bekam "Sparkasse \"Giro\" Plus" als Zahl"#), "bekam „…“ als Zahl");
        assert_eq!(bereinigen("„Fonds „Alpha“ Plus“ verschoben"), "„…“ verschoben");
        assert_eq!(bereinigen("Cannot read properties of undefined (reading 'Sparkasse')"), "Cannot read properties of undefined (reading „…“)");
        assert_eq!(bereinigen("‚Depot‘ und ›Giro‹"), "„…“ und „…“");
        // Apostroph mitten im Wort ist kein Anführungszeichen
        assert_eq!(bereinigen("Can't do it"), "Can't do it");
        // Auch andere Ziffern als 0–9
        assert_eq!(bereinigen("Betrag １２３"), "Betrag #");
        let iban = bereinigen("IBAN DE89370400440532013000");
        assert!(!iban.chars().any(char::is_numeric), "{iban}");
    }

    #[test]
    fn pfade_ohne_benutzernamen() {
        let daten = Path::new(r"C:\Users\Hans Müller\Documents\Vermögensblick\Daten");
        let t = pfade_ersetzen(
            r"Die Datei fehlt: C:\Users\Hans Müller\Documents\Vermögensblick\Daten\vermoegen.db; C:\Users\Hans Müller\x",
            daten,
            Some(r"C:\Users\Hans Müller"),
        );
        assert_eq!(t, r"Die Datei fehlt: <Daten>\vermoegen.db; <Benutzer>\x");
    }

    #[test]
    fn gleichzeitiges_schreiben_verliert_nichts() {
        let ordner = tempfile::tempdir().unwrap();
        let pfad = ordner.path().to_path_buf();
        let faeden: Vec<_> = (0..8)
            .map(|f| {
                let p = pfad.clone();
                std::thread::spawn(move || {
                    for _ in 0..25 {
                        schreiben(&p, &format!("faden {}", ["a", "b", "c", "d", "e", "f", "g", "h"][f]), "Meldung", None);
                    }
                })
            })
            .collect();
        for f in faeden {
            f.join().unwrap();
        }
        let inhalt = lesen(&pfad);
        assert_eq!(inhalt.lines().count(), 200);
        assert!(inhalt.lines().all(|z| z.ends_with("| Meldung")));
    }

    #[test]
    fn eintrag_hat_zeit_version_quelle_und_nur_stapelzeilen() {
        let e = eintrag(
            "2026-12-09 10:00:00",
            "oberflaeche",
            "Kauf über 1500 € für „ETF“\nzweite Zeile",
            Some("Error: Kauf über 1500 €\n    at speichern (index.js:12:34)\n    at onClick (index.js:56:7)"),
        );
        let zeilen: Vec<&str> = e.lines().collect();
        assert_eq!(
            zeilen[0],
            format!("2026-12-09 10:00:00 | Version {} | oberflaeche | Kauf über # € für „…“ zweite Zeile", env!("CARGO_PKG_VERSION"))
        );
        assert_eq!(&zeilen[1..], ["    at speichern (index.js:12:34)", "    at onClick (index.js:56:7)"]);
        assert!(!e.contains("1500"));
    }

    #[test]
    fn groesse_ist_begrenzt_und_juengste_eintraege_bleiben() {
        let ordner = tempfile::tempdir().unwrap();
        for i in 0..200 {
            let text = format!("Eintrag {i:03} {}\n    at x (y.js:1:2)\n", "x".repeat(40));
            anhaengen(ordner.path(), &text, 2_000).unwrap();
        }
        let inhalt = lesen(ordner.path());
        assert!(inhalt.len() as u64 <= 2_000, "{} Bytes", inhalt.len());
        assert!(inhalt.starts_with("Eintrag "), "beginnt mitten im Eintrag: {:?}", &inhalt[..20]);
        assert!(inhalt.contains("Eintrag 199"));
        assert!(!inhalt.contains("Eintrag 000"));
    }

    #[test]
    fn schreiben_legt_ordner_und_datei_an() {
        let ordner = tempfile::tempdir().unwrap();
        let daten = ordner.path().join("Daten");
        schreiben(&daten, "befehl ausfuehren", "Datenbankfehler: UNIQUE constraint failed: konto.name", None);
        let inhalt = lesen(&daten);
        assert!(inhalt.contains("| befehl ausfuehren | Datenbankfehler: UNIQUE constraint failed: konto.name"));
        assert_eq!(inhalt.lines().count(), 1);
    }
}

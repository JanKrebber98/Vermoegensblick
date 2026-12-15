//! Textdateien für den Nutzer anlegen (Fehlerbericht KAN-277, Export KAN-70): Name mit Datum,
//! am selben Tag `_2`, `_3` …, nie wird eine vorhandene Datei überschrieben. Für Windows-Editor und
//! Excel: UTF-8 mit BOM und `\r\n`. Scheitert das Schreiben, bleibt keine halbe Datei liegen.

use std::io::Write;
use std::path::{Path, PathBuf};

/// Höchstens so viele Dateien gleichen Namens an einem Tag.
pub const MAX_NUMMER: u32 = 99;

/// `Stamm_JJJJ-MM-TT.endung`, ab der zweiten Datei des Tages `Stamm_JJJJ-MM-TT_2.endung`.
pub fn dateiname(stamm: &str, endung: &str, tag: chrono::NaiveDate, nummer: u32) -> String {
    let datum = tag.format("%Y-%m-%d");
    if nummer <= 1 { format!("{stamm}_{datum}.{endung}") } else { format!("{stamm}_{datum}_{nummer}.{endung}") }
}

pub fn textdatei_anlegen(ordner: &Path, stamm: &str, endung: &str, tag: chrono::NaiveDate, text: &str) -> std::io::Result<PathBuf> {
    let inhalt = format!("\u{FEFF}{}", text.replace("\r\n", "\n").replace('\n', "\r\n"));
    for nummer in 1..=MAX_NUMMER {
        let pfad = ordner.join(dateiname(stamm, endung, tag, nummer));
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
    Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, format!("zu viele Dateien „{stamm}“ an diesem Tag")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn name_mit_stamm_datum_und_nummer() {
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        assert_eq!(dateiname("Vermoegen", "csv", tag, 1), "Vermoegen_2026-12-15.csv");
        assert_eq!(dateiname("Vermoegen", "csv", tag, 3), "Vermoegen_2026-12-15_3.csv");
    }
}

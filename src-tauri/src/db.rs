//! Verschlüsselte SQLite-Datenbank: öffnen, Migrationen, Sicherungen, Abfragen.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use chrono::{Local, NaiveDateTime};
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value as JsonValue};

use crate::crypto::DbKey;

pub const DB_DATEI: &str = "vermoegensblick.db";
pub const SCHLUESSEL_DATEI: &str = "schluessel.json";
pub const SICHERUNGS_ORDNER: &str = "Sicherungen";

/// Migrationen in fester Reihenfolge. Index + 1 = Schemaversion (`PRAGMA user_version`).
/// Neue Migrationen nur hinten anhängen, bestehende nie ändern.
const MIGRATIONEN: &[&str] = &[
    include_str!("../migrations/0001_schema.sql"),
    include_str!("../migrations/0002_startvorschlaege.sql"),
    include_str!("../migrations/0003_vorlagen_felder.sql"),
    include_str!("../migrations/0004_position_beendet.sql"),
    include_str!("../migrations/0005_buchung_papierkorb.sql"),
];

/// Ab diesem Alter legt der Start eine neue automatische Sicherung an.
const SICHERUNG_NACH_STUNDEN: i64 = 20;
const BEHALTEN_TAEGLICH: usize = 30;
const BEHALTEN_MONATLICH: usize = 12;

#[derive(Debug, thiserror::Error)]
pub enum DbFehler {
    #[error("Die Datenbank passt nicht zur Schlüsseldatei oder ist beschädigt.")]
    FalscherSchluessel,
    #[error("Die Datei mit deinen Daten fehlt: {0}. Bitte nichts neu einrichten, sondern Jan Bescheid geben. Die Sicherungen liegen im Ordner „Sicherungen“ daneben.")]
    DateiFehlt(String),
    #[error("Datenbankfehler: {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("Dateifehler: {0}")]
    Datei(#[from] std::io::Error),
    #[error("{0}")]
    Sonstiges(String),
}

fn key_pragma(key: &DbKey) -> String {
    // Rohschlüssel (x'…'): SQLCipher überspringt dann die eigene Schlüsselableitung.
    format!("PRAGMA key = \"x'{}'\";", hex::encode(key))
}

/// Öffnet eine vorhandene verschlüsselte Datenbank. Legt nie eine neue an: Fehlt die
/// Datei, ist das ein Fehler und kein leerer Neuanfang.
pub fn oeffnen(pfad: &Path, key: &DbKey) -> Result<Connection, DbFehler> {
    if !pfad.exists() {
        return Err(DbFehler::DateiFehlt(pfad.display().to_string()));
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    verbinden(Connection::open_with_flags(pfad, flags)?, key)
}

/// Legt eine neue verschlüsselte Datenbank an (nur beim Einrichten).
pub fn anlegen(pfad: &Path, key: &DbKey) -> Result<Connection, DbFehler> {
    if pfad.exists() {
        return Err(DbFehler::Sonstiges(format!("{} existiert bereits", pfad.display())));
    }
    verbinden(Connection::open(pfad)?, key)
}

fn verbinden(conn: Connection, key: &DbKey) -> Result<Connection, DbFehler> {
    // Feste Meldung: rusqlite hängt sonst den SQL-Text (mit dem Schlüssel) an die Meldung (KAN-301)
    conn.execute_batch(&key_pragma(key))
        .map_err(|_| DbFehler::Sonstiges("Der Schlüssel ließ sich nicht setzen.".into()))?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    // Erst ein Lesezugriff zeigt, ob der Schlüssel passt.
    if let Err(e) = conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0)) {
        return Err(match e.sqlite_error_code() {
            Some(rusqlite::ErrorCode::NotADatabase) => DbFehler::FalscherSchluessel,
            _ => DbFehler::Sql(e),
        });
    }
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    Ok(conn)
}

pub fn schemaversion(conn: &Connection) -> Result<usize, DbFehler> {
    Ok(conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? as usize)
}

pub fn ziel_schemaversion() -> usize {
    MIGRATIONEN.len()
}

/// Spielt fehlende Migrationen ein, jede in einer eigenen Transaktion.
pub fn migrieren(conn: &mut Connection) -> Result<usize, DbFehler> {
    let aktuell = schemaversion(conn)?;
    if aktuell > MIGRATIONEN.len() {
        return Err(DbFehler::Sonstiges(format!(
            "Die Daten stammen aus einer neueren Programmversion (Schema {aktuell}). Bitte die neueste Version von Vermögensblick.exe verwenden."
        )));
    }
    for (i, sql) in MIGRATIONEN.iter().enumerate().skip(aktuell) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(MIGRATIONEN.len() - aktuell)
}

// ---------------------------------------------------------------------------
// Sicherungen
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone, Debug)]
pub struct Sicherung {
    pub datei: String,
    pub zeitpunkt: String,
    pub groesse: u64,
}

const ZEIT_FORMAT: &str = "%Y-%m-%d_%H%M%S";
const SICHERUNGS_PRAEFIX: &str = "vermoegensblick_";

fn zeitpunkt_aus_name(name: &str) -> Option<NaiveDateTime> {
    let rest = name.strip_prefix(SICHERUNGS_PRAEFIX)?.strip_suffix(".db")?;
    NaiveDateTime::parse_from_str(rest, ZEIT_FORMAT).ok()
}

/// Unterordner für Sicherungen vor einer Migration. Sie zählen nicht zur Tages- und
/// Monatsaufbewahrung, damit „Jetzt sichern“ am selben Tag sie nicht verdrängt.
pub const VOR_UPDATE_ORDNER: &str = "Vor Updates";
const BEHALTEN_VOR_UPDATE: usize = 5;

/// Schreibt eine konsistente, verschlüsselte Kopie per `VACUUM INTO` und legt die
/// Schlüsseldatei daneben, damit die Sicherung auch allein wiederherstellbar ist.
pub fn sichern(conn: &Connection, daten_ordner: &Path, ziel_ordner: &Path) -> Result<Sicherung, DbFehler> {
    sichern_als(conn, daten_ordner, ziel_ordner, "vermoegensblick")
}

/// Sicherung vor einer Migration in `Sicherungen\Vor Updates`, die letzten fünf bleiben.
pub fn sichern_vor_migration(conn: &Connection, daten_ordner: &Path, von_version: usize) -> Result<Sicherung, DbFehler> {
    let ordner = daten_ordner.join(SICHERUNGS_ORDNER).join(VOR_UPDATE_ORDNER);
    let s = sichern_als(conn, daten_ordner, &ordner, &format!("vor_schema{}", von_version + 1))?;
    let mut alte: Vec<_> = std::fs::read_dir(&ordner)?
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| n.starts_with("vor_schema") && n.ends_with(".db"))
        .collect();
    // Der Zeitstempel steht am Ende des Namens: nach ihm sortieren, neueste zuerst.
    alte.sort_by(|a, b| zeit_aus_endung(b).cmp(&zeit_aus_endung(a)));
    for name in alte.into_iter().skip(BEHALTEN_VOR_UPDATE) {
        let _ = std::fs::remove_file(ordner.join(name));
    }
    Ok(s)
}

fn zeit_aus_endung(name: &str) -> Option<NaiveDateTime> {
    let ohne = name.strip_suffix(".db")?;
    let zeit = ohne.get(ohne.len().checked_sub(17)?..)?;
    NaiveDateTime::parse_from_str(zeit, ZEIT_FORMAT).ok()
}

fn sichern_als(conn: &Connection, daten_ordner: &Path, ziel_ordner: &Path, praefix: &str) -> Result<Sicherung, DbFehler> {
    std::fs::create_dir_all(ziel_ordner)?;
    let mut jetzt = Local::now().naive_local();
    let mut name = format!("{praefix}_{}.db", jetzt.format(ZEIT_FORMAT));
    // Zwei Sicherungen in derselben Sekunde: eine Sekunde weiterzählen.
    while ziel_ordner.join(&name).exists() {
        jetzt += chrono::Duration::seconds(1);
        name = format!("{praefix}_{}.db", jetzt.format(ZEIT_FORMAT));
    }
    let ziel = ziel_ordner.join(&name);
    let ziel_str = ziel
        .to_str()
        .ok_or_else(|| DbFehler::Sonstiges("Pfad der Sicherung ist ungültig".into()))?;
    conn.execute("VACUUM INTO ?1", [ziel_str])?;
    // Auf die Platte zwingen, bevor die Sicherung als erledigt gilt. Unter Windows braucht
    // FlushFileBuffers Schreibrecht, daher nicht `File::open` (nur Lesen).
    std::fs::OpenOptions::new().write(true).open(&ziel)?.sync_all()?;
    let schluessel = daten_ordner.join(SCHLUESSEL_DATEI);
    if schluessel.exists() {
        std::fs::copy(&schluessel, ziel_ordner.join(SCHLUESSEL_DATEI))?;
    }
    Ok(Sicherung {
        datei: name,
        zeitpunkt: jetzt.format("%Y-%m-%dT%H:%M:%S").to_string(),
        groesse: std::fs::metadata(&ziel)?.len(),
    })
}

pub fn sicherungen_auflisten(ordner: &Path) -> Result<Vec<Sicherung>, DbFehler> {
    let mut liste = Vec::new();
    if !ordner.exists() {
        return Ok(liste);
    }
    for eintrag in std::fs::read_dir(ordner)? {
        let eintrag = eintrag?;
        let name = eintrag.file_name().to_string_lossy().to_string();
        if let Some(zeit) = zeitpunkt_aus_name(&name) {
            liste.push(Sicherung {
                datei: name,
                zeitpunkt: zeit.format("%Y-%m-%dT%H:%M:%S").to_string(),
                groesse: eintrag.metadata()?.len(),
            });
        }
    }
    liste.sort_by(|a, b| b.zeitpunkt.cmp(&a.zeitpunkt));
    Ok(liste)
}

/// Welche Sicherungen bleiben: die jeweils neueste der letzten 30 Tage und der
/// letzten 12 Monate (Kalendertage bzw. -monate, an denen gesichert wurde).
pub fn zu_loeschen(namen: &[String]) -> Vec<String> {
    let mut mit_zeit: Vec<(NaiveDateTime, &String)> =
        namen.iter().filter_map(|n| zeitpunkt_aus_name(n).map(|z| (z, n))).collect();
    mit_zeit.sort_by(|a, b| b.0.cmp(&a.0)); // neueste zuerst

    let mut behalten = std::collections::HashSet::new();
    let mut tage = Vec::new();
    let mut monate = Vec::new();
    for (zeit, name) in &mit_zeit {
        let tag = zeit.date();
        if !tage.contains(&tag) && tage.len() < BEHALTEN_TAEGLICH {
            tage.push(tag);
            behalten.insert(*name);
        }
        let monat = zeit.format("%Y-%m").to_string();
        if !monate.contains(&monat) && monate.len() < BEHALTEN_MONATLICH {
            monate.push(monat);
            behalten.insert(*name);
        }
    }
    mit_zeit
        .iter()
        .filter(|(_, n)| !behalten.contains(n))
        .map(|(_, n)| (*n).clone())
        .collect()
}

/// Löscht alte Sicherungen. Eine Datei, die sich nicht löschen lässt (z. B. vom
/// Virenscanner geöffnet), wird übersprungen und beim nächsten Mal erneut versucht.
pub fn aufraeumen(ordner: &Path) -> Result<(), DbFehler> {
    let namen: Vec<String> = sicherungen_auflisten(ordner)?.into_iter().map(|s| s.datei).collect();
    for name in zu_loeschen(&namen) {
        if let Err(e) = std::fs::remove_file(ordner.join(&name)) {
            eprintln!("Alte Sicherung {name} nicht gelöscht: {e}");
        }
    }
    Ok(())
}

/// Sichert, wenn die letzte Sicherung älter als 20 Stunden ist, keine existiert oder
/// die letzte in der Zukunft liegt (Uhr war einmal falsch gestellt).
pub fn sichern_falls_faellig(conn: &Connection, daten_ordner: &Path) -> Result<Option<Sicherung>, DbFehler> {
    let ordner = daten_ordner.join(SICHERUNGS_ORDNER);
    let letzte = sicherungen_auflisten(&ordner)?
        .first()
        .and_then(|s| zeitpunkt_aus_name(&s.datei));
    if !ist_faellig(letzte, Local::now().naive_local()) {
        return Ok(None);
    }
    let s = sichern(conn, daten_ordner, &ordner)?;
    aufraeumen(&ordner)?;
    Ok(Some(s))
}

fn ist_faellig(letzte: Option<NaiveDateTime>, jetzt: NaiveDateTime) -> bool {
    match letzte {
        None => true,
        Some(z) if z > jetzt => true,
        Some(z) => jetzt - z > chrono::Duration::hours(SICHERUNG_NACH_STUNDEN),
    }
}

/// Ordner auf dem USB-Stick, in dem die Sicherungen liegen (KAN-68).
pub const USB_ORDNER: &str = "Vermoegensblick-Sicherung";

/// Sicherung auf ein Laufwerk (USB-Stick): `<wurzel>\Vermoegensblick-Sicherung\vermoegensblick_JJJJ-MM-TT.db`
/// und `schluessel.json` daneben. Die Kopie bleibt verschlüsselt. Am selben Tag ersetzt eine neue Sicherung
/// die vorige. Beide Dateien entstehen erst unter `.neu` und werden nach dem Schreiben umbenannt: Wird der
/// Stick mittendrin abgezogen, bleibt die vorige Sicherung heil.
pub fn auf_laufwerk_sichern(
    conn: &Connection,
    daten_ordner: &Path,
    wurzel: &Path,
    tag: chrono::NaiveDate,
) -> Result<Sicherung, DbFehler> {
    let ordner = wurzel.join(USB_ORDNER);
    std::fs::create_dir_all(&ordner)?;
    let name = format!("{SICHERUNGS_PRAEFIX}{}.db", tag.format("%Y-%m-%d"));
    let ziel = ordner.join(&name);
    let neu = ordner.join(format!("{name}.neu"));
    // Rest eines abgebrochenen Versuchs: VACUUM INTO schreibt nie in eine vorhandene Datei.
    if neu.exists() {
        std::fs::remove_file(&neu)?;
    }
    let neu_str = neu
        .to_str()
        .ok_or_else(|| DbFehler::Sonstiges("Pfad der Sicherung ist ungültig".into()))?;
    conn.execute("VACUUM INTO ?1", [neu_str])?;
    std::fs::OpenOptions::new().write(true).open(&neu)?.sync_all()?;

    let schluessel = daten_ordner.join(SCHLUESSEL_DATEI);
    let schluessel_neu = ordner.join(format!("{SCHLUESSEL_DATEI}.neu"));
    std::fs::copy(&schluessel, &schluessel_neu)?;
    std::fs::OpenOptions::new().write(true).open(&schluessel_neu)?.sync_all()?;

    std::fs::rename(&neu, &ziel)?;
    std::fs::rename(&schluessel_neu, ordner.join(SCHLUESSEL_DATEI))?;
    Ok(Sicherung {
        datei: name,
        zeitpunkt: Local::now().naive_local().format("%Y-%m-%dT%H:%M:%S").to_string(),
        groesse: std::fs::metadata(&ziel)?.len(),
    })
}

// ---------------------------------------------------------------------------
// Allgemeine Abfragen für die Oberfläche
// ---------------------------------------------------------------------------

#[derive(Deserialize, Debug)]
pub struct Befehl {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<JsonValue>,
}

#[derive(Serialize, Debug)]
pub struct Ergebnis {
    pub aenderungen: usize,
    pub letzte_id: i64,
}

fn json_zu_sql(v: &JsonValue) -> Result<SqlValue, DbFehler> {
    Ok(match v {
        JsonValue::Null => SqlValue::Null,
        JsonValue::Bool(b) => SqlValue::Integer(*b as i64),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else {
                // Geldbeträge sind Cent-Integer, Kurse Dezimaltext. Eine Kommazahl hier ist ein Programmierfehler.
                return Err(DbFehler::Sonstiges(format!(
                    "Kommazahl {n} als Parameter: Beträge als Cent, Kurse als Text übergeben"
                )));
            }
        }
        JsonValue::String(s) => SqlValue::Text(s.clone()),
        andere => SqlValue::Text(andere.to_string()),
    })
}

fn sql_zu_json(v: ValueRef<'_>) -> JsonValue {
    match v {
        ValueRef::Null => JsonValue::Null,
        ValueRef::Integer(i) => JsonValue::Number(i.into()),
        ValueRef::Real(f) => Number::from_f64(f).map(JsonValue::Number).unwrap_or(JsonValue::Null),
        ValueRef::Text(t) => JsonValue::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => JsonValue::String(hex::encode(b)),
    }
}

pub fn abfrage(conn: &Connection, befehl: &Befehl) -> Result<Vec<Map<String, JsonValue>>, DbFehler> {
    let params: Vec<SqlValue> = befehl.params.iter().map(json_zu_sql).collect::<Result<_, _>>()?;
    let mut stmt = conn.prepare(&befehl.sql)?;
    let spalten: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();
    let zeilen = stmt.query_map(params_from_iter(params), |row| {
        let mut m = Map::new();
        for (i, name) in spalten.iter().enumerate() {
            m.insert(name.clone(), sql_zu_json(row.get_ref(i)?));
        }
        Ok(m)
    })?;
    Ok(zeilen.collect::<Result<_, _>>()?)
}

/// Führt alle Befehle in einer Transaktion aus: entweder alle oder keiner.
pub fn ausfuehren(conn: &mut Connection, befehle: &[Befehl]) -> Result<Vec<Ergebnis>, DbFehler> {
    let tx = conn.transaction()?;
    let mut ergebnisse = Vec::with_capacity(befehle.len());
    for b in befehle {
        let params: Vec<SqlValue> = b.params.iter().map(json_zu_sql).collect::<Result<_, _>>()?;
        let aenderungen = tx.execute(&b.sql, params_from_iter(params))?;
        ergebnisse.push(Ergebnis { aenderungen, letzte_id: tx.last_insert_rowid() });
    }
    tx.commit()?;
    Ok(ergebnisse)
}

/// Daten-Ordner: `Daten` neben der .exe, oder per Umgebungsvariable `VERMOEGENSBLICK_DATEN`.
pub fn daten_ordner() -> Result<PathBuf, DbFehler> {
    if let Ok(p) = std::env::var("VERMOEGENSBLICK_DATEN") {
        return Ok(PathBuf::from(p));
    }
    let exe = std::env::current_exe()?;
    let ordner = exe
        .parent()
        .ok_or_else(|| DbFehler::Sonstiges("Programmordner nicht gefunden".into()))?;
    Ok(ordner.join("Daten"))
}

/// Für Tests und Diagnose: Tabellen mit Zeilenzahl.
pub fn tabellen_uebersicht(conn: &Connection) -> Result<BTreeMap<String, i64>, DbFehler> {
    let mut stmt = conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")?;
    let namen: Vec<String> = stmt.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    let mut m = BTreeMap::new();
    for n in namen {
        let anzahl: i64 = conn.query_row(&format!("SELECT count(*) FROM \"{n}\""), [], |r| r.get(0))?;
        m.insert(n, anzahl);
    }
    Ok(m)
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: DbKey = [7u8; 32];

    #[test]
    fn migration_legt_alle_tabellen_und_startvorschlaege_an() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = anlegen(&dir.path().join(DB_DATEI), &KEY).unwrap();
        assert_eq!(migrieren(&mut conn).unwrap(), MIGRATIONEN.len());
        assert_eq!(schemaversion(&conn).unwrap(), MIGRATIONEN.len());
        let t = tabellen_uebersicht(&conn).unwrap();
        for name in [
            "profil", "konto", "topf", "klasse", "typ", "feld_definition", "position", "feld_wert",
            "wertstand", "buchung", "ertrag", "freistellung", "csv_zuordnung", "einstellung",
        ] {
            assert!(t.contains_key(name), "Tabelle {name} fehlt");
        }
        assert_eq!(t["klasse"], 3);
        assert_eq!(t["typ"], 6);
        // Vorlagen-Felder der Startvorschläge (0003): ETF 4 + Fonds 4 + Aktie 2 + Festgeld 2 + Tagesgeld 1
        assert_eq!(t["feld_definition"], 13);
        // Zweiter Lauf ändert nichts.
        assert_eq!(migrieren(&mut conn).unwrap(), 0);
    }

    #[test]
    fn falscher_schluessel_wird_erkannt() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join(DB_DATEI);
        let mut conn = anlegen(&pfad, &KEY).unwrap();
        migrieren(&mut conn).unwrap();
        drop(conn);
        assert!(matches!(oeffnen(&pfad, &[8u8; 32]), Err(DbFehler::FalscherSchluessel)));
    }

    #[test]
    fn ausfuehren_ist_alles_oder_nichts() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = anlegen(&dir.path().join(DB_DATEI), &KEY).unwrap();
        migrieren(&mut conn).unwrap();
        let befehle = vec![
            Befehl { sql: "INSERT INTO konto (profil_id, bank, name) VALUES (1, 'Sparkasse', 'Tagesgeld')".into(), params: vec![] },
            Befehl { sql: "INSERT INTO konto (profil_id, bank, name) VALUES (999, 'X', 'Y')".into(), params: vec![] },
        ];
        assert!(ausfuehren(&mut conn, &befehle).is_err());
        let n: i64 = conn.query_row("SELECT count(*) FROM konto", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0, "Fremdschlüssel verletzt: nichts darf gespeichert sein");
    }

    #[test]
    fn abfrage_liefert_zeilen_als_objekte() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = anlegen(&dir.path().join(DB_DATEI), &KEY).unwrap();
        migrieren(&mut conn).unwrap();
        let zeilen = abfrage(
            &conn,
            &Befehl { sql: "SELECT name, eingabeart FROM typ WHERE klasse_id = ?1 ORDER BY reihenfolge".into(), params: vec![1.into()] },
        )
        .unwrap();
        assert_eq!(zeilen.len(), 4);
        assert_eq!(zeilen[0]["name"], "ETF");
        assert_eq!(zeilen[3]["name"], "APO");
    }

    #[test]
    fn kommazahl_als_parameter_wird_abgelehnt() {
        assert!(json_zu_sql(&serde_json::json!(98.4)).is_err());
        assert!(json_zu_sql(&serde_json::json!(9840)).is_ok());
    }

    #[test]
    fn sicherung_ist_verschluesselt_und_lesbar() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = anlegen(&dir.path().join(DB_DATEI), &KEY).unwrap();
        migrieren(&mut conn).unwrap();
        std::fs::write(dir.path().join(SCHLUESSEL_DATEI), "{}").unwrap();
        let ordner = dir.path().join(SICHERUNGS_ORDNER);
        let s = sichern(&conn, dir.path(), &ordner).unwrap();
        let bytes = std::fs::read(ordner.join(&s.datei)).unwrap();
        assert!(!bytes.starts_with(b"SQLite format 3"));
        assert!(ordner.join(SCHLUESSEL_DATEI).exists());
        let kopie = oeffnen(&ordner.join(&s.datei), &KEY).unwrap();
        assert_eq!(schemaversion(&kopie).unwrap(), MIGRATIONEN.len());
        // Zweite Sicherung in derselben Sekunde überschreibt nichts.
        let s2 = sichern(&conn, dir.path(), &ordner).unwrap();
        assert_ne!(s.datei, s2.datei);
        assert_eq!(sicherungen_auflisten(&ordner).unwrap().len(), 2);
    }

    #[test]
    fn usb_sicherung_ist_verschluesselt_und_ersetzt_die_vom_selben_tag() {
        let dir = tempfile::tempdir().unwrap();
        let stick = tempfile::tempdir().unwrap();
        let mut conn = anlegen(&dir.path().join(DB_DATEI), &KEY).unwrap();
        migrieren(&mut conn).unwrap();
        std::fs::write(dir.path().join(SCHLUESSEL_DATEI), "{\"v\":1}").unwrap();
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();

        let s = auf_laufwerk_sichern(&conn, dir.path(), stick.path(), tag).unwrap();
        assert_eq!(s.datei, "vermoegensblick_2026-12-15.db");
        let ordner = stick.path().join(USB_ORDNER);
        let bytes = std::fs::read(ordner.join(&s.datei)).unwrap();
        assert!(!bytes.starts_with(b"SQLite format 3"), "die Kopie muss verschlüsselt sein");
        assert_eq!(std::fs::read_to_string(ordner.join(SCHLUESSEL_DATEI)).unwrap(), "{\"v\":1}");
        let kopie = oeffnen(&ordner.join(&s.datei), &KEY).unwrap();
        assert_eq!(schemaversion(&kopie).unwrap(), MIGRATIONEN.len());
        drop(kopie);

        // Am selben Tag noch einmal: ersetzt die Datei, mit dem neuen Stand und der neuen Schlüsseldatei
        conn.execute("INSERT INTO konto (profil_id, bank, name) VALUES (1, 'Sparkasse', 'Tagesgeld')", []).unwrap();
        std::fs::write(dir.path().join(SCHLUESSEL_DATEI), "{\"v\":2}").unwrap();
        auf_laufwerk_sichern(&conn, dir.path(), stick.path(), tag).unwrap();
        let namen: Vec<String> = std::fs::read_dir(&ordner).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect();
        assert_eq!(namen.len(), 2, "nur Sicherung und Schlüsseldatei, keine .neu-Reste: {namen:?}");
        let kopie = oeffnen(&ordner.join(&s.datei), &KEY).unwrap();
        let n: i64 = kopie.query_row("SELECT count(*) FROM konto", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        assert_eq!(std::fs::read_to_string(ordner.join(SCHLUESSEL_DATEI)).unwrap(), "{\"v\":2}");

        // Ein anderer Tag kommt dazu, die vorige bleibt
        auf_laufwerk_sichern(&conn, dir.path(), stick.path(), tag.succ_opt().unwrap()).unwrap();
        assert!(ordner.join("vermoegensblick_2026-12-16.db").exists());
        assert!(ordner.join("vermoegensblick_2026-12-15.db").exists());
    }

    #[test]
    fn usb_sicherung_raeumt_abgebrochenen_versuch_weg() {
        let dir = tempfile::tempdir().unwrap();
        let stick = tempfile::tempdir().unwrap();
        let mut conn = anlegen(&dir.path().join(DB_DATEI), &KEY).unwrap();
        migrieren(&mut conn).unwrap();
        std::fs::write(dir.path().join(SCHLUESSEL_DATEI), "{}").unwrap();
        let ordner = stick.path().join(USB_ORDNER);
        std::fs::create_dir_all(&ordner).unwrap();
        // Stick wurde beim letzten Mal mitten im Schreiben abgezogen
        std::fs::write(ordner.join("vermoegensblick_2026-12-15.db.neu"), b"halb").unwrap();
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        let s = auf_laufwerk_sichern(&conn, dir.path(), stick.path(), tag).unwrap();
        assert!(oeffnen(&ordner.join(&s.datei), &KEY).is_ok());
        assert!(!ordner.join("vermoegensblick_2026-12-15.db.neu").exists());
    }

    #[test]
    fn usb_sicherung_ohne_laufwerk_scheitert() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = anlegen(&dir.path().join(DB_DATEI), &KEY).unwrap();
        migrieren(&mut conn).unwrap();
        std::fs::write(dir.path().join(SCHLUESSEL_DATEI), "{}").unwrap();
        // Eine Datei statt eines Laufwerks: der Ordner lässt sich nicht anlegen
        let kein_laufwerk = dir.path().join("abgezogen");
        std::fs::write(&kein_laufwerk, b"").unwrap();
        let tag = chrono::NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();
        assert!(auf_laufwerk_sichern(&conn, dir.path(), &kein_laufwerk, tag).is_err());
    }

    #[test]
    fn fehlende_datenbank_wird_nicht_neu_angelegt() {
        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join(DB_DATEI);
        assert!(matches!(oeffnen(&pfad, &KEY), Err(DbFehler::DateiFehlt(_))));
        assert!(!pfad.exists());
        anlegen(&pfad, &KEY).unwrap();
        assert!(pfad.exists());
        assert!(anlegen(&pfad, &KEY).is_err(), "anlegen darf nichts überschreiben");
    }

    #[test]
    fn sicherung_faellig_auch_bei_zeitstempel_in_der_zukunft() {
        let jetzt = chrono::NaiveDate::from_ymd_opt(2026, 12, 7).unwrap().and_hms_opt(12, 0, 0).unwrap();
        assert!(ist_faellig(None, jetzt));
        assert!(!ist_faellig(Some(jetzt - chrono::Duration::hours(2)), jetzt));
        assert!(ist_faellig(Some(jetzt - chrono::Duration::hours(21)), jetzt));
        assert!(ist_faellig(Some(jetzt + chrono::Duration::days(1000)), jetzt));
    }

    #[test]
    fn sicherungen_vor_migration_bleiben_getrennt_und_begrenzt() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = anlegen(&dir.path().join(DB_DATEI), &KEY).unwrap();
        migrieren(&mut conn).unwrap();
        for _ in 0..7 {
            sichern_vor_migration(&conn, dir.path(), 1).unwrap();
        }
        let ordner = dir.path().join(SICHERUNGS_ORDNER).join(VOR_UPDATE_ORDNER);
        let anzahl = std::fs::read_dir(&ordner)
            .unwrap()
            .filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().ends_with(".db"))
            .count();
        assert_eq!(anzahl, BEHALTEN_VOR_UPDATE);
        // In der normalen Liste tauchen sie nicht auf, die Aufbewahrung fasst sie nicht an.
        assert!(sicherungen_auflisten(&dir.path().join(SICHERUNGS_ORDNER)).unwrap().is_empty());
    }

    #[test]
    fn aufbewahrung_30_tage_und_12_monate() {
        // 400 tägliche Sicherungen, jeweils zwei pro Tag.
        let start = chrono::NaiveDate::from_ymd_opt(2025, 1, 1).unwrap();
        let mut namen = Vec::new();
        for tag in 0..400 {
            let d = start + chrono::Duration::days(tag);
            for stunde in [8, 20] {
                let z = d.and_hms_opt(stunde, 0, 0).unwrap();
                namen.push(format!("vermoegensblick_{}.db", z.format(ZEIT_FORMAT)));
            }
        }
        let weg = zu_loeschen(&namen);
        let bleiben: Vec<_> = namen.iter().filter(|n| !weg.contains(n)).collect();
        // Letzter Tag ist der 04.02.2026. Die 30 Tage decken Januar und Februar 2026 ab,
        // die 12 Monate (März 2025 bis Februar 2026) bringen also 10 weitere.
        assert_eq!(bleiben.len(), 30 + 10);
        // Die allerneueste bleibt immer.
        assert!(bleiben.contains(&namen.last().unwrap()));
    }
}

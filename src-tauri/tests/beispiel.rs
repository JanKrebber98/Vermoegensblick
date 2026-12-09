//! Prüft die Beispiel-Datenbank (KAN-31) gegen die Anforderungen aus dem Vorgang.
#[allow(dead_code)]
#[path = "../examples/beispiel.rs"]
mod beispiel;

use chrono::NaiveDate;
use rusqlite::Connection;
use vermoegensblick_lib::{crypto, db};

fn schnell(passwort: &str) -> Result<crypto::Einrichtung, crypto::KryptoFehler> {
    crypto::einrichten_mit(passwort, crypto::Argon2Parameter { m_kib: 1024, t: 1, p: 1 })
}

fn stichtag() -> NaiveDate {
    NaiveDate::from_ymd_opt(2026, 12, 9).unwrap()
}

fn oeffnen(ordner: &std::path::Path) -> Connection {
    let datei: crypto::Schluesseldatei =
        serde_json::from_str(&std::fs::read_to_string(ordner.join(db::SCHLUESSEL_DATEI)).unwrap()).unwrap();
    let key = crypto::mit_passwort(&datei, beispiel::PASSWORT).unwrap();
    db::oeffnen(&ordner.join(db::DB_DATEI), &key).unwrap()
}

fn zahl(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn inhalt_wie_im_vorgang() {
    let tmp = tempfile::tempdir().unwrap();
    let ordner = tmp.path().join("beispiel-daten");
    let code = beispiel::erzeugen(&ordner, stichtag(), schnell).unwrap();
    assert!(!code.is_empty());
    let conn = oeffnen(&ordner);

    // Schema aktuell, 3 Konten, Wertpapiere aller Startarten, Fest- und Tagesgeld
    assert_eq!(db::schemaversion(&conn).unwrap(), db::ziel_schemaversion());
    assert_eq!(zahl(&conn, "SELECT count(*) FROM konto"), 3);
    for typ in 1..=6 {
        assert!(zahl(&conn, &format!("SELECT count(*) FROM position WHERE typ_id = {typ}")) >= 1, "Typ {typ} fehlt");
    }
    assert_eq!(zahl(&conn, "SELECT count(*) FROM position WHERE typ_id = 5"), 2);

    // Genauer Weg: Käufe und ein Verkauf, nie mehr verkauft als vorhanden
    let genau: i64 = zahl(&conn, "SELECT id FROM position WHERE erfassung = 'genau'");
    assert_eq!(zahl(&conn, &format!("SELECT count(*) FROM buchung WHERE position_id = {genau} AND art = 'kauf'")), 2);
    assert_eq!(zahl(&conn, &format!("SELECT count(*) FROM buchung WHERE position_id = {genau} AND art = 'verkauf'")), 1);
    let mut stmt = conn
        .prepare(&format!("SELECT art, stueckzahl FROM buchung WHERE position_id = {genau} ORDER BY datum, id"))
        .unwrap();
    let mut bestand = 0.0_f64;
    for z in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).unwrap() {
        let (art, s) = z.unwrap();
        let s: f64 = s.parse().unwrap();
        bestand += if art == "kauf" { s } else { -s };
        assert!(bestand >= 0.0);
    }
    // Die Stückzahl der Wertstände passt zu den Buchungen
    let letzte: String = conn
        .query_row(
            &format!("SELECT stueckzahl FROM wertstand WHERE position_id = {genau} ORDER BY datum DESC LIMIT 1"),
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(letzte.parse::<f64>().unwrap(), bestand);

    // Festgeld: eines in weniger als 30 Tagen fällig, eines läuft länger
    assert_eq!(zahl(&conn, "SELECT count(*) FROM position WHERE typ_id = 5 AND faellig_am > '2026-12-09' AND faellig_am <= '2027-01-08'"), 1);
    assert_eq!(zahl(&conn, "SELECT count(*) FROM position WHERE typ_id = 5 AND faellig_am > '2027-01-08'"), 1);
    // Tagesgeld mit Zins
    assert_eq!(zahl(&conn, "SELECT count(*) FROM position WHERE typ_id = 6 AND zinssatz IS NOT NULL"), 1);

    // Wertstände über mindestens 14 Monate, mit einer Lücke von zwei Monaten
    let (erster, letzter): (String, String) = conn
        .query_row("SELECT min(datum), max(datum) FROM wertstand", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap();
    let erster = NaiveDate::parse_from_str(&erster, "%Y-%m-%d").unwrap();
    let letzter = NaiveDate::parse_from_str(&letzter, "%Y-%m-%d").unwrap();
    assert!((letzter - erster).num_days() >= 14 * 30, "{erster} bis {letzter}");
    assert_eq!(letzter, NaiveDate::from_ymd_opt(2026, 11, 30).unwrap());
    for m in beispiel::LUECKE {
        let monat = beispiel::monatsende(stichtag(), m).format("%Y-%m").to_string();
        assert_eq!(zahl(&conn, &format!("SELECT count(*) FROM wertstand WHERE substr(datum, 1, 7) = '{monat}'")), 0, "Lücke {monat}");
    }
    // In der Lücke läuft der Sparplan weiter (nur der Wertstand fehlt)
    let luecke = beispiel::monatsende(stichtag(), beispiel::LUECKE[0]).format("%Y-%m").to_string();
    assert!(zahl(&conn, &format!("SELECT count(*) FROM buchung WHERE substr(datum, 1, 7) = '{luecke}'")) >= 1);
    // Wie benutzt: zuletzt aktualisiert Ende des Vormonats, Wiederherstellungscode bestätigt
    let einstellung = |k: &str| -> String {
        conn.query_row("SELECT wert FROM einstellung WHERE schluessel = ?1", [k], |r| r.get(0)).unwrap()
    };
    assert_eq!(einstellung("letzte_aktualisierung"), "2026-11-30");
    assert_eq!(einstellung("wiederherstellungscode_bestaetigt"), "2026-12-09");
    // Festgeld wie in der App: ein Wertstand beim Anlegen
    assert_eq!(zahl(&conn, "SELECT count(*) FROM wertstand w JOIN position p ON p.id = w.position_id WHERE p.typ_id = 5 AND w.datum = p.beginn"), 2);
    assert_eq!(zahl(&conn, "SELECT count(*) FROM wertstand w JOIN position p ON p.id = w.position_id WHERE p.typ_id = 5"), 2);
    // „Stand vom“: eine Anlage zuletzt vor Monaten gepflegt
    assert!(zahl(&conn, "SELECT count(*) FROM (SELECT position_id FROM wertstand GROUP BY position_id HAVING max(datum) < '2026-10-01')") >= 1);

    // Bank C: Fest- und Tagesgeld zusammen mehr als 100.000 €
    let bank_c = zahl(
        &conn,
        "SELECT sum(w.betrag) FROM wertstand w JOIN position p ON p.id = w.position_id JOIN konto k ON k.id = p.konto_id
          WHERE k.bank = 'Bank C' AND w.datum = (SELECT max(datum) FROM wertstand WHERE position_id = w.position_id)",
    );
    assert!(bank_c > 10_000_000, "{bank_c} Cent");

    // Jede Wertpapier-Zeile hat Stückzahl und Kurs, jede Betrags-Zeile einen Betrag
    assert_eq!(zahl(&conn, "SELECT count(*) FROM wertstand w JOIN position p ON p.id = w.position_id WHERE p.typ_id <= 4 AND (w.stueckzahl IS NULL OR w.kurs IS NULL)"), 0);
    assert_eq!(zahl(&conn, "SELECT count(*) FROM wertstand w JOIN position p ON p.id = w.position_id WHERE p.typ_id >= 5 AND w.betrag IS NULL"), 0);
    // Feldwerte gehören zu Feldern ihres Typs
    assert_eq!(zahl(&conn, "SELECT count(*) FROM feld_wert v JOIN feld_definition f ON f.id = v.feld_id JOIN position p ON p.id = v.position_id WHERE f.typ_id <> p.typ_id"), 0);
    assert!(zahl(&conn, "SELECT count(*) FROM feld_wert") >= 10);
}

#[test]
fn reproduzierbar_und_echte_daten_bleiben_unberuehrt() {
    let tmp = tempfile::tempdir().unwrap();
    let ordner = tmp.path().join("beispiel-daten");
    let inhalt = |o: &std::path::Path| {
        let conn = oeffnen(o);
        let mut stmt = conn
            .prepare("SELECT position_id, datum, coalesce(stueckzahl, ''), coalesce(kurs, ''), coalesce(betrag, 0) FROM wertstand ORDER BY id")
            .unwrap();
        stmt.query_map([], |r| Ok(format!("{}|{}|{}|{}|{}", r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect::<Vec<_>>()
    };
    beispiel::erzeugen(&ordner, stichtag(), schnell).unwrap();
    let erst = inhalt(&ordner);
    // Ein zweiter Lauf ersetzt die Beispiel-Datenbank und ergibt dieselben Werte
    beispiel::erzeugen(&ordner, stichtag(), schnell).unwrap();
    assert_eq!(inhalt(&ordner), erst);

    // Ein Ordner mit anderen Dateien (echte Daten) wird nicht angefasst
    let echt = tmp.path().join("Daten");
    std::fs::create_dir_all(&echt).unwrap();
    std::fs::write(echt.join(db::DB_DATEI), b"echte Daten").unwrap();
    let fehler = beispiel::erzeugen(&echt, stichtag(), schnell).unwrap_err();
    assert!(fehler.contains("nie überschrieben"), "{fehler}");
    assert_eq!(std::fs::read(echt.join(db::DB_DATEI)).unwrap(), b"echte Daten");
}

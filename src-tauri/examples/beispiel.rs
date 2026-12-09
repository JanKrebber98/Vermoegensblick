//! Beispiel-Datenbank (KAN-31): erfundene Konten, Anlagen und Werte zum Entwickeln und Vorführen.
//!
//! Aufruf (aus `src-tauri`):
//!     cargo run --example beispiel -- ..\beispiel-daten
//!     cargo run --example beispiel -- ..\beispiel-daten --stichtag 2026-12-09
//!
//! Danach die App mit diesem Ordner starten (PowerShell):
//!     $env:VERMOEGENSBLICK_DATEN = "C:\…\beispiel-daten"; npm run tauri dev
//! Passwort: siehe `PASSWORT`.
//!
//! Reproduzierbar: gleicher Stichtag, gleiche Daten (nur Schlüssel und Wiederherstellungscode sind
//! jedes Mal neu). Ohne `--stichtag` gilt heute, damit „bald fällig“ und „Stand vom“ zur Vorführung
//! passen. Der Ordner wird nur angelegt oder ersetzt, wenn er leer ist oder schon eine
//! Beispiel-Datenbank enthält (Datei `BEISPIEL.txt`): echte Daten werden nie überschrieben.
//!
//! Inhalt (angelehnt an die Skizze im Plan):
//! - 3 Konten: Depot A, Depot B, Bank C (Fest- und Tagesgeld)
//! - Wertpapiere: 2 ETF (einer mit Sparplan), 1 Fonds, 2 Aktien (eine in US-Dollar), 1 APO;
//!   die „Beispiel AG“ im genauen Weg mit zwei Käufen und einem Verkauf
//! - Festgeld: eines läuft noch Monate, eines wird in 20 Tagen fällig
//! - Tagesgeld mit Zins
//! - Monatliche Wertstände über 16 Monate mit einer Lücke von zwei Monaten (gekauft wird dort
//!   trotzdem); die APO zuletzt vor drei Monaten gepflegt („Stand vom“); Festgeld wie in der App mit
//!   nur einem Wertstand (hier am Beginn)
//! - Einstellungen wie nach einem Jahr Benutzung: zuletzt aktualisiert Ende des Vormonats,
//!   Wiederherstellungscode bestätigt
//! - Bank C mit mehr als 100.000 € (Hinweis Einlagensicherung)

use std::path::Path;

use chrono::{Datelike, Months, NaiveDate};
use rusqlite::{params, Connection};
use vermoegensblick_lib::{crypto, db};

pub const PASSWORT: &str = "beispiel123";
pub const MARKE: &str = "BEISPIEL.txt";
/// Monate zurück (0 = Ende des Vormonats), in denen niemand Werte eingetragen hat
pub const LUECKE: [i32; 2] = [-6, -5];
pub const ERSTER_MONAT: i32 = -15;

/// Letzter Tag des Monats `versatz` Monate vor dem Vormonat des Stichtags (0 = Ende des Vormonats).
pub fn monatsende(stichtag: NaiveDate, versatz: i32) -> NaiveDate {
    let erster = stichtag.with_day(1).unwrap();
    let ziel = if versatz >= 0 {
        erster + Months::new(versatz as u32)
    } else {
        erster - Months::new((-versatz) as u32)
    };
    ziel.pred_opt().unwrap()
}

fn iso(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

/// Dezimaltext ohne überflüssige Nullen (Stückzahl, Kurs).
fn dez(x: f64, stellen: usize) -> String {
    let t = format!("{x:.stellen$}");
    if t.contains('.') {
        t.trim_end_matches('0').trim_end_matches('.').to_string()
    } else {
        t
    }
}

fn cent(euro: f64) -> i64 {
    (euro * 100.0).round() as i64
}

/// Erfundener Kursverlauf: leichter Trend und eine Welle, ohne Zufall.
fn kurs(basis: f64, m: i32, trend: f64, welle: f64, phase: f64) -> f64 {
    let t = f64::from(m - ERSTER_MONAT);
    ((basis * (1.0 + trend * t / 15.0 + welle * (t * 0.9 + phase).sin())) * 100.0).round() / 100.0
}

struct Db<'a> {
    conn: &'a Connection,
}

impl Db<'_> {
    fn konto(&self, bank: &str, name: &str, reihenfolge: i64) -> rusqlite::Result<i64> {
        self.conn.execute(
            "INSERT INTO konto (profil_id, bank, name, reihenfolge) VALUES (1, ?1, ?2, ?3)",
            params![bank, name, reihenfolge],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    #[allow(clippy::too_many_arguments)]
    fn position(
        &self,
        konto: i64,
        typ: i64,
        name: &str,
        waehrung: &str,
        erfassung: &str,
        zins: Option<&str>,
        laufzeit: Option<(NaiveDate, NaiveDate)>,
        reihenfolge: i64,
    ) -> rusqlite::Result<i64> {
        self.conn.execute(
            "INSERT INTO position (konto_id, typ_id, name, waehrung, erfassung, zinssatz, beginn, faellig_am, reihenfolge)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                konto,
                typ,
                name,
                waehrung,
                erfassung,
                zins,
                laufzeit.map(|(b, _)| iso(b)),
                laufzeit.map(|(_, f)| iso(f)),
                reihenfolge
            ],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    fn feld(&self, position: i64, typ: i64, schluessel: &str, wert: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO feld_wert (position_id, feld_id, wert)
             SELECT ?1, id, ?4 FROM feld_definition WHERE typ_id = ?2 AND schluessel = ?3",
            params![position, typ, schluessel, wert],
        )?;
        Ok(())
    }

    fn stand_stueck(&self, position: i64, datum: NaiveDate, stueck: f64, kurs: f64, umrechnung: Option<&str>) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO wertstand (position_id, datum, stueckzahl, kurs, umrechnungskurs) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![position, iso(datum), dez(stueck, 3), dez(kurs, 2), umrechnung],
        )?;
        Ok(())
    }

    fn stand_betrag(&self, position: i64, datum: NaiveDate, betrag: i64) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO wertstand (position_id, datum, betrag) VALUES (?1, ?2, ?3)",
            params![position, iso(datum), betrag],
        )?;
        Ok(())
    }

    fn buchung(&self, position: i64, datum: NaiveDate, art: &str, stueck: Option<f64>, betrag: i64) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO buchung (position_id, datum, art, stueckzahl, betrag) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![position, iso(datum), art, stueck.map(|s| dez(s, 3)), betrag],
        )?;
        Ok(())
    }

    fn ertrag(&self, position: i64, datum: NaiveDate, art: &str, betrag: i64, steuer: i64) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO ertrag (position_id, datum, art, betrag, steuer) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![position, iso(datum), art, betrag, steuer],
        )?;
        Ok(())
    }
}

// Typen aus den Startvorschlägen (Migration 0002)
const ETF: i64 = 1;
const FONDS: i64 = 2;
const AKTIE: i64 = 3;
const APO: i64 = 4;
const FESTGELD: i64 = 5;
const TAGESGELD: i64 = 6;

/// Wertpapier im einfachen Weg: Kauf im ersten Monat, optional Nachkäufe (Monat, Stück) und
/// Sparplan (Euro je Monat); Kaufwert als Einzahlungen.
#[allow(clippy::too_many_arguments)]
fn wertpapier_einfach(
    d: &Db,
    stichtag: NaiveDate,
    pos: i64,
    start_stueck: f64,
    kurse: impl Fn(i32) -> f64,
    nachkaeufe: &[(i32, f64)],
    sparplan: f64,
    bis: i32,
    umrechnung: Option<&str>,
) -> rusqlite::Result<()> {
    let mut stueck = 0.0;
    // Gekauft wird auch in den Lückenmonaten (Sparplan läuft weiter); nur der Wertstand fehlt dort
    for m in (ERSTER_MONAT..=bis).filter(|m| *m <= 0) {
        let datum = monatsende(stichtag, m);
        let k = kurse(m);
        let faktor = umrechnung.map_or(1.0, |u| u.parse::<f64>().unwrap());
        let mut kauf = |s: f64| -> rusqlite::Result<()> {
            stueck += s;
            d.buchung(pos, datum, "einzahlung", None, cent(s * k * faktor))
        };
        if m == ERSTER_MONAT {
            kauf(start_stueck)?;
        } else if sparplan > 0.0 {
            kauf(((sparplan / k) * 1000.0).floor() / 1000.0)?;
        }
        for (_, s) in nachkaeufe.iter().filter(|(nm, _)| *nm == m) {
            kauf(*s)?;
        }
        if !LUECKE.contains(&m) {
            d.stand_stueck(pos, datum, stueck, k, umrechnung)?;
        }
    }
    Ok(())
}

pub fn befuellen(conn: &mut Connection, stichtag: NaiveDate) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    {
        let d = Db { conn: &tx };
        let depot_a = d.konto("Nordbank", "Depot A", 0)?;
        let depot_b = d.konto("Südbank", "Depot B", 1)?;
        let bank_c = d.konto("Bank C", "Fest- und Tagesgeld", 2)?;

        // --- Depot A
        let welt = d.position(depot_a, ETF, "Welt-Aktien ETF", "EUR", "einfach", None, None, 0)?;
        d.feld(welt, ETF, "ausschuettung", "thesaurierend")?;
        d.feld(welt, ETF, "ter", "0.2")?;
        wertpapier_einfach(&d, stichtag, welt, 120.0, |m| kurs(88.0, m, 0.14, 0.04, 0.0), &[(-10, 20.0)], 0.0, 0, None)?;

        let schwellen = d.position(depot_a, ETF, "Schwellenländer ETF", "EUR", "einfach", None, None, 1)?;
        d.feld(schwellen, ETF, "ausschuettung", "ausschüttend")?;
        d.feld(schwellen, ETF, "ter", "0.18")?;
        d.feld(schwellen, ETF, "sparplan_rate", "10000")?;
        d.feld(schwellen, ETF, "sparplan_rhythmus", "monatlich")?;
        wertpapier_einfach(&d, stichtag, schwellen, 60.0, |m| kurs(31.5, m, 0.05, 0.06, 1.3), &[], 100.0, 0, None)?;
        d.ertrag(schwellen, monatsende(stichtag, -4), "ausschuettung", 4210, 1110)?;

        // Beispiel AG im genauen Weg: zwei Käufe, ein Verkauf mit Gewinn
        let beispiel = d.position(depot_a, AKTIE, "Beispiel AG", "EUR", "genau", None, None, 2)?;
        d.feld(beispiel, AKTIE, "land", "Deutschland")?;
        d.feld(beispiel, AKTIE, "branche", "Industrie")?;
        let ak = |m: i32| kurs(80.0, m, 0.30, 0.05, 2.1);
        let buchungen = [(ERSTER_MONAT, "kauf", 50.0), (-9, "kauf", 30.0), (-3, "verkauf", 20.0)];
        let mut stueck = 0.0;
        for m in ERSTER_MONAT..=0 {
            let datum = monatsende(stichtag, m);
            for (_, art, s) in buchungen.iter().filter(|(bm, _, _)| *bm == m) {
                // Abrechnung: Kurs × Stück, beim Kauf plus, beim Verkauf minus 4,90 € Gebühr
                let betrag = if *art == "kauf" { s * ak(m) + 4.9 } else { s * ak(m) - 4.9 };
                d.buchung(beispiel, datum, art, Some(*s), cent(betrag))?;
                stueck += if *art == "kauf" { *s } else { -*s };
            }
            if !LUECKE.contains(&m) {
                d.stand_stueck(beispiel, datum, stueck, ak(m), None)?;
            }
        }
        d.ertrag(beispiel, monatsende(stichtag, -7), "dividende", 13500, 3561)?;

        // --- Depot B
        let misch = d.position(depot_b, FONDS, "Mischfonds Ausgewogen", "EUR", "einfach", None, None, 0)?;
        d.feld(misch, FONDS, "ausschuettung", "ausschüttend")?;
        d.feld(misch, FONDS, "ter", "1.35")?;
        wertpapier_einfach(&d, stichtag, misch, 400.0, |m| kurs(52.0, m, 0.04, 0.02, 0.4), &[], 0.0, 0, None)?;
        d.ertrag(misch, monatsende(stichtag, -2), "ausschuettung", 38000, 10023)?;

        // APO: zuletzt vor drei Monaten gepflegt
        let apo = d.position(depot_b, APO, "APO Vermögensfonds", "EUR", "einfach", None, None, 1)?;
        wertpapier_einfach(&d, stichtag, apo, 150.0, |m| kurs(118.0, m, 0.06, 0.015, 0.9), &[], 0.0, -3, None)?;

        // Aktie in US-Dollar (Kurs in USD, Umrechnungskurs je Stand gleich, damit es übersichtlich bleibt)
        let usd = d.position(depot_b, AKTIE, "Muster Energy Inc.", "USD", "einfach", None, None, 2)?;
        d.feld(usd, AKTIE, "land", "USA")?;
        d.feld(usd, AKTIE, "branche", "Energie")?;
        wertpapier_einfach(&d, stichtag, usd, 40.0, |m| kurs(64.0, m, -0.08, 0.07, 0.2), &[], 0.0, 0, Some("0.92"))?;

        // --- Bank C: zusammen mehr als 100.000 €
        // Festgeld über zwei Jahre, läuft noch etwa vier Monate
        let fg_beginn = stichtag - Months::new(20);
        let fg_lang = d.position(bank_c, FESTGELD, "Festgeld 2 Jahre", "EUR", "einfach", Some("3.2"), Some((fg_beginn, fg_beginn + Months::new(24))), 0)?;
        d.feld(fg_lang, FESTGELD, "zinsauszahlung", "am Ende")?;
        d.feld(fg_lang, FESTGELD, "verlaengerung", "0")?;
        // Wie in der App: ein Wertstand beim Anlegen; laufendes Festgeld überspringt der Werte-Assistent
        d.buchung(fg_lang, fg_beginn, "einzahlung", None, 6_000_000)?;
        d.stand_betrag(fg_lang, fg_beginn, 6_000_000)?;

        // Festgeld über ein Jahr, in 20 Tagen fällig
        let fg_faellig = stichtag + chrono::Days::new(20);
        let fg_kurz_beginn = fg_faellig - Months::new(12);
        let fg_kurz = d.position(bank_c, FESTGELD, "Festgeld 1 Jahr", "EUR", "einfach", Some("3"), Some((fg_kurz_beginn, fg_faellig)), 1)?;
        d.feld(fg_kurz, FESTGELD, "zinsauszahlung", "am Ende")?;
        d.feld(fg_kurz, FESTGELD, "verlaengerung", "1")?;
        d.buchung(fg_kurz, fg_kurz_beginn, "einzahlung", None, 3_000_000)?;
        d.stand_betrag(fg_kurz, fg_kurz_beginn, 3_000_000)?;

        // Tagesgeld: Zinsen jeden Monat gutgeschrieben, eine Einzahlung zwischendurch
        let tg = d.position(bank_c, TAGESGELD, "Tagesgeld", "EUR", "einfach", Some("2.5"), None, 2)?;
        d.feld(tg, TAGESGELD, "zinsgarantie_bis", &iso(stichtag + Months::new(3)))?;
        let mut betrag = 2_000_000_f64;
        for m in ERSTER_MONAT..=0 {
            let datum = monatsende(stichtag, m);
            if m == ERSTER_MONAT {
                d.buchung(tg, datum, "einzahlung", None, 2_000_000)?;
            } else {
                betrag *= 1.0 + 0.025 / 12.0;
            }
            if m == -8 {
                betrag += 500_000.0;
                d.buchung(tg, datum, "einzahlung", None, 500_000)?;
            }
            if !LUECKE.contains(&m) {
                d.stand_betrag(tg, datum, betrag.round() as i64)?;
            }
        }

        // Wie eine benutzte Datenbank: zuletzt Ende des Vormonats aktualisiert, Wiederherstellungscode
        // bestätigt (sonst stünde der gelbe Hinweis auf jeder Seite)
        for (schluessel, wert) in [("letzte_aktualisierung", monatsende(stichtag, 0)), ("wiederherstellungscode_bestaetigt", stichtag)] {
            tx.execute(
                "INSERT INTO einstellung (schluessel, wert) VALUES (?1, ?2)
                 ON CONFLICT(schluessel) DO UPDATE SET wert = excluded.wert",
                params![schluessel, iso(wert)],
            )?;
        }
    }
    tx.commit()
}

/// Legt die Beispiel-Datenbank in `ordner` an. `einrichten` erzeugt Schlüssel und Schlüsseldatei
/// (in Tests mit schnellen Argon2-Werten). Gibt den Wiederherstellungscode zurück.
pub fn erzeugen(
    ordner: &Path,
    stichtag: NaiveDate,
    einrichten: impl Fn(&str) -> Result<crypto::Einrichtung, crypto::KryptoFehler>,
) -> Result<String, String> {
    if ordner.exists() {
        let leer = std::fs::read_dir(ordner).map_err(|e| e.to_string())?.next().is_none();
        if !leer {
            if !ordner.join(MARKE).exists() {
                return Err(format!(
                    "{} ist nicht leer und enthält keine Beispiel-Datenbank ({MARKE} fehlt). Echte Daten werden nie überschrieben.",
                    ordner.display()
                ));
            }
            std::fs::remove_dir_all(ordner).map_err(|e| e.to_string())?;
        }
    }
    std::fs::create_dir_all(ordner).map_err(|e| e.to_string())?;
    std::fs::write(
        ordner.join(MARKE),
        format!("Beispiel-Datenbank mit erfundenen Werten (KAN-31), Stichtag {}.\nPasswort: {PASSWORT}\n", iso(stichtag)),
    )
    .map_err(|e| e.to_string())?;

    let e = einrichten(PASSWORT).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(&e.datei).map_err(|e| e.to_string())?;
    std::fs::write(ordner.join(db::SCHLUESSEL_DATEI), json).map_err(|e| e.to_string())?;
    let mut conn = db::anlegen(&ordner.join(db::DB_DATEI), &e.db_key).map_err(|e| e.to_string())?;
    db::migrieren(&mut conn).map_err(|e| e.to_string())?;
    befuellen(&mut conn, stichtag).map_err(|e| e.to_string())?;
    Ok(e.wiederherstellungscode)
}

#[allow(dead_code)]
fn main() {
    let abbrechen = |text: &str| -> ! {
        eprintln!("Fehler: {text}");
        eprintln!("Aufruf: cargo run --example beispiel -- [ORDNER] [--stichtag JJJJ-MM-TT]");
        std::process::exit(2);
    };
    let heute = chrono::Local::now().date_naive();
    let mut args = std::env::args().skip(1);
    let mut ordner: Option<String> = None;
    let mut stichtag = heute;
    while let Some(a) = args.next() {
        if a == "--stichtag" {
            let t = args.next().unwrap_or_else(|| abbrechen("--stichtag braucht ein Datum"));
            stichtag = NaiveDate::parse_from_str(&t, "%Y-%m-%d").unwrap_or_else(|_| abbrechen("Datum bitte als JJJJ-MM-TT"));
        } else if a.starts_with('-') {
            abbrechen(&format!("unbekannte Angabe {a}"));
        } else if ordner.replace(a).is_some() {
            abbrechen("bitte nur einen Ordner angeben");
        }
    }
    // Die App lehnt Buchungen in der Zukunft ab
    if stichtag > heute {
        abbrechen("der Stichtag darf nicht in der Zukunft liegen");
    }
    // Standard: neben dem Projekt, egal von wo aus gestartet
    let ordner = ordner
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("beispiel-daten"));
    match erzeugen(&ordner, stichtag, crypto::einrichten) {
        Ok(code) => {
            let voll = std::path::absolute(&ordner).unwrap_or(ordner);
            println!("Beispiel-Datenbank angelegt in {}", voll.display());
            println!("Stichtag:                {}", iso(stichtag));
            println!("Passwort:                {PASSWORT}");
            println!("Wiederherstellungscode:  {code}");
            println!();
            println!("Starten (PowerShell):    $env:VERMOEGENSBLICK_DATEN = \"{}\"; npm run tauri dev", voll.display());
        }
        Err(e) => {
            eprintln!("Fehler: {e}");
            std::process::exit(1);
        }
    }
}

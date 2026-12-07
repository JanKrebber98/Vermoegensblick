//! Spike: prüft, dass die eingebaute SQLCipher-Verschlüsselung funktioniert.
use rusqlite::Connection;

fn open_with_key(path: &std::path::Path, key: &str) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "key", key)?;
    // Erst ein Lesezugriff zeigt, ob der Schlüssel stimmt.
    conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0))?;
    Ok(conn)
}

#[test]
fn verschluesselte_datenbank_roundtrip() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.db");

    {
        let conn = open_with_key(&path, "richtiges-passwort").unwrap();
        let version: String = conn
            .query_row("PRAGMA cipher_version", [], |r| r.get(0))
            .expect("SQLCipher ist nicht aktiv");
        assert!(!version.is_empty());
        conn.execute_batch(
            "CREATE TABLE t (name TEXT); INSERT INTO t VALUES ('MSCI World');",
        )
        .unwrap();
    }

    // Klartext darf nicht in der Datei stehen.
    let bytes = std::fs::read(&path).unwrap();
    assert!(!bytes.windows(10).any(|w| w == b"MSCI World"));
    assert!(!bytes.starts_with(b"SQLite format 3"));

    // Richtiger Schlüssel: Daten lesbar.
    let conn = open_with_key(&path, "richtiges-passwort").unwrap();
    let name: String = conn.query_row("SELECT name FROM t", [], |r| r.get(0)).unwrap();
    assert_eq!(name, "MSCI World");
    drop(conn);

    // Falscher Schlüssel: Öffnen scheitert.
    assert!(open_with_key(&path, "falsches-passwort").is_err());

    // Sicherung per VACUUM INTO bleibt verschlüsselt und ist mit demselben Schlüssel lesbar.
    let backup = dir.path().join("sicherung.db");
    let conn = open_with_key(&path, "richtiges-passwort").unwrap();
    conn.execute("VACUUM INTO ?1", [backup.to_str().unwrap()]).unwrap();
    drop(conn);
    let bytes = std::fs::read(&backup).unwrap();
    assert!(!bytes.starts_with(b"SQLite format 3"));
    let conn = open_with_key(&backup, "richtiges-passwort").unwrap();
    let name: String = conn.query_row("SELECT name FROM t", [], |r| r.get(0)).unwrap();
    assert_eq!(name, "MSCI World");
}

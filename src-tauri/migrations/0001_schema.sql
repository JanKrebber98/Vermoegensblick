-- Schema Version 1: alle Tabellen aus dem Plan.
-- Beträge in ganzen Cent (INTEGER), Stückzahl und Kurs als Dezimaltext (TEXT),
-- Datumswerte als ISO-Text (YYYY-MM-DD).

CREATE TABLE profil (
    id          INTEGER PRIMARY KEY,
    name        TEXT    NOT NULL,
    reihenfolge INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE konto (
    id            INTEGER PRIMARY KEY,
    profil_id     INTEGER NOT NULL REFERENCES profil(id),
    bank          TEXT    NOT NULL,
    name          TEXT    NOT NULL,
    reihenfolge   INTEGER NOT NULL DEFAULT 0,
    notiz         TEXT,
    im_papierkorb INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE topf (
    id               INTEGER PRIMARY KEY,
    name             TEXT    NOT NULL,
    ziel_prozent     TEXT    NOT NULL DEFAULT '0',
    toleranz_prozent TEXT    NOT NULL DEFAULT '3',
    reihenfolge      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE klasse (
    id          INTEGER PRIMARY KEY,
    name        TEXT    NOT NULL,
    farbe       TEXT    NOT NULL DEFAULT '#4c6ef5',
    reihenfolge INTEGER NOT NULL DEFAULT 0,
    topf_id     INTEGER REFERENCES topf(id),
    zaehlt_als  TEXT    NOT NULL DEFAULT 'vermoegen'
                CHECK (zaehlt_als IN ('vermoegen', 'schuld')),
    im_papierkorb INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE typ (
    id            INTEGER PRIMARY KEY,
    klasse_id     INTEGER NOT NULL REFERENCES klasse(id),
    name          TEXT    NOT NULL,
    eingabeart    TEXT    NOT NULL
                  CHECK (eingabeart IN ('stueck_kurs', 'nennwert_kurs_prozent',
                                        'betrag_zins_laufzeit', 'betrag_zins', 'nur_betrag')),
    vorlage       TEXT,
    reihenfolge   INTEGER NOT NULL DEFAULT 0,
    im_papierkorb INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE feld_definition (
    id                INTEGER PRIMARY KEY,
    typ_id            INTEGER NOT NULL REFERENCES typ(id),
    schluessel        TEXT,             -- fester Schlüssel für Auswertungen, z. B. 'ter'
    name              TEXT    NOT NULL,
    feldart           TEXT    NOT NULL
                      CHECK (feldart IN ('text', 'zahl', 'betrag', 'prozent',
                                         'datum', 'auswahl', 'ja_nein')),
    auswahlwerte      TEXT,             -- JSON-Liste bei feldart = 'auswahl'
    in_tabelle_zeigen INTEGER NOT NULL DEFAULT 0,
    reihenfolge       INTEGER NOT NULL DEFAULT 0,
    im_papierkorb     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE position (
    id            INTEGER PRIMARY KEY,
    konto_id      INTEGER NOT NULL REFERENCES konto(id),
    typ_id        INTEGER NOT NULL REFERENCES typ(id),
    name          TEXT    NOT NULL,
    isin          TEXT,
    waehrung      TEXT    NOT NULL DEFAULT 'EUR',
    erfassung     TEXT    NOT NULL DEFAULT 'einfach'
                  CHECK (erfassung IN ('einfach', 'genau')),
    zinssatz      TEXT,                 -- Prozent als Dezimaltext
    beginn        TEXT,
    faellig_am    TEXT,
    notiz         TEXT,
    reihenfolge   INTEGER NOT NULL DEFAULT 0,
    im_papierkorb INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE feld_wert (
    position_id INTEGER NOT NULL REFERENCES position(id),
    feld_id     INTEGER NOT NULL REFERENCES feld_definition(id),
    wert        TEXT,
    PRIMARY KEY (position_id, feld_id)
);

CREATE TABLE wertstand (
    id              INTEGER PRIMARY KEY,
    position_id     INTEGER NOT NULL REFERENCES position(id),
    datum           TEXT    NOT NULL,
    stueckzahl      TEXT,               -- bei Stück × Kurs / Nennwert
    kurs            TEXT,               -- je Stück bzw. in % bei Anleihen
    betrag          INTEGER,            -- Cent, bei Betrags-Arten
    umrechnungskurs TEXT                -- 1 Einheit Fremdwährung in EUR
);
CREATE INDEX wertstand_position_datum ON wertstand(position_id, datum);

CREATE TABLE buchung (
    id          INTEGER PRIMARY KEY,
    position_id INTEGER NOT NULL REFERENCES position(id),
    datum       TEXT    NOT NULL,
    art         TEXT    NOT NULL
                CHECK (art IN ('kauf', 'verkauf', 'einzahlung', 'auszahlung')),
    stueckzahl  TEXT,
    betrag      INTEGER NOT NULL        -- Cent, immer positiv
);
CREATE INDEX buchung_position_datum ON buchung(position_id, datum);

CREATE TABLE ertrag (
    id          INTEGER PRIMARY KEY,
    position_id INTEGER NOT NULL REFERENCES position(id),
    datum       TEXT    NOT NULL,
    art         TEXT    NOT NULL
                CHECK (art IN ('dividende', 'zinsen', 'miete', 'ausschuettung', 'sonstiges')),
    betrag      INTEGER NOT NULL,       -- Cent, brutto
    steuer      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ertrag_position_datum ON ertrag(position_id, datum);

CREATE TABLE freistellung (
    id        INTEGER PRIMARY KEY,
    profil_id INTEGER NOT NULL REFERENCES profil(id),
    bank      TEXT    NOT NULL,
    jahr      INTEGER NOT NULL,
    betrag    INTEGER NOT NULL          -- Cent
);

CREATE TABLE csv_zuordnung (
    id                INTEGER PRIMARY KEY,
    bank              TEXT NOT NULL UNIQUE,
    spaltenzuordnung  TEXT NOT NULL     -- JSON
);

CREATE TABLE einstellung (
    schluessel TEXT PRIMARY KEY,
    wert       TEXT
);

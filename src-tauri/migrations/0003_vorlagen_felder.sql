-- Felder der mitgelieferten Vorlagen (KAN-43) für alle Typen, die schon auf eine Vorlage verweisen
-- (die Startvorschläge aus 0002). Gleiche Daten wie src/lib/vorlagen.ts (geprüft in vorlagen.test.ts).
-- Ein Feld wird nur angelegt, wenn der Typ noch keins mit diesem Schlüssel hat.

INSERT INTO feld_definition (typ_id, schluessel, name, feldart, auswahlwerte, in_tabelle_zeigen, reihenfolge)
    SELECT t.id, 'ausschuettung', 'Ausschüttung', 'auswahl', '["ausschüttend", "thesaurierend"]', 1, 0 FROM typ t
     WHERE t.vorlage = 'etf_fonds'
       AND NOT EXISTS (SELECT 1 FROM feld_definition f WHERE f.typ_id = t.id AND f.schluessel = 'ausschuettung');
INSERT INTO feld_definition (typ_id, schluessel, name, feldart, auswahlwerte, in_tabelle_zeigen, reihenfolge)
    SELECT t.id, 'ter', 'TER (laufende Kosten)', 'prozent', NULL, 1, 1 FROM typ t
     WHERE t.vorlage = 'etf_fonds'
       AND NOT EXISTS (SELECT 1 FROM feld_definition f WHERE f.typ_id = t.id AND f.schluessel = 'ter');
INSERT INTO feld_definition (typ_id, schluessel, name, feldart, auswahlwerte, in_tabelle_zeigen, reihenfolge)
    SELECT t.id, 'sparplan_rate', 'Sparplanrate', 'betrag', NULL, 0, 2 FROM typ t
     WHERE t.vorlage = 'etf_fonds'
       AND NOT EXISTS (SELECT 1 FROM feld_definition f WHERE f.typ_id = t.id AND f.schluessel = 'sparplan_rate');
INSERT INTO feld_definition (typ_id, schluessel, name, feldart, auswahlwerte, in_tabelle_zeigen, reihenfolge)
    SELECT t.id, 'sparplan_rhythmus', 'Sparplan-Rhythmus', 'auswahl', '["monatlich", "alle 2 Monate", "vierteljährlich", "halbjährlich", "jährlich"]', 0, 3 FROM typ t
     WHERE t.vorlage = 'etf_fonds'
       AND NOT EXISTS (SELECT 1 FROM feld_definition f WHERE f.typ_id = t.id AND f.schluessel = 'sparplan_rhythmus');

INSERT INTO feld_definition (typ_id, schluessel, name, feldart, auswahlwerte, in_tabelle_zeigen, reihenfolge)
    SELECT t.id, 'land', 'Land', 'text', NULL, 1, 0 FROM typ t
     WHERE t.vorlage = 'aktie'
       AND NOT EXISTS (SELECT 1 FROM feld_definition f WHERE f.typ_id = t.id AND f.schluessel = 'land');
INSERT INTO feld_definition (typ_id, schluessel, name, feldart, auswahlwerte, in_tabelle_zeigen, reihenfolge)
    SELECT t.id, 'branche', 'Branche', 'text', NULL, 1, 1 FROM typ t
     WHERE t.vorlage = 'aktie'
       AND NOT EXISTS (SELECT 1 FROM feld_definition f WHERE f.typ_id = t.id AND f.schluessel = 'branche');

INSERT INTO feld_definition (typ_id, schluessel, name, feldart, auswahlwerte, in_tabelle_zeigen, reihenfolge)
    SELECT t.id, 'zinsauszahlung', 'Zinsauszahlung', 'auswahl', '["jährlich", "am Ende"]', 0, 0 FROM typ t
     WHERE t.vorlage = 'festgeld'
       AND NOT EXISTS (SELECT 1 FROM feld_definition f WHERE f.typ_id = t.id AND f.schluessel = 'zinsauszahlung');
INSERT INTO feld_definition (typ_id, schluessel, name, feldart, auswahlwerte, in_tabelle_zeigen, reihenfolge)
    SELECT t.id, 'verlaengerung', 'Verlängert sich automatisch', 'ja_nein', NULL, 0, 1 FROM typ t
     WHERE t.vorlage = 'festgeld'
       AND NOT EXISTS (SELECT 1 FROM feld_definition f WHERE f.typ_id = t.id AND f.schluessel = 'verlaengerung');

INSERT INTO feld_definition (typ_id, schluessel, name, feldart, auswahlwerte, in_tabelle_zeigen, reihenfolge)
    SELECT t.id, 'zinsgarantie_bis', 'Zinsgarantie bis', 'datum', NULL, 1, 0 FROM typ t
     WHERE t.vorlage = 'tagesgeld'
       AND NOT EXISTS (SELECT 1 FROM feld_definition f WHERE f.typ_id = t.id AND f.schluessel = 'zinsgarantie_bis');

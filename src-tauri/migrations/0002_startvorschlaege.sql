-- Startvorschläge beim ersten Öffnen. Alles lässt sich umbenennen, ergänzen oder entfernen.

INSERT INTO profil (id, name, reihenfolge) VALUES (1, 'Ich', 0);

INSERT INTO topf (id, name, ziel_prozent, toleranz_prozent, reihenfolge) VALUES
    (1, 'Wertpapiere',         '60', '3', 0),
    (2, 'Fest- und Tagesgeld', '40', '3', 1);

INSERT INTO klasse (id, name, farbe, reihenfolge, topf_id) VALUES
    (1, 'Wertpapiere', '#4c6ef5', 0, 1),
    (2, 'Festgeld',    '#12b886', 1, 2),
    (3, 'Tagesgeld',   '#fab005', 2, 2);

INSERT INTO typ (id, klasse_id, name, eingabeart, vorlage, reihenfolge) VALUES
    (1, 1, 'ETF',       'stueck_kurs',          'etf_fonds',   0),
    (2, 1, 'Fonds',     'stueck_kurs',          'etf_fonds',   1),
    (3, 1, 'Aktie',     'stueck_kurs',          'aktie',       2),
    (4, 1, 'APO',       'stueck_kurs',          NULL,          3),
    (5, 2, 'Festgeld',  'betrag_zins_laufzeit', 'festgeld',    0),
    (6, 3, 'Tagesgeld', 'betrag_zins',          'tagesgeld',   0);

INSERT INTO einstellung (schluessel, wert) VALUES
    ('sparerpauschbetrag_cent', '100000'),
    ('schriftgroesse_px', '18'),
    ('auswertung_zeitraum', 'jahr');

-- Buchungen in den Papierkorb (KAN-30): Löschen verschiebt nur, von dort lässt sich alles zurückholen.
-- Wer Buchungen liest, filtert im_papierkorb = 0; Stückzahl und Einstand zählen nur diese.
ALTER TABLE buchung ADD COLUMN im_papierkorb INTEGER NOT NULL DEFAULT 0;

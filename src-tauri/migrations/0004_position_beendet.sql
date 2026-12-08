-- Beendete Anlagen (KAN-46, Entscheidung Jan 08.12.2026): z. B. ein ausgezahltes Festgeld.
-- Datum des Endes als ISO-Text, sonst NULL. Die Anlage bleibt mit ihrem Verlauf erhalten; der
-- Werte-Assistent überspringt sie; die Ansichten (Phase 3) sollen sie ausblenden.
ALTER TABLE position ADD COLUMN beendet_am TEXT;

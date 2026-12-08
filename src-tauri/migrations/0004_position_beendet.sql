-- Beendete Anlagen (KAN-46, Entscheidung Jan 08.12.2026): z. B. ein ausgezahltes Festgeld.
-- Datum des Endes als ISO-Text, sonst NULL. Die Anlage bleibt mit ihrem Verlauf erhalten; der
-- Werte-Assistent überspringt sie, die Ansichten blenden sie aus.
ALTER TABLE position ADD COLUMN beendet_am TEXT;

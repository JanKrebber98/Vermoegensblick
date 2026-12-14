// Fachwörter mit einer Erklärung in einem Satz (KAN-52). Angezeigt über <Erklaerung wort="…" />.
// Du-Form, ohne neue Fachbegriffe in der Erklärung.
export const FACHWOERTER = {
  einstand: "Einstand ist das, was du insgesamt für deine Anteile bezahlt hast, nach Verkäufen anteilig gesenkt.",
  gewinn: "Gewinn oder Verlust ist der heutige Wert minus dem, was du dafür bezahlt hast.",
  kaufkurs: "Der Kaufkurs ist der Preis, den du im Durchschnitt pro Anteil bezahlt hast: Einstand geteilt durch Stückzahl.",
  veraenderung:
    "Die Veränderung zeigt, um wie viel der Wert seit dem gewählten Zeitpunkt gestiegen oder gefallen ist; Käufe und Verkäufe sind dabei herausgerechnet.",
  anteil: "Der Anteil sagt, wie viel Prozent deines Vermögens auf diese Anlage oder Gruppe entfällt.",
  realisiert:
    "Realisierter Gewinn ist das, was du beim Verkauf mehr bekommen hast, als die verkauften Anteile gekostet haben; ist er negativ, war es ein Verlust.",
  rendite: "Die Rendite sagt in Prozent, wie viel deine Anlage gebracht hat, gemessen an dem, was du dafür bezahlt hast.",
  gesamtrendite:
    "Die Gesamtrendite zählt alles zusammen: Wertänderung, Gewinne aus Verkäufen und erhaltene Zinsen oder Dividenden, geteilt durch deinen Einstand.",
  nettovermoegen: "Das Nettovermögen ist alles, was du besitzt, minus deiner Schulden.",
  einlagensicherung:
    "Die Einlagensicherung schützt dein Guthaben bei einer Bank bis 100.000 € pro Person und Bank, falls die Bank pleitegeht.",
  rebalancing:
    "Rebalancing heißt: Wenn ein Topf zu groß oder zu klein geworden ist, zeigt das Programm, wie viel du umschichten könntest, damit die Aufteilung wieder stimmt.",
  zielquote: "Die Zielquote ist der Anteil, den ein Topf an deinem Vermögen haben soll, z. B. 60 %.",
  toleranz: "Die Toleranz ist der Spielraum: Erst wenn ein Topf mehr als so viele Prozentpunkte vom Ziel abweicht, gibt es einen Hinweis.",
  umschichten:
    "Umschichten heißt: Geld aus einem Topf herausnehmen und in einen anderen legen. Der Betrag zeigt, wie viel dazu (+) oder heraus (−) müsste, damit der Topf genau sein Ziel erreicht.",
  topf: "Ein Topf fasst mehrere Klassen zusammen, z. B. alle Wertpapiere, damit du die grobe Aufteilung siehst.",
  klasse: "Eine Klasse ist eine Gruppe von Anlagen, z. B. Wertpapiere oder Festgeld; jede hat ihre eigene Farbe.",
  typ: "Ein Typ ist die genauere Art einer Anlage innerhalb einer Klasse, z. B. ETF oder Aktie bei den Wertpapieren.",
  eingabeart: "Die Eingabeart legt fest, welche Werte du beim Aktualisieren eingibst, z. B. Stückzahl und Kurs oder nur einen Betrag.",
  kurs: "Der Kurs ist der Preis für einen Anteil, so wie er auf deinem Depotauszug steht.",
  stueckzahl: "Die Stückzahl ist die Anzahl deiner Anteile, sie kann auch Nachkommastellen haben.",
  nennwert: "Der Nennwert ist der Betrag, auf den eine Anleihe lautet; der Kurs steht dann in Prozent davon.",
  isin: "Die ISIN ist die zwölfstellige Kennung eines Wertpapiers, sie steht auf jedem Depotauszug.",
  ter: "Die TER sind die laufenden Kosten eines Fonds pro Jahr in Prozent; sie werden direkt im Fonds abgezogen.",
  thesaurierend: "Thesaurierend heißt: Der Fonds zahlt Erträge nicht aus, sondern legt sie gleich wieder an.",
  ausschuettend: "Ausschüttend heißt: Der Fonds zahlt Erträge regelmäßig auf dein Konto aus.",
  faelligkeit: "Am Fälligkeitstag endet ein Festgeld, und du bekommst Betrag und Zinsen zurück.",
  aufgelaufeneZinsen:
    "So viel Zinsen hat dein Festgeld seit Beginn schon verdient. Ausgezahlt werden sie erst am Fälligkeitstag. Gerechnet: Betrag × Zinssatz × Tage ÷ 365.",
  endbetrag: "Der Endbetrag ist das, was du am Fälligkeitstag zurückbekommst: der angelegte Betrag plus alle Zinsen bis dahin (vor Steuern).",
  umrechnungskurs: "Der Umrechnungskurs sagt, wie viel Euro eine Einheit der fremden Währung wert ist, z. B. 1 US-Dollar = 0,92 €.",
  freistellungsauftrag:
    "Mit einem Freistellungsauftrag sagst du der Bank, bis zu welchem Betrag sie keine Steuer auf deine Erträge abziehen soll.",
  sparerpauschbetrag: "Der Sparerpauschbetrag ist der Betrag an Erträgen im Jahr, auf den du keine Steuer zahlst.",
  papierkorb: "Im Papierkorb liegt alles, was du entfernt hast; von dort kannst du es jederzeit zurückholen.",
} as const;

export type Fachwort = keyof typeof FACHWOERTER;

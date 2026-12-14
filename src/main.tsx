import React from "react";
import ReactDOM from "react-dom/client";
import { type CSSVariablesResolver, MantineProvider, createTheme } from "@mantine/core";
import "@mantine/core/styles.css";
// Diagramme: Mantine Charts auf Recharts (KAN-53), offline gebündelt
import "@mantine/charts/styles.css";
import "./app.css";
import App from "./App";
import { Fehlergrenze } from "./komponenten/Fehlergrenze";
import { protokollStarten } from "./lib/protokoll";

// Unerwartete Fehler ins Fehlerprotokoll (KAN-276)
protokollStarten();

const theme = createTheme({
  primaryColor: "indigo",
  // Stufe 8 statt 6: weiße Schrift auf Knöpfen mit 5,7:1 statt 4,3:1 (KAN-51)
  primaryShade: 8,
  defaultRadius: "md",
  fontFamily: "'Segoe UI', system-ui, sans-serif",
  headings: { fontFamily: "'Segoe UI', system-ui, sans-serif" },
});

// Hoher Kontrast (KAN-51, WCAG AA ≥ 4,5:1 auf Weiß): Mantines Grau für Nebentexte (gray 6) hat nur
// 3,3:1, gray 7 hat 8,2:1. Über den Resolver, weil Mantine die Variable zur Laufzeit selbst setzt
// und ein Eintrag in app.css dagegen nicht ankommt (KAN-293).
// Gelbe und orange Hinweise: keine Gelb- oder Orangestufe erreicht 4,5:1 auf ihrem hellen
// Hintergrund (yellow 9 nur 2,7:1), deshalb dunkle Schrift; die Farbe zeigt der Hintergrund (KAN-311).
const kontrast: CSSVariablesResolver = (t) => ({
  variables: {},
  light: {
    "--mantine-color-dimmed": t.colors.gray[7],
    "--mantine-color-yellow-light-color": t.colors.gray[9],
    "--mantine-color-orange-light-color": t.colors.gray[9],
    // Grüne Hinweise („Deine Aufteilung passt“): teal 9 hat auf teal-hell nur 4,3:1 (KAN-66)
    "--mantine-color-teal-light-color": t.colors.gray[9],
  },
  dark: {},
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={kontrast} defaultColorScheme="light">
      <Fehlergrenze>
        <App />
      </Fehlergrenze>
    </MantineProvider>
  </React.StrictMode>,
);

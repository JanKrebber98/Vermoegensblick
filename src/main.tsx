import React from "react";
import ReactDOM from "react-dom/client";
import { MantineProvider, createTheme } from "@mantine/core";
import "@mantine/core/styles.css";
import "./app.css";
import App from "./App";

const theme = createTheme({
  primaryColor: "indigo",
  // Stufe 8 statt 6: weiße Schrift auf Knöpfen mit 5,7:1 statt 4,3:1 (KAN-51)
  primaryShade: 8,
  defaultRadius: "md",
  fontFamily: "'Segoe UI', system-ui, sans-serif",
  headings: { fontFamily: "'Segoe UI', system-ui, sans-serif" },
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="light">
      <App />
    </MantineProvider>
  </React.StrictMode>,
);

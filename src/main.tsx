import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ToastProvider } from "./components/ui";
import { api, applyAppearance, loadAppInfo } from "./lib/api";
import "./styles.css";

// The browser fetches a font only once some text asks for it, and sets that text in a
// stand-in meanwhile, so the handwriting would arrive after the cards and reflow them all.
// They're on disk, so having them in hand first costs next to nothing.
const fonts = ['1em "Figtree Variable"', '1em "Fraunces Variable"', 'italic 1em "Fraunces Variable"', '1em "Nothing You Could Do"'];

// Image paths depend on the app's data folder, and the theme on saved settings,
// so load both before the first render to avoid a flash of the wrong theme.
Promise.all([
  loadAppInfo(),
  api.getSettings().then((s) => applyAppearance(s.appearance)),
  ...fonts.map((f) => document.fonts.load(f).catch(() => [])),
]).then(() => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ToastProvider>
        <App />
      </ToastProvider>
    </React.StrictMode>,
  );
});


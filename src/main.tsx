import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ToastProvider } from "./components/ui";
import { api, applyAppearance, loadAppInfo } from "./lib/api";
import { watchKeyboardFocus } from "./lib/keyboardFocus";
import "./styles.css";

watchKeyboardFocus();

// The browser fetches a font only once some text asks for it, and sets that text in a
// stand-in meanwhile, so the handwriting would arrive after the cards and reflow them all.
// They're on disk, so having them in hand first costs next to nothing.
const fonts = ['1em "Figtree Variable"', '1em "Fraunces Variable"', 'italic 1em "Fraunces Variable"', '1em "Nothing You Could Do"'];

// Image paths depend on the app's data folder, and the theme on saved settings. Load the
// library and tags in the same parallel batch so App renders immediately on mount without
// a second startup waterfall or a duplicate getSettings() round-trip.
Promise.all([
  loadAppInfo(),
  api.getSettings().then((s) => {
    applyAppearance(s.appearance);
    return s;
  }),
  // Failing here, the app reads them again once it's up.
  api.listRecipes().catch(() => undefined),
  api.allTags().catch(() => undefined),
  ...fonts.map((f) => document.fonts.load(f).catch(() => [])),
]).then(([, initialSettings, initialRecipes, initialTags]) => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ToastProvider>
        <App initialSettings={initialSettings} initialRecipes={initialRecipes} initialTags={initialTags} />
      </ToastProvider>
    </React.StrictMode>,
  );
});

import { openUrl } from "@tauri-apps/plugin-opener";
import type { ReactNode } from "react";
import type { AppInfo } from "../lib/api";
import type { Updates } from "../lib/updates";
import { Button, Spinner } from "./ui";

/** Where to get the new version by hand, when the app can't put it in place itself. */
const DOWNLOAD_PAGE = "https://github.com/KarlJussila/RecipeBox/releases/latest";

const progress = (percent: number) => (percent < 100 ? `Downloading… ${percent}%` : "Installing…");

/** Above Settings in the sidebar, and only when there's an update to tell her about. */
export function UpdateNotice({ updates: { state, install } }: { updates: Updates }) {
  const button = (label: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      className="h-8 shrink-0 rounded-[3px] bg-label px-3 text-sm font-semibold text-label-ink shadow-[0_1px_2px_rgb(0_0_0/0.18)] transition-[filter] duration-150 hover:brightness-105"
    >
      {label}
    </button>
  );
  const row = (children: ReactNode) => (
    <div role="status" className="mb-2 flex min-h-10 animate-fade-in items-center gap-3 px-3 text-[15px] text-cream">
      {children}
    </div>
  );
  switch (state.name) {
    case "ready":
      return row(
        <>
          <span className="flex-1">An update is ready</span>
          {button("Update", install)}
        </>,
      );
    case "installing":
    case "installed":
      return row(
        <>
          <Spinner onTin />
          <span className="tabular-nums">{state.name === "installing" ? progress(state.percent) : "Reopening…"}</span>
        </>,
      );
    case "failed":
      return row(
        <div className="flex-1 space-y-2.5 pt-1 pb-2">
          <p>The update didn’t install.</p>
          <div className="flex gap-2">
            {button("Try again", install)}
            <button
              type="button"
              onClick={() => void openUrl(DOWNLOAD_PAGE)}
              className="h-8 rounded-[3px] px-2.5 text-sm font-semibold text-cream-soft hover:bg-white/8 hover:text-cream"
            >
              Download it
            </button>
          </div>
        </div>,
      );
    default:
      return null;
  }
}

/** The version, along the bottom of Settings, with a button to look for a newer one. */
export function VersionFooter({ info, updates: { state, check, install } }: { info: AppInfo; updates: Updates }) {
  let message = "";
  let buttons: ReactNode = null;
  switch (state.name) {
    case "ready":
      message = `Version ${state.version} is ready.`;
      buttons = (
        <Button size="sm" variant="primary" onClick={install}>
          Update
        </Button>
      );
      break;
    case "installing":
      message = progress(state.percent);
      buttons = <Spinner />;
      break;
    case "installed":
      message = `Version ${state.version} opens when you go back to your recipes.`;
      break;
    case "failed":
      message = "The update didn’t install.";
      buttons = (
        <>
          <Button size="sm" variant="ghost" onClick={() => void openUrl(DOWNLOAD_PAGE)}>
            Download it
          </Button>
          <Button size="sm" onClick={install}>
            Try again
          </Button>
        </>
      );
      break;
    default:
      if (state.name === "latest") message = "This is the latest version.";
      if (state.name === "unchecked") message = "Couldn’t check. Are you online?";
      buttons = (
        <Button size="sm" onClick={check} disabled={state.name === "checking"}>
          {state.name === "checking" ? "Checking…" : "Check for updates"}
        </Button>
      );
  }
  return (
    <div className="flex min-h-8 w-full items-center gap-2">
      <p className="flex-1 text-sm text-ink-soft tabular-nums" role="status">
        Recipe Box {info.version}
        {message && <span className="ml-3 text-ink">{message}</span>}
      </p>
      {info.canUpdate && buttons}
    </div>
  );
}

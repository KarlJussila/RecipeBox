import { confirm, open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { Archive, FolderOpen, Monitor, Moon, Palette, Puzzle, Sparkles, Sun } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, applyAppearance, loadAppInfo, type AiSettings, type AppInfo, type Appearance, type Settings } from "../lib/api";
import type { Updates } from "../lib/updates";
import { AiTab } from "./AiSettings";
import { Button, cx, Dialog, isMac, isWindows, useToast } from "./ui";
import { VersionFooter } from "./UpdateNotice";

export type SettingsTab = "ai" | "extension" | "appearance" | "backup";

function TabButton({ active, icon, children, onClick }: { active: boolean; icon: ReactNode; children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cx(
        "inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-[3px] px-3 text-[15px] whitespace-nowrap transition-colors",
        active ? "animate-settle bg-card font-semibold text-ink shadow-[0_1px_2px_rgb(60_40_20/0.18)]" : "text-ink-soft hover:text-ink",
      )}
    >
      {icon}
      {children}
    </button>
  );
}

function ExtensionTab({ info }: { info: AppInfo }) {
  const steps: ReactNode[] = [
    <>
      In Chrome, open <code className="rounded-[3px] bg-umber/8 px-1.5 py-0.5 text-sm">chrome://extensions</code>{" "}
      (type it into the address bar).
    </>,
    <>Turn on <strong>Developer mode</strong> in the top-right corner.</>,
    <>
      Click <strong>Copy folder location</strong> below, then <strong>Load unpacked</strong> in Chrome.{" "}
      {isMac ? (
        <>
          In the window that opens, press <kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>G</kbd>, paste, press Return, and click{" "}
          <strong>Select</strong>.
        </>
      ) : isWindows ? (
        <>
          In the window that opens, paste, and click <strong>Select Folder</strong>.
        </>
      ) : (
        <>Choose the folder at that location.</>
      )}
    </>,
    <>Click the puzzle-piece icon in Chrome’s toolbar and pin <strong>Recipe Box</strong> so its button is always visible.</>,
  ];
  return (
    <div className="space-y-5">
      <p className="text-[15px] leading-relaxed text-ink-soft">
        The Recipe Box button saves whatever recipe you’re looking at in Chrome, including recipes from sites you
        subscribe to. It only needs to be set up once.
      </p>
      <ol className="space-y-3">
        {steps.map((step, i) => (
          <li key={i} className="flex gap-3 text-[15px] leading-relaxed">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-leaf/12 font-serif text-sm font-semibold text-leaf-strong italic">
              {i + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      {info.extensionDir && (
        <div className="flex gap-2">
          <Button icon={<FolderOpen className="size-4" />} onClick={() => revealItemInDir(info.extensionDir!)}>
            Show extension folder
          </Button>
          <Button variant="ghost" onClick={() => navigator.clipboard.writeText(info.extensionDir!)}>
            Copy folder location
          </Button>
        </div>
      )}
      <p className="text-sm text-ink-faint">
        Works in Chrome, Edge, Brave, and Arc. Recipe Box needs to be open to receive recipes; the button opens it if needed.
      </p>
    </div>
  );
}

const APPEARANCES: { value: Appearance; label: string; icon: ReactNode }[] = [
  { value: "light", label: "Light", icon: <Sun className="size-6" /> },
  { value: "dark", label: "Dark", icon: <Moon className="size-6" /> },
  { value: "system", label: "Match computer", icon: <Monitor className="size-6" /> },
];

function AppearanceTab({ value, onChange }: { value: Appearance; onChange: (a: Appearance) => void }) {
  return (
    <div role="radiogroup" aria-label="Appearance" className="grid grid-cols-3 gap-3">
      {APPEARANCES.map((a) => {
        const active = a.value === value;
        return (
          <button
            key={a.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(a.value)}
            className={cx(
              "flex flex-col items-center gap-3 rounded px-4 py-5 text-[15px] font-semibold transition-colors",
              active ? "bg-leaf/8 text-leaf-strong ring-2 ring-leaf/75" : "text-ink-soft ring-1 ring-umber/25 hover:bg-umber/5",
            )}
          >
            {a.icon}
            {a.label}
          </button>
        );
      })}
    </div>
  );
}

function BackupTab({ info, onRestored }: { info: AppInfo; onRestored: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const exportBackup = async () => {
    // Sweden writes dates as 2026-12-31. toISOString would give tomorrow's, on a western evening.
    const date = new Date().toLocaleDateString("sv");
    const dest = await saveDialog({ defaultPath: `Recipe Box Backup ${date}.zip`, filters: [{ name: "Recipe Box backup", extensions: ["zip"] }] });
    if (!dest) return;
    setBusy(true);
    try {
      await api.exportBackup(dest);
      toast({ message: "Backup saved", tone: "success", action: { label: "Show", run: () => revealItemInDir(dest) } });
    } catch (e) {
      toast({ message: `Backup failed: ${e}`, tone: "error" });
    }
    setBusy(false);
  };

  const restore = async () => {
    const src = await openDialog({ filters: [{ name: "Recipe Box backup", extensions: ["zip"] }] });
    if (!src || typeof src !== "string") return;
    const ok = await confirm(
      "Everything in your recipe box will be replaced with this backup. Your current recipes are kept in the backups folder first.",
      { title: "Restore this backup?", kind: "warning", okLabel: "Restore" },
    );
    if (!ok) return;
    setBusy(true);
    try {
      await api.restoreBackup(src);
      toast({ message: "Backup restored", tone: "success" });
      onRestored();
    } catch (e) {
      toast({ message: `Restore failed: ${e}`, tone: "error" });
    }
    setBusy(false);
  };

  return (
    <div className="space-y-5">
      <p className="text-[15px] leading-relaxed text-ink-soft">
        Recipe Box quietly keeps a copy of your recipes every day (the last two weeks). A backup file holds
        everything, including photos, so you can keep it somewhere safe or move it to another computer. To share only
        some recipes, use Export above your recipes, or on a recipe’s own page.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={exportBackup} disabled={busy}>
          Save a backup…
        </Button>
        <Button onClick={restore} disabled={busy}>
          Restore from a backup…
        </Button>
        <Button variant="ghost" icon={<FolderOpen className="size-4" />} onClick={() => openPath(info.dataDir)}>
          Open data folder
        </Button>
      </div>
    </div>
  );
}

export function SettingsDialog({
  open,
  initialTab,
  updates,
  onClose,
  onSettingsSaved,
  onRestored,
}: {
  open: boolean;
  initialTab: SettingsTab;
  updates: Updates;
  onClose: () => void;
  onSettingsSaved: (settings: Settings) => void;
  onRestored: () => void;
}) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    void api.getSettings().then(setSettings);
    void loadAppInfo().then(setInfo);
  }, [open, initialTab]);

  // Checking a model takes a while, and other settings can be changed meanwhile, so a change is
  // always made to the latest settings.
  const latest = useRef(settings);
  latest.current = settings;
  const save = async (change: Partial<Settings>) => {
    const next = { ...latest.current, ...change };
    latest.current = next;
    setSettings(next);
    onSettingsSaved(next);
    await api.saveSettings(next);
  };

  return (
    <Dialog open={open} onClose={onClose} title="Settings" width="max-w-2xl" footer={info && <VersionFooter info={info} updates={updates} />}>
      <div role="tablist" className="mb-6 flex gap-1 rounded bg-umber/8 p-1">
        <TabButton active={tab === "ai"} icon={<Sparkles className="size-4" />} onClick={() => setTab("ai")}>
          AI
        </TabButton>
        <TabButton active={tab === "extension"} icon={<Puzzle className="size-4" />} onClick={() => setTab("extension")}>
          Chrome button
        </TabButton>
        <TabButton active={tab === "appearance"} icon={<Palette className="size-4" />} onClick={() => setTab("appearance")}>
          Appearance
        </TabButton>
        <TabButton active={tab === "backup"} icon={<Archive className="size-4" />} onClick={() => setTab("backup")}>
          Backups
        </TabButton>
      </div>
      {settings && info && (
        <>
          {tab === "ai" && <AiTab ai={settings.ai} onSave={(change) => save({ ai: { ...latest.current?.ai, ...change } as AiSettings })} />}
          {tab === "extension" && <ExtensionTab info={info} />}
          {tab === "appearance" && (
            <AppearanceTab
              value={settings.appearance ?? "light"}
              onChange={(appearance) => {
                applyAppearance(appearance);
                void save({ appearance });
              }}
            />
          )}
          {tab === "backup" && <BackupTab info={info} onRestored={onRestored} />}
        </>
      )}
    </Dialog>
  );
}

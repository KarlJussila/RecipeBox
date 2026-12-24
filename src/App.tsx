import { listen } from "@tauri-apps/api/event";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AddRecipeDialog, looksLikeUrl } from "./components/AddRecipeDialog";
import { ManageTagsDialog } from "./components/ManageTagsDialog";
import { RecipeEditor } from "./components/RecipeEditor";
import { LibraryView } from "./components/LibraryView";
import { RecipePicker, type Pick } from "./components/RecipePicker";
import { RecipeView } from "./components/RecipeView";
import { SettingsDialog, type SettingsTab } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import { cx, isMac, useToast } from "./components/ui";
import { api, type AiSettings, type Settings } from "./lib/api";
import { importHtml, importUrl, tagRecipe, type ImportResult } from "./lib/importer";
import { activeModel } from "./lib/llm";
import { turnPage } from "./lib/motion";
import { chooseRecipeFile, countRecipes, exportRecipes } from "./lib/recipeFiles";
import { INDEX_QUERY, SHEET_QUERY, useMedia } from "./lib/useMedia";
import type { Recipe, RecipeSummary } from "./lib/types";
import { allTagCounts, NO_FILTERS, useFilteredRecipes, useLibrary, type Filters } from "./state";

type View = { name: "list" } | { name: "recipe"; id: string } | { name: "edit"; id: string | null; from: View };

const RETAG_INTERVAL_MS = 15 * 60 * 1000;
const RETRY_MIN_MS = 60 * 1000;

/** The AI settings when recipes are to be tagged on their own, or null. */
function autoTagging(settings: Settings | null): AiSettings | null {
  const ai = settings?.ai;
  return ai && activeModel(ai) && ai.autoTag ? ai : null;
}

export default function App() {
  const toast = useToast();
  const { recipes, tags, reload, patch } = useLibrary();
  const [view, setView] = useState<View>({ name: "list" });
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  /** Null until read from disk, so nothing is tagged before the cook's choices are known. */
  const [settings, setSettings] = useState<Settings | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [picking, setPicking] = useState<Pick | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [tagging, setTagging] = useState<Set<string>>(new Set());
  /** The recipe last opened: its card is the one the page turns from and back to. */
  const lastOpened = useRef<string | null>(null);
  const [preloaded, setPreloaded] = useState<Recipe | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listScroll = useRef<HTMLDivElement>(null);
  const wide = useMedia(SHEET_QUERY);
  /** Where a recipe's ingredients sheet goes, in the sidebar, while one is open. */
  const [sheetSlot, setSheetSlot] = useState<HTMLDivElement | null>(null);
  const roomy = useMedia(INDEX_QUERY);
  /** A recipe or the editor puts its own sheet in the sidebar: the index is no use there. */
  const onCard = view.name === "recipe" || view.name === "edit";
  const sheetMode = wide && onCard;
  /** Too narrow for the sheet, a recipe or the editor takes the whole window. */
  const alone = !wide && onCard;
  /** On a narrow window the box's index is tucked behind a menu button. */
  const tucked = !roomy && view.name === "list";
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!tucked) setMenuOpen(false);
  }, [tucked]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const library = recipes ?? [];
  const { results, tagCounts, searching } = useFilteredRecipes(library, filters);

  const refresh = useCallback(async () => {
    await reload();
    setRefreshKey((k) => k + 1);
  }, [reload]);

  useEffect(() => {
    void api.getSettings().then(setSettings);
  }, []);

  // ---- Automatic tagging ---------------------------------------------------
  // With AI on, recipes are saved untagged and tagged afterwards, so imports never wait on
  // the AI service. Anything left untagged (offline, service hiccup) is retried soon,
  // backing off to every 15 minutes. A recipe whose tags were asked for on its own page goes
  // next, whether or not the rest are tagged automatically.
  const taggingRun = useRef(false);
  const askedFor = useRef<string[]>([]);
  const retryTimer = useRef(0);
  const retryDelay = useRef(RETRY_MIN_MS);
  const tagPending = useCallback(
    async (opts: { reportErrors?: boolean } = {}) => {
      if (taggingRun.current || (askedFor.current.length === 0 && !autoTagging(settingsRef.current))) return;
      taggingRun.current = true;
      window.clearTimeout(retryTimer.current);
      let failed = false;
      try {
        // Asked again each time so recipes imported meanwhile are included, and so a change
        // in Settings takes effect after the recipe being tagged.
        for (;;) {
          const asked = askedFor.current.shift();
          // After a failure, only recipes that were asked for are still tried.
          const auto = failed ? null : autoTagging(settingsRef.current);
          const id = asked ?? (auto && (await api.nextUntagged(auto.tagFrom)));
          if (!id) {
            if (askedFor.current.length > 0) continue;
            break;
          }
          setTagging((s) => new Set(s).add(id));
          try {
            const model = activeModel(settingsRef.current?.ai);
            if (!model) throw new Error("AI is off");
            const added = await tagRecipe(id, model);
            if (asked && added === 0) toast({ message: "The AI found no more tags to add", tone: "info" });
          } catch (e) {
            if (asked || opts.reportErrors) toast({ message: `Couldn't choose tags: ${e instanceof Error ? e.message : e}`, tone: "error" });
            failed = true;
            continue;
          } finally {
            setTagging((s) => {
              const rest = new Set(s);
              rest.delete(id);
              return rest;
            });
          }
          retryDelay.current = RETRY_MIN_MS;
          await refresh();
        }
      } finally {
        taggingRun.current = false;
      }
      if (failed) {
        retryTimer.current = window.setTimeout(() => void tagPending(), retryDelay.current);
        retryDelay.current = Math.min(retryDelay.current * 2, RETAG_INTERVAL_MS);
      }
    },
    [refresh, toast],
  );
  const chooseTags = (id: string) => {
    askedFor.current.push(id);
    setTagging((s) => new Set(s).add(id));
    void tagPending();
  };

  // An update of the app can need a newer opencode. It's downloaded right away, so the first
  // recipe that needs the AI doesn't wait for it. A failure is tried again by that recipe's job.
  const aiOn = Boolean(settings?.ai?.on);
  useEffect(() => {
    if (aiOn) api.installOpencode().catch(() => {});
  }, [aiOn]);

  const autoTag = Boolean(autoTagging(settings));
  useEffect(() => {
    if (!autoTag) return;
    void tagPending();
    const timer = window.setInterval(() => void tagPending(), RETAG_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [autoTag, settings, tagPending]);

  // ---- Importing -----------------------------------------------------------
  const finishImport = useCallback(
    async (result: ImportResult) => {
      if (result.status === "error") return;
      await refresh();
      setView({ name: "recipe", id: result.id });
      if (result.status === "duplicate") {
        toast({ message: `“${result.title}” is already in your recipe box.`, tone: "info" });
      } else {
        toast({ message: `Saved “${result.title}”`, tone: "success" });
        void tagPending({ reportErrors: true });
      }
    },
    [refresh, tagPending, toast],
  );

  const importFromUrl = useCallback(
    async (url: string): Promise<string | null> => {
      const result = await importUrl(url, activeModel(settingsRef.current?.ai));
      if (result.status === "error") return result.message;
      await finishImport(result);
      return null;
    },
    [finishImport],
  );

  // Pages sent from the browser extension. A page can arrive while the last batch is
  // still being saved, after the queue was last checked, so a call that finds the loop
  // busy has it check once more before stopping; otherwise that page would wait for
  // the next one to arrive. The listener stays put for the app's whole life, so no
  // arrival falls between one listener and the next.
  const finishImportRef = useRef(finishImport);
  finishImportRef.current = finishImport;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const tagPendingRef = useRef(tagPending);
  tagPendingRef.current = tagPending;
  useEffect(() => {
    let running = false;
    let again = false;

    // A whole saved-recipes list arrives as a batch. One progress toast stands in for
    // opening and announcing each recipe, and the library refreshes every few seconds.
    // A batch stopped partway is wrapped up once its pages stop arriving.
    let run: { progress: ReturnType<typeof toast>; saved: number; failed: number; refreshedAt: number; idle: number } | null = null;
    const finishRun = () => {
      if (!run) return;
      const { progress, saved, failed, idle } = run;
      run = null;
      window.clearTimeout(idle);
      const recipes = (n: number) => `${n} ${n === 1 ? "recipe" : "recipes"}`;
      progress.update({
        message: `Saved ${recipes(saved)}.` + (failed ? ` ${recipes(failed)} couldn’t be saved.` : ""),
        tone: failed ? "info" : "success",
        busy: false,
      });
      void refreshRef.current().then(() => tagPendingRef.current());
    };
    const noteBatchPage = (batch: { index: number; total: number }, result: ImportResult) => {
      run ??= { progress: toastRef.current({ message: "", tone: "info", busy: true }, 0), saved: 0, failed: 0, refreshedAt: 0, idle: 0 };
      if (result.status === "saved") run.saved++;
      if (result.status === "error") run.failed++;
      run.progress.update({ message: `Saving recipes from your browser: ${batch.index + 1} of ${batch.total}` });
      window.clearTimeout(run.idle);
      if (batch.index + 1 >= batch.total) return finishRun();
      run.idle = window.setTimeout(finishRun, 60_000);
      if (Date.now() - run.refreshedAt > 5000) {
        run.refreshedAt = Date.now();
        void refreshRef.current().then(() => tagPendingRef.current());
      }
    };

    const drain = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          for (let batch = await api.takePendingImports(); batch.length; batch = await api.takePendingImports()) {
            for (const request of batch) {
              const progress = request.batch ? null : toastRef.current({ message: "Saving recipe…", tone: "info", busy: true }, 0);
              let result: ImportResult;
              try {
                result = await importHtml(request.html, request.url, activeModel(settingsRef.current?.ai));
              } catch (e) {
                result = { status: "error", message: String(e) };
              }
              await api.resolveImport(request.id, result);
              if (!progress) {
                noteBatchPage(request.batch!, result);
                continue;
              }
              progress.dismiss();
              if (result.status === "error") toastRef.current({ message: result.message, tone: "error" }, 8000);
              else await finishImportRef.current(result);
            }
          }
        } while (again);
      } finally {
        running = false;
      }
    };
    void drain();
    const unlisten = listen("import-requested", () => void drain());
    return () => void unlisten.then((fn) => fn());
  }, []);

  // Pasting or dropping a link anywhere (outside a text field) imports it.
  useEffect(() => {
    const isField = (el: EventTarget | null) => el instanceof HTMLElement && el.closest("input, textarea, [contenteditable]");
    const tryImport = async (text: string) => {
      if (!looksLikeUrl(text)) return false;
      const progress = toast({ message: "Saving recipe…", tone: "info", busy: true }, 0);
      const error = await importFromUrl(text.trim());
      progress.dismiss();
      if (error) toast({ message: error, tone: "error" }, 8000);
      return true;
    };
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!isField(e.target) && looksLikeUrl(text)) {
        e.preventDefault();
        void tryImport(text);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("text/uri-list")) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      const url = e.dataTransfer?.getData("text/uri-list")?.split("\n")[0];
      if (url && !isField(e.target)) {
        e.preventDefault();
        void tryImport(url);
      }
    };
    document.addEventListener("paste", onPaste);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("drop", onDrop);
    };
  }, [importFromUrl, toast]);

  // ---- Recipe files --------------------------------------------------------
  const exportToFile = async (chosen: { id: string; title: string }[]) => {
    try {
      const dest = await exportRecipes(chosen);
      if (!dest) return false;
      const what = chosen.length === 1 ? `“${chosen[0].title}”` : countRecipes(chosen.length);
      toast({ message: `Exported ${what}`, tone: "success", action: { label: "Show", run: () => revealItemInDir(dest) } });
    } catch (e) {
      toast({ message: `Couldn’t export: ${e}`, tone: "error" }, 8000);
    }
    return true;
  };

  const importFromFile = async () => {
    const add = async (src: string, chosen: { id: string; title: string }[]) => {
      try {
        const ids = await api.importRecipes(src, chosen.map((r) => r.id));
        if (ids.length === 1) {
          setView({ name: "recipe", id: ids[0] });
        } else {
          // Where the new ones show first.
          setFilters(NO_FILTERS);
          setView({ name: "list" });
          listScroll.current?.scrollTo(0, 0);
        }
        toast({ message: ids.length === 1 ? `Saved “${chosen[0].title}”` : `Saved ${countRecipes(ids.length)}`, tone: "success" });
      } catch (e) {
        toast({ message: `Couldn’t import: ${e}`, tone: "error" }, 8000);
      }
      await refresh();
      void tagPending();
      return true;
    };
    const src = await chooseRecipeFile();
    if (!src) return;
    try {
      const found = await api.readRecipeFile(src);
      if (found.length === 1 && !found[0].inBox) await add(src, found);
      else setPicking({ title: "Import recipes", verb: "Import", recipes: found, run: (chosen) => add(src, chosen) });
    } catch (e) {
      toast({ message: String(e), tone: "error" }, 8000);
    }
  };

  // ---- Navigation ----------------------------------------------------------
  /** The card in the box a recipe turns from and back to. */
  const tileFor = (id: string | null) => (id ? listScroll.current?.querySelector<HTMLElement>(`[data-tile="${CSS.escape(id)}"]`) : null);
  // The box stays live under a recipe (hiding it and showing it again is slow), so the keys
  // are kept on the recipe: Tab wraps around inside it, and opening one starts at its top.
  const wrapFocus = (toLast: boolean) => {
    const controls = [...document.querySelectorAll<HTMLElement>("[data-detail] :is(button:not(:disabled), input, textarea, select, a[href])")];
    controls.filter((el) => el.getClientRects().length).at(toLast ? -1 : 0)?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (onCard) document.querySelector<HTMLElement>("[data-detail] main header button")?.focus({ preventScroll: true });
  }, [onCard]);
  const openRecipe = async (id: string) => {
    lastOpened.current = id;
    const recipe = await api.getRecipe(id);
    turnPage(tileFor(id), true, () => {
      setPreloaded(recipe);
      setView({ name: "recipe", id });
    });
  };
  const backToList = () => turnPage(tileFor(lastOpened.current), false, () => setView({ name: "list" }));

  useEffect(() => {
    if (view.name === "recipe") lastOpened.current = view.id;
  }, [view]);

  const changeFilters = (f: Filters) => {
    setFilters(f);
    listScroll.current?.scrollTo(0, 0);
    if (view.name !== "list") setView({ name: "list" });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && menuOpen) {
        setMenuOpen(false);
        return;
      }
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (mod && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (view.name === "edit") return;
        // At once, so the search box is showing to take the focus.
        if (view.name !== "list") flushSync(() => setView({ name: "list" }));
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (mod && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setAddOpen(true);
      } else if (e.key === "Escape" && view.name === "recipe" && !document.querySelector("dialog[open], [aria-modal='true']:not([data-detail])")) {
        // Escape closes whatever is over the recipe (a dialog, cooking mode) before the recipe itself.
        backToList();
      } else if (e.key === "Escape" && view.name === "list" && document.activeElement === searchRef.current && filters.query) {
        setFilters({ ...filters, query: "" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, filters, menuOpen]);

  const toggleFavorite = async (r: RecipeSummary) => {
    await api.setFavorite(r.id, !r.favorite);
    patch(r.id, { favorite: !r.favorite });
  };

  const sidebar = ({ sheetRef, onClose }: { sheetRef?: (el: HTMLDivElement | null) => void; onClose?: () => void } = {}) => (
    <Sidebar
      recipes={library}
      tags={tags}
      filters={filters}
      onFiltersChange={changeFilters}
      filteredTagCounts={tagCounts}
      onManageTags={() => setTagsOpen(true)}
      onSettings={() => setSettingsTab("ai")}
      sheetRef={sheetRef}
      onClose={onClose}
    />
  );

  if (recipes === null) return null;

  return (
    <div className="flex h-full print:block print:h-auto">
      {roomy && sidebar()}
      {tucked && menuOpen && (
        // Kept open while she picks filters; Escape, the page, or the button puts it away.
        <>
          <div aria-hidden onClick={() => setMenuOpen(false)} className="fixed inset-0 z-40 animate-fade-in bg-black/30" />
          <div className="fixed inset-y-0 left-0 z-50 animate-slide-in">{sidebar({ onClose: () => setMenuOpen(false) })}</div>
        </>
      )}

      {/* The sheet the cards lie on. The box scrolls over it, so it never repaints. */}
      <main className={cx("paper-sheet min-w-0 flex-1", onCard && "print:hidden")}>
        <LibraryView
          library={library}
          results={results}
          filters={filters}
          searching={searching}
          searchRef={searchRef}
          scrollRef={listScroll}
          onFiltersChange={changeFilters}
          onSortChange={(sort) => setFilters({ ...filters, sort })}
          onOpen={openRecipe}
          onToggleFavorite={toggleFavorite}
          onAdd={() => setAddOpen(true)}
          onExport={() => setPicking({ title: "Export recipes", verb: "Export", recipes: results, run: exportToFile })}
          onExtensionHelp={() => setSettingsTab("extension")}
          menu={!roomy ? { open: menuOpen, toggle: () => setMenuOpen((o) => !o) } : null}
        />
      </main>
      {/* A recipe or the editor lies over the box, which stays as it was underneath. */}
      {onCard && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={view.name === "edit" ? "Recipe editor" : "Recipe"}
          data-detail
          className="fixed inset-0 z-20 flex print:static print:block"
        >
          <span tabIndex={0} onFocus={() => wrapFocus(true)} />
          {sheetMode && sidebar({ sheetRef: setSheetSlot })}
          <main className="relative min-w-0 flex-1 print:static">
            <div data-paper className="paper-sheet absolute inset-0" />
            {view.name === "recipe" && (
              <RecipeView
                id={view.id}
                initial={preloaded}
                refreshKey={refreshKey}
                allTags={tags}
                tagging={tagging.has(view.id)}
                onChooseTags={activeModel(settings?.ai) ? () => chooseTags(view.id) : undefined}
                sheetSlot={sheetMode ? sheetSlot : null}
                alone={alone}
                onBack={backToList}
                onEdit={() => setView({ name: "edit", id: view.id, from: view })}
                onExport={(recipe) => void exportToFile([recipe])}
                onDeleted={async () => {
                  await reload();
                  backToList();
                }}
                onChanged={reload}
              />
            )}

            {view.name === "edit" && (
              <RecipeEditor
                id={view.id}
                allTags={tags}
                sheetSlot={sheetMode ? sheetSlot : null}
                alone={alone}
                onCancel={() => setView(view.from)}
                onSaved={async (id) => {
                  await refresh();
                  setView({ name: "recipe", id });
                }}
              />
            )}
          </main>
          <span tabIndex={0} onFocus={() => wrapFocus(false)} />
        </div>
      )}

      <AddRecipeDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onImport={importFromUrl}
        onWriteOwn={() => {
          setAddOpen(false);
          setView({ name: "edit", id: null, from: view });
        }}
        onOpenFile={() => {
          setAddOpen(false);
          void importFromFile();
        }}
        onShowExtensionHelp={() => {
          setAddOpen(false);
          setSettingsTab("extension");
        }}
      />
      <SettingsDialog
        open={settingsTab !== null}
        initialTab={settingsTab ?? "ai"}
        onClose={() => setSettingsTab(null)}
        onSettingsSaved={setSettings}
        onRestored={refresh}
      />
      <RecipePicker pick={picking} onClose={() => setPicking(null)} />
      <ManageTagsDialog open={tagsOpen} onClose={() => setTagsOpen(false)} tags={tags} counts={allTagCounts(library)} onChanged={refresh} />
    </div>
  );
}

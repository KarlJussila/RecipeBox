import { listen } from "@tauri-apps/api/event";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { RecipeEditor } from "./components/RecipeEditor";
import { LibraryView } from "./components/LibraryView";
import type { OpenRecipesProps } from "./components/OpenRecipesList";
import type { Pick } from "./components/RecipePicker";
import { RecipeView } from "./components/RecipeView";
import { ShoppingView } from "./components/ShoppingView";
import type { SettingsTab } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import { cx, isMac, useToast } from "./components/ui";
import { api, type AiSettings, type Settings } from "./lib/api";
import type { ImportResult } from "./lib/importer";
import { activeModel } from "./lib/llm";
import { turnPage } from "./lib/motion";
import { nextTo, openRecipes, useOpenRecipes } from "./lib/openRecipes";
import { chooseRecipeFile, countRecipes, exportRecipes } from "./lib/recipeFiles";
import type { Tag } from "./lib/tags";
import { RETRY_MAX_MS, tagQueue, tagsAtOnce } from "./lib/tagQueue";
import { shoppingList, useShoppingList } from "./lib/shoppingList";
import { useUpdates } from "./lib/updates";
import { INDEX_QUERY, SHEET_QUERY, useMedia } from "./lib/useMedia";
import type { Recipe, RecipeSummary } from "./lib/types";
import { allTagCounts, NO_FILTERS, useFilteredRecipes, useLibrary, type Filters, type Sort } from "./state";

const AddRecipeDialog = lazy(() => import("./components/AddRecipeDialog").then((m) => ({ default: m.AddRecipeDialog })));
const ManageTagsDialog = lazy(() => import("./components/ManageTagsDialog").then((m) => ({ default: m.ManageTagsDialog })));
const RecipePicker = lazy(() => import("./components/RecipePicker").then((m) => ({ default: m.RecipePicker })));
const SettingsDialog = lazy(() => import("./components/SettingsDialog").then((m) => ({ default: m.SettingsDialog })));

const looksLikeUrl = (text: string) => /^https?:\/\/\S+\.\S+/i.test(text.trim());

type View = { name: "list" } | { name: "recipe"; id: string; cooking?: boolean } | { name: "edit"; id: string | null; from: View } | { name: "shopping" };

/** The AI settings when recipes are to be tagged on their own, or null. */
function autoTagging(settings: Settings | null): AiSettings | null {
  const ai = settings?.ai;
  return ai && activeModel(ai) && ai.autoTag ? ai : null;
}

export default function App({
  initialSettings,
  initialRecipes,
  initialTags,
}: {
  initialSettings?: Settings;
  initialRecipes?: RecipeSummary[];
  initialTags?: Tag[];
} = {}) {
  const toast = useToast();
  const initialLibrary = useMemo(
    () => (initialRecipes && initialTags ? { recipes: initialRecipes, tags: initialTags } : undefined),
    [initialRecipes, initialTags],
  );
  const { recipes, tags, reload } = useLibrary(initialLibrary);
  // It opens where she left off.
  const [view, setView] = useState<View>(() => {
    const id = openRecipes.get().showing;
    return id ? { name: "recipe", id } : { name: "list" };
  });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  /** Null until read from disk, so nothing is tagged before the cook's choices are known. */
  const [settings, setSettings] = useState<Settings | null>(initialSettings ?? null);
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
  /** A recipe, the editor, or the shopping list puts its own sheet in the sidebar: the index is no use there. */
  const onCard = view.name !== "list";
  const sheetMode = wide && onCard;
  /** Too narrow for the sheet, that page takes the whole window. */
  const alone = !wide && onCard;
  /** On a narrow window the box's index is tucked behind a menu button. */
  const tucked = !roomy && view.name === "list";
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!tucked) setMenuOpen(false);
  }, [tucked]);

  const updates = useUpdates(view.name === "list" && !addOpen);

  useLayoutEffect(() => openRecipes.show(view.name === "recipe" || view.name === "edit" ? view.id : null), [view]);
  // The recipe she left off at may have gone since, as when a backup was restored.
  const loaded = recipes !== null;
  useLayoutEffect(() => {
    if (loaded && view.name === "recipe" && !recipes.some((r) => r.id === view.id)) setView({ name: "list" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const library = recipes ?? [];
  const { results, tagCounts, searching } = useFilteredRecipes(library, filters);

  const refresh = useCallback(async () => {
    await reload();
    setRefreshKey((k) => k + 1);
  }, [reload]);

  useEffect(() => {
    if (!initialSettings) void api.getSettings().then(setSettings);
  }, [initialSettings]);

  // ---- Automatic tagging ---------------------------------------------------
  // The library is read again a moment after a recipe is tagged, so several finishing close
  // together are shown at once.
  const refreshTimer = useRef(0);
  const refreshSoon = () => {
    refreshTimer.current ||= window.setTimeout(() => {
      refreshTimer.current = 0;
      void refresh();
    }, 1000);
  };
  // Settings are read from the ref, so a change takes effect with the next recipe.
  const [queue] = useState(() =>
    tagQueue({
      atOnce: () => tagsAtOnce(settingsRef.current?.ai),
      next: async (except) => {
        const auto = autoTagging(settingsRef.current);
        return auto && api.nextUntagged(auto.tagFrom, except);
      },
      tag: async (id, asked) => {
        const model = activeModel(settingsRef.current?.ai);
        if (!model) throw new Error("AI is off");
        const { tagRecipe } = await import("./lib/importer");
        const added = await tagRecipe(id, model);
        if (!asked) return refreshSoon();
        if (added === 0) toast({ message: "The AI found no more tags to add", tone: "info" });
        await refresh();
      },
      onBusy: setTagging,
      onError: (e) => toast({ message: `Couldn't choose tags: ${e instanceof Error ? e.message : e}`, tone: "error" }),
    }),
  );

  // An update of the app can need a newer opencode. It's downloaded right away, so the first
  // recipe that needs the AI doesn't wait for it. A failure is tried again by that recipe's job.
  const aiOn = Boolean(settings?.ai?.on);
  useEffect(() => {
    if (aiOn) api.installOpencode().catch(() => {});
  }, [aiOn]);

  const autoTag = Boolean(autoTagging(settings));
  useEffect(() => {
    if (!autoTag) return;
    queue.start();
    const timer = window.setInterval(() => queue.start(), RETRY_MAX_MS);
    return () => window.clearInterval(timer);
  }, [autoTag, settings, queue]);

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
        queue.start({ reportErrors: true });
      }
    },
    [refresh, queue, toast],
  );

  const importFromUrl = useCallback(
    async (url: string): Promise<string | null> => {
      const { importUrl } = await import("./lib/importer");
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
      void refreshRef.current().then(() => queue.start());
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
        void refreshRef.current().then(() => queue.start());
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
                const { importHtml } = await import("./lib/importer");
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
  }, [queue]);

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
      queue.start();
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
  const openRecipe = useCallback(async (id: string) => {
    lastOpened.current = id;
    const recipe = await api.getRecipe(id);
    // She's clicked another since.
    if (lastOpened.current !== id) return;
    const show = () => {
      setPreloaded(recipe);
      // Going between recipes while cooking stays in cooking mode.
      setView((from) => ({ name: "recipe", id, cooking: from.name === "recipe" && from.cooking }));
    };
    if (viewRef.current.name === "list") turnPage(tileFor(id), true, show);
    else show();
  }, []);
  const backToList = useCallback(() => turnPage(tileFor(lastOpened.current), false, () => setView({ name: "list" })), []);

  useEffect(() => {
    if (view.name === "recipe") lastOpened.current = view.id;
  }, [view]);

  // ---- Open recipes --------------------------------------------------------
  const open = useOpenRecipes();
  const current = view.name === "recipe" ? view.id : null;
  const opened = open.ids.flatMap((id) => library.find((r) => r.id === id) ?? []);
  const closeRecipe = (id: string) => {
    const next = nextTo(opened.map((r) => r.id), id);
    openRecipes.close([id]);
    if (id !== current) return;
    if (next) void openRecipe(next);
    else backToList();
  };
  const closeAllRecipes = () => {
    const undo = openRecipes.snapshot();
    openRecipes.close(open.ids);
    if (current) backToList();
    toast({ message: `Closed ${countRecipes(opened.length)}`, tone: "info", action: { label: "Undo", run: undo } });
  };
  const shopping = useShoppingList();
  const unlisted = opened.filter((r) => !shopping.ids.includes(r.id));
  /** Null when there's nothing to go to but the recipe already on screen. */
  const openList: OpenRecipesProps | null = opened.some((r) => r.id !== current)
    ? {
        recipes: opened,
        current,
        folded: open.folded,
        onFold: openRecipes.fold,
        onOpen: (id) => void openRecipe(id),
        onClose: closeRecipe,
        onCloseAll: closeAllRecipes,
        onShopForAll: unlisted.length ? () => shoppingList.add(unlisted.map((r) => r.id)) : undefined,
      }
    : null;

  const changeFilters = useCallback((f: Filters) => {
    setFilters(f);
    listScroll.current?.scrollTo(0, 0);
    if (viewRef.current.name !== "list") setView({ name: "list" });
  }, []);
  const handleSortChange = useCallback((sort: Sort) => setFilters((f) => ({ ...f, sort })), []);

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
      } else if (e.key === "Escape" && view.name === "shopping" && !document.querySelector("dialog[open]")) {
        setView({ name: "list" });
      } else if (e.key === "Escape" && view.name === "list" && document.activeElement === searchRef.current && filters.query) {
        setFilters({ ...filters, query: "" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, filters, menuOpen]);

  const openAdd = useCallback(() => setAddOpen(true), []);
  const openExtensionHelp = useCallback(() => setSettingsTab("extension"), []);
  const openTags = useCallback(() => setTagsOpen(true), []);
  const openShopping = useCallback(() => setView({ name: "shopping" }), []);
  const openSettings = useCallback(() => setSettingsTab("ai"), []);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const toggleMenu = useCallback(() => setMenuOpen((o) => !o), []);
  const libraryMenu = useMemo(() => (!roomy ? { open: menuOpen, toggle: toggleMenu } : null), [roomy, menuOpen, toggleMenu]);
  const resultsRef = useRef(results);
  resultsRef.current = results;
  const exportToFileRef = useRef(exportToFile);
  exportToFileRef.current = exportToFile;
  const openExport = useCallback(
    () => setPicking({ title: "Export recipes", verb: "Export", recipes: resultsRef.current, run: (chosen) => exportToFileRef.current(chosen) }),
    [],
  );
  const manageTagCounts = useMemo(() => (tagsOpen ? allTagCounts(library) : []), [tagsOpen, library]);

  const sidebar = ({ sheetRef, onClose }: { sheetRef?: (el: HTMLDivElement | null) => void; onClose?: () => void } = {}) => (
    <Sidebar
      recipes={library}
      tags={tags}
      filters={filters}
      onFiltersChange={changeFilters}
      filteredTagCounts={tagCounts}
      onShopping={openShopping}
      onManageTags={openTags}
      onSettings={openSettings}
      updates={updates}
      openList={view.name === "edit" || view.name === "shopping" ? null : openList}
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
          <div className="fixed inset-y-0 left-0 z-50 animate-slide-in">{sidebar({ onClose: closeMenu })}</div>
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
          onSortChange={handleSortChange}
          onOpen={openRecipe}
          onAdd={openAdd}
          onExport={openExport}
          onExtensionHelp={openExtensionHelp}
          menu={libraryMenu}
          paused={onCard}
        />
      </main>
      {/* A recipe, the editor, or the shopping list lies over the box, which stays as it was underneath. */}
      {onCard && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={view.name === "edit" ? "Recipe editor" : view.name === "shopping" ? "Shopping list" : "Recipe"}
          data-detail
          className="fixed inset-0 z-20 flex print:static print:block"
        >
          <span tabIndex={0} onFocus={() => wrapFocus(true)} />
          {sheetMode && sidebar({ sheetRef: setSheetSlot })}
          <main className="relative min-w-0 flex-1 print:static">
            <div data-paper className="paper-sheet absolute inset-0" />
            {view.name === "recipe" && (
              <RecipeView
                key={view.id}
                id={view.id}
                initial={preloaded}
                refreshKey={refreshKey}
                allTags={tags}
                tagging={tagging.has(view.id)}
                onChooseTags={activeModel(settings?.ai) ? () => queue.ask(view.id) : undefined}
                sheetSlot={sheetMode ? sheetSlot : null}
                alone={alone}
                openList={openList}
                cooking={Boolean(view.cooking)}
                onCooking={(cooking) => setView({ ...view, cooking })}
                onBack={backToList}
                onEdit={() => setView({ name: "edit", id: view.id, from: view })}
                onExport={(recipe) => void exportToFile([recipe])}
                onShopping={() => setView({ name: "shopping" })}
                onDeleted={async () => {
                  openRecipes.close([view.id]);
                  shoppingList.remove(view.id);
                  await reload();
                  backToList();
                }}
                onChanged={reload}
              />
            )}

            {view.name === "shopping" && (
              <ShoppingView
                inBox={library}
                refreshKey={refreshKey}
                sheetSlot={sheetMode ? sheetSlot : null}
                alone={alone}
                onBack={() => setView({ name: "list" })}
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

      <Suspense fallback={null}>
        {addOpen && (
          <AddRecipeDialog
            open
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
        )}
        {settingsTab !== null && (
          <SettingsDialog
            open
            initialTab={settingsTab}
            updates={updates}
            onClose={() => setSettingsTab(null)}
            onSettingsSaved={setSettings}
            onRestored={refresh}
          />
        )}
        {picking && <RecipePicker pick={picking} onClose={() => setPicking(null)} />}
        {tagsOpen && (
          <ManageTagsDialog open onClose={() => setTagsOpen(false)} tags={tags} counts={manageTagCounts} onChanged={refresh} />
        )}
      </Suspense>
    </div>
  );
}

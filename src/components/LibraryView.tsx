import { ChevronDown, FileOutput, Menu, Plus, Puzzle, Search, SearchX, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import type { RecipeSummary } from "../lib/types";
import { hasFilters, NO_FILTERS, type Filters, type Sort } from "../state";
import { FeaturedRecipe, RecipeGrid } from "./RecipeGrid";
import { Button, cx, isMac, SPRIG, Sprig, TagPill } from "./ui";

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function heading(filters: Filters): string {
  if (filters.query.trim()) return `“${filters.query.trim()}”`;
  if (filters.favorites) return "Favorites";
  if (filters.tags.length) return filters.tags.join(" & ");
  if (filters.excludedTags.length) return `Everything but ${filters.excludedTags.join(" & ")}`;
  if (filters.maxMinutes) return `Ready in ${filters.maxMinutes === 60 ? "an hour" : `${filters.maxMinutes} minutes`}`;
  return "All recipes";
}

/** The cards in the box, back to front, with their tabs stepping from right to left. */
const BOX_CARDS = [
  ["#cfb67c", "M25 84V51.5a3 3 0 0 1 3-3H102c3 0 3.2-1.6 4-4l.5-1.1c.6-1.7 1.5-2.4 3.1-2.4H148a3 3 0 0 1 3 3V84Z"],
  ["#e6d3a1", "M25 84V62a3 3 0 0 1 3-3H61c3 0 3.2-1.6 4-4l.5-1.1c.6-1.7 1.5-2.4 3.1-2.4H105c1.6 0 2.5.7 3.1 2.4l.5 1.1c.8 2.4 1 4 4 4H148a3 3 0 0 1 3 3V84Z"],
  ["#fbf3de", "M25 84V65a3 3 0 0 1 3-3H64c1.6 0 2.5.7 3.1 2.4l.5 1.1c.8 2.4 1 4 4 4H148a3 3 0 0 1 3 3V84Z"],
];

/** The open recipe box from the app's icon (assets/icon.svg), for the empty library. Its colors stay the same in dark mode. */
function OpenBox() {
  return (
    <svg viewBox="0 0 176 152" className="h-36" aria-hidden>
      <defs>
        <linearGradient id="box-front" x2="0" y2="1">
          <stop stopColor="#687636" />
          <stop offset="1" stopColor="#58642b" />
        </linearGradient>
        <linearGradient id="box-shade" x2="0" y2="1">
          <stop stopColor="#8a5a1e" stopOpacity="0" />
          <stop offset="1" stopColor="#8a5a1e" stopOpacity="0.3" />
        </linearGradient>
        <radialGradient id="box-ground">
          <stop offset="0.55" stopColor="#3c2814" stopOpacity="0.34" />
          <stop offset="1" stopColor="#3c2814" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="88" cy="147.5" rx="87" ry="4.5" fill="url(#box-ground)" />
      {/* The open lid, and the dark inside it. */}
      <path d="M14 82V24a10 10 0 0 1 10-10H152a10 10 0 0 1 10 10V82Z" fill="#5f6b2f" />
      <path d="M20.5 82V25.5a5 5 0 0 1 5-5H150.5a5 5 0 0 1 5 5V82Z" fill="#434d20" />
      {BOX_CARDS.map(([color, d]) => (
        <g key={color}>
          <path d={d} transform="translate(0 -1.3)" fill="#2a2f12" fillOpacity="0.16" />
          <path d={d} fill={color} />
        </g>
      ))}
      <path d="M25 74H151V80H25Z" fill="url(#box-shade)" />
      <path d="M13 80H163a3 3 0 0 1 3 3V137a10 10 0 0 1-10 10H20a10 10 0 0 1-10-10V83a3 3 0 0 1 3-3Z" fill="url(#box-front)" />
      <path d="M13 80.6H163" stroke="#fff" strokeOpacity="0.16" strokeWidth="1.2" strokeLinecap="round" />
      <g transform="translate(57.6 82.15) scale(1.9)" fill="#fbf3de">
        <path d={SPRIG.stem} fill="none" stroke="#fbf3de" strokeWidth="1.3" strokeLinecap="round" />
        {SPRIG.leaves.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}

export function LibraryView({
  library,
  results,
  filters,
  searching,
  searchRef,
  scrollRef,
  onFiltersChange,
  onSortChange,
  onOpen,
  onToggleFavorite,
  onAdd,
  onExport,
  onExtensionHelp,
  menu,
}: {
  library: RecipeSummary[];
  results: RecipeSummary[];
  filters: Filters;
  searching: boolean;
  searchRef: RefObject<HTMLInputElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  onFiltersChange: (f: Filters) => void;
  onSortChange: (s: Sort) => void;
  onOpen: (id: string) => void;
  onToggleFavorite: (r: RecipeSummary) => void;
  onAdd: () => void;
  /** Exports the recipes showing. */
  onExport: () => void;
  onExtensionHelp: () => void;
  /** On a narrow window, the button that draws out the index. */
  menu: { open: boolean; toggle: () => void } | null;
}) {
  const filtered = hasFilters(filters);
  const showFeatured = !filtered && filters.sort === "newest" && library.length >= 4;
  const featured = showFeatured ? results[0] : null;
  const rest = useMemo(() => (featured ? results.slice(1) : results), [results, featured]);
  // The grid is handed the same props from one render to the next, so it's left alone
  // while nothing in it changes, e.g. while a dialog opens over it.
  const handlers = useRef({ onOpen, onToggleFavorite });
  handlers.current = { onOpen, onToggleFavorite };
  const openCard = useCallback((id: string) => handlers.current.onOpen(id), []);
  const toggleCard = useCallback((r: RecipeSummary) => handlers.current.onToggleFavorite(r), []);
  const clearAll = () => onFiltersChange({ ...NO_FILTERS, sort: filters.sort });

  // When the index is put away, her place goes back to the button that drew it out.
  const menuButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !menu?.open) menuButton.current?.focus();
    wasOpen.current = !!menu?.open;
  }, [menu?.open]);

  return (
    <div ref={scrollRef} className="scrollbar-quiet @container h-full overflow-y-auto">
      {menu && (
        // Where the recipe page keeps its way back, so the way around the box is always in the same corner.
        <div data-tauri-drag-region className={cx("flex h-16 items-center px-8 @3xl:px-12", isMac && "pt-2 pl-24")}>
          <Button ref={menuButton} variant="ghost" icon={<Menu className="size-[18px]" />} onClick={menu.toggle} aria-expanded={menu.open} className="-ml-3">
            Browse
          </Button>
        </div>
      )}
      <header data-tauri-drag-region className={cx("px-8 pb-6 @3xl:px-12", menu ? "pt-2" : isMac ? "pt-12" : "pt-10")}>
        <div className="flex items-start gap-6" data-tauri-drag-region>
          <div className="min-w-0 flex-1" data-tauri-drag-region>
            <p className="font-serif text-lg text-ink-soft italic" data-tauri-drag-region>
              {greeting()}
            </p>
            <h1 className="mt-1 font-serif text-[44px] leading-[1.05] font-semibold tracking-tight text-ink" data-tauri-drag-region>
              What shall we cook?
            </h1>
          </div>
          <Button variant="primary" size="lg" icon={<Plus className="size-5" />} onClick={onAdd} className="mt-2">
            Add a recipe
          </Button>
        </div>

        <div className="relative mt-7">
          <Search className="pointer-events-none absolute top-1/2 left-5 size-5 -translate-y-1/2 text-ink-faint" />
          <input
            ref={searchRef}
            type="search"
            value={filters.query}
            onChange={(e) => onFiltersChange({ ...filters, query: e.target.value })}
            placeholder="Search by name, ingredient, or note"
            aria-label="Search recipes"
            className="h-14 w-full rounded bg-field pr-14 pl-13 text-[17px] text-ink shadow-soft ring-1 ring-line placeholder:text-ink-faint focus:ring-2 focus:ring-leaf focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {filters.query ? (
            <button
              type="button"
              onClick={() => onFiltersChange({ ...filters, query: "" })}
              aria-label="Clear search"
              className="absolute top-1/2 right-3 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-ink-faint hover:bg-ink/6 hover:text-ink"
            >
              <X className="size-5" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute top-1/2 right-5 -translate-y-1/2 font-sans text-sm text-ink-faint">{isMac ? "⌘F" : "Ctrl F"}</kbd>
          )}
        </div>
      </header>

      <div className="px-8 pb-20 @3xl:px-12">
        {library.length === 0 ? (
          <div className="mx-auto flex max-w-lg flex-col items-center pt-10 text-center">
            <OpenBox />
            <h2 className="mt-6 font-serif text-3xl font-semibold tracking-tight">Your recipe box is ready</h2>
            <p className="mt-3 text-[17px] leading-relaxed text-ink-soft">
              Save recipes from your favorite cooking websites with one click, and they’ll live here, even without an
              internet connection.
            </p>
            <div className="mt-8 flex flex-col items-center gap-3">
              <Button variant="primary" size="lg" icon={<Plus className="size-5" />} onClick={onAdd}>
                Add your first recipe
              </Button>
              <Button variant="ghost" icon={<Puzzle className="size-4" />} onClick={onExtensionHelp}>
                Set up the Chrome button
              </Button>
            </div>
          </div>
        ) : (
          <>
            {featured && (
              <div className="mb-14">
                <FeaturedRecipe recipe={featured} onOpen={() => onOpen(featured.id)} onToggleFavorite={() => onToggleFavorite(featured)} />
              </div>
            )}

            <div className="mb-7 flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line pb-4">
              <h2 className="font-serif text-2xl font-semibold tracking-tight">{featured ? "The whole box" : heading(filters)}</h2>
              <span className="text-[15px] text-ink-faint tabular-nums">
                {results.length} {results.length === 1 ? "recipe" : "recipes"}
              </span>
              {filters.tags.map((t) => (
                <TagPill key={t} name={t} selected onRemove={() => onFiltersChange({ ...filters, tags: filters.tags.filter((x) => x !== t) })} />
              ))}
              {filters.excludedTags.map((t) => (
                <TagPill
                  key={t}
                  name={`Not ${t}`}
                  excluded
                  onRemove={() => onFiltersChange({ ...filters, excludedTags: filters.excludedTags.filter((x) => x !== t) })}
                />
              ))}
              {filtered && (
                <button type="button" onClick={clearAll} className="text-sm font-semibold text-ink-faint hover:text-ink">
                  Clear filters
                </button>
              )}
              <div className="flex-1" />
              {results.length > 0 && (
                <Button variant="ghost" size="sm" icon={<FileOutput className="size-4" />} onClick={onExport} className="h-9 text-[15px]">
                  Export…
                </Button>
              )}
              {!filters.query.trim() && library.length > 1 && (
                <label className="relative">
                  <span className="sr-only">Sort by</span>
                  <select
                    value={filters.sort}
                    onChange={(e) => onSortChange(e.target.value as Sort)}
                    className="h-9 appearance-none rounded bg-transparent pr-9 pl-4 text-[15px] font-semibold text-ink-soft hover:bg-ink/6 focus:outline-none"
                  >
                    <option value="newest">Newest first</option>
                    <option value="oldest">Oldest first</option>
                    <option value="title">A to Z</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink-faint" />
                </label>
              )}
            </div>

            {results.length === 0 && !searching ? (
              <div className="flex flex-col items-center pt-16 text-center">
                <SearchX className="size-10 text-ink-faint" strokeWidth={1.5} />
                <p className="mt-4 font-serif text-2xl font-semibold">Nothing matches that</p>
                <p className="mt-1 text-[15px] text-ink-soft">Try fewer filters or a different word.</p>
                <Button className="mt-6" onClick={clearAll}>
                  Show all recipes
                </Button>
              </div>
            ) : (
              <RecipeGrid recipes={rest} onOpen={openCard} onToggleFavorite={toggleCard} />
            )}

            {results.length > 6 && (
              <div className="mt-16 flex justify-center text-leaf/50">
                <Sprig className="size-7" />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

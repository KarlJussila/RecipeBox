import { BookOpen, ChevronDown, EyeOff, Settings, ShoppingBasket, Sprout, X } from "lucide-react";
import { memo, useMemo, useRef, useState, type ReactNode } from "react";
import { groupTags, type Tag } from "../lib/tags";
import { useShoppingList } from "../lib/shoppingList";
import type { RecipeSummary } from "../lib/types";
import type { Updates } from "../lib/updates";
import { NO_FILTERS, type Filters } from "../state";
import { CATEGORY_ICONS, cx, isMac, Sprig } from "./ui";
import { OpenRecipesList, type OpenRecipesProps } from "./OpenRecipesList";
import { UpdateNotice } from "./UpdateNotice";

const TIME_OPTIONS: { label: string; minutes: number | null }[] = [
  { label: "Any time", minutes: null },
  { label: "30 min", minutes: 30 },
  { label: "1 hour", minutes: 60 },
];

const OPEN_KEY = "recipebox.openCategories";

/** How many tags a category shows before the rest go behind "N more". */
const FEW = 8;

/**
 * A long category shows only its most-used tags, still in alphabetical order, plus any she
 * has chosen or hidden. One or two extra tags aren't worth a "more", so those just show.
 */
function fewOf<T extends { name: string; total: number }>(list: T[], keep: (t: T) => boolean): T[] {
  if (list.length <= FEW + 2) return list;
  const top = new Set([...list].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)).slice(0, FEW));
  return list.filter((t) => top.has(t) || keep(t));
}

/** What's chosen wears a paper label, pressed into place on the tin. */
const LABEL = "animate-settle bg-label font-semibold text-label-ink shadow-[0_1px_2px_rgb(0_0_0/0.18)]";

/** The tag categories start closed, and stay however she leaves them. */
function useOpenCategories(): [Set<string>, (category: string) => void] {
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const toggle = (category: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify([...next]));
      } catch {
        // Not remembered this time; the sidebar still works.
      }
      return next;
    });
  return [open, toggle];
}

function SpineLink({ icon, label, count, active, onClick }: { icon: ReactNode; label: string; count: number; active: boolean; onClick: () => void }) {
  const [first] = useState(count);
  const changed = useRef(false);
  changed.current ||= count !== first;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cx(
        "flex h-10 w-full items-center gap-3 rounded px-3 text-[15px] transition-colors duration-150",
        active ? LABEL : "text-cream/85 hover:bg-white/8 hover:text-cream",
      )}
    >
      {icon}
      <span className="flex-1 text-left">{label}</span>
      <span key={count} className={cx("text-sm tabular-nums", active ? "text-label-ink/55" : "text-cream-soft/70", changed.current && "animate-bump")}>
        {count}
      </span>
    </button>
  );
}

export const Sidebar = memo(function Sidebar({
  recipes,
  tags,
  filters,
  onFiltersChange,
  filteredTagCounts,
  onShopping,
  onManageTags,
  onSettings,
  updates,
  openList,
  sheetRef,
  onClose,
}: {
  recipes: RecipeSummary[];
  tags: Tag[];
  filters: Filters;
  onFiltersChange: (f: Filters) => void;
  filteredTagCounts: Map<string, number>;
  /** Goes to the shopping list. */
  onShopping: () => void;
  onManageTags: () => void;
  onSettings: () => void;
  updates: Updates;
  /** The recipes she has open, when there are any to go to. */
  openList: OpenRecipesProps | null;
  /** On a recipe page or the shopping list, the sidebar holds a sheet instead of the index. */
  sheetRef?: (el: HTMLDivElement | null) => void;
  /** Drawn out over a narrow window, the index puts itself away from its own corner. */
  onClose?: () => void;
}) {
  const [openCategories, toggleCategory] = useOpenCategories();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleExpanded = (category: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  const shopping = useShoppingList();
  const set = (patch: Partial<Filters>) => onFiltersChange({ ...filters, ...patch });
  const narrowed = filters.tags.length > 0 || filters.excludedTags.length > 0 || filters.maxMinutes || filters.query.trim();

  const totals = useMemo(() => {
    const totals = new Map<string, number>();
    for (const r of recipes) for (const t of r.tags) totals.set(t, (totals.get(t) ?? 0) + 1);
    return totals;
  }, [recipes]);
  // While filtering, only offer tags that would still match something.
  const groups = useMemo(() => {
    const visible = tags
      .map((t) => ({
        ...t,
        total: totals.get(t.name) ?? 0,
        // A hidden tag shows how many recipes it's hiding.
        count: narrowed && !filters.excludedTags.includes(t.name) ? (filteredTagCounts.get(t.name) ?? 0) : (totals.get(t.name) ?? 0),
      }))
      .filter((t) => t.count > 0 || filters.tags.includes(t.name) || filters.excludedTags.includes(t.name));
    return groupTags(visible, (t) => t.category);
  }, [tags, totals, narrowed, filters.tags, filters.excludedTags, filteredTagCounts]);

  // Each click moves a tag along: off → show only these → hide these → off.
  const cycleTag = (name: string) => {
    const tags = filters.tags.filter((t) => t !== name);
    const excludedTags = filters.excludedTags.filter((t) => t !== name);
    if (filters.tags.includes(name)) excludedTags.push(name);
    else if (!filters.excludedTags.includes(name)) tags.push(name);
    set({ tags, excludedTags });
  };

  return (
    // The tin casts a soft shadow onto the paper beside it, so they sit on the same table.
    // Beside a page it's above the page's bar, which is paper too and would hide the shadow.
    <aside
      className={cx(
        "no-print relative flex h-full shrink-0 flex-col bg-spine text-cream shadow-tin",
        sheetRef ? "z-[31] w-[380px]" : "z-[2] w-72",
      )}
    >
      {/* Leaves room for the macOS window buttons and lets the window be dragged from here. */}
      <div data-tauri-drag-region className={isMac ? "h-11 shrink-0" : "h-4 shrink-0"} />

      <div className="flex items-center gap-2.5 px-6 pt-2 pb-6" data-tauri-drag-region>
        <Sprig className="size-8 text-cream-soft" />
        <span className="font-serif text-[27px] leading-none font-medium tracking-tight italic" data-tauri-drag-region>
          Recipe Box
        </span>
        {onClose && (
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 ml-auto flex size-9 items-center justify-center rounded-full text-cream-soft transition-colors duration-150 hover:bg-white/8 hover:text-cream"
          >
            <X className="size-5" />
          </button>
        )}
      </div>

      {sheetRef ? (
        // The ingredients or what's to buy, on a sheet laid on the tin beside the page. With recipes
        // open above it, a long sheet gives up its height first, but keeps a good part of it. The 14rem
        // here and below is the least the open recipes take, margins included.
        <div className="flex min-h-0 flex-1 flex-col">
          {openList && <OpenRecipesList {...openList} on="tin" className="mx-5 mb-5" />}
          <div ref={sheetRef} className={cx("flex flex-col px-5 pb-6", openList ? "min-h-[min(22rem,55%,100%-14rem)] flex-[1_99999_auto]" : "min-h-0 flex-1")} />
        </div>
      ) : (
        <>
          <div className="shrink-0 space-y-1 px-4">
            <SpineLink
              icon={<BookOpen className="size-[18px]" />}
              label="All recipes"
              count={recipes.length}
              active
              onClick={() => onFiltersChange({ ...NO_FILTERS, sort: filters.sort })}
            />
            <SpineLink
              icon={<ShoppingBasket className="size-[18px]" />}
              label="Shopping list"
              count={recipes.filter((r) => shopping.ids.includes(r.id)).length}
              active={false}
              onClick={onShopping}
            />
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            {openList && <OpenRecipesList {...openList} on="tin" className="mx-4 mt-7" />}
            <nav className="scrollbar-spine min-h-[min(15rem,100%-14rem)] flex-[1_99999_auto] overflow-y-auto px-4 pb-6">
              <h3 className="mt-8 mb-2.5 px-3 text-[11px] font-bold tracking-[0.16em] text-cream-soft uppercase">Ready in</h3>
              <div className="flex rounded bg-black/16 p-1" role="radiogroup" aria-label="Ready in">
                {TIME_OPTIONS.map((o) => {
                  const active = filters.maxMinutes === o.minutes;
                  return (
                    <button
                      key={o.label}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => set({ maxMinutes: o.minutes })}
                      className={cx(
                        "h-8 flex-1 rounded-[3px] text-[13px] font-medium transition-colors duration-150",
                        active ? LABEL : "text-cream/75 hover:text-cream",
                      )}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-8 mb-1 flex items-center justify-between px-3">
                <h3 className="text-[11px] font-bold tracking-[0.16em] text-cream-soft uppercase">Tags</h3>
                <button type="button" onClick={onManageTags} className="text-xs font-semibold text-cream-soft hover:text-cream">
                  Organize
                </button>
              </div>
              {groups.length > 0 && <p className="px-3 pb-1 text-xs text-cream-soft/80">Click a tag to show only those recipes, again to hide them.</p>}
              {groups.length === 0 && (
                <p className="flex items-start gap-2 px-3 pt-2 text-sm leading-relaxed text-cream-soft">
                  <Sprout className="mt-0.5 size-4 shrink-0" />
                  {narrowed ? "No tags match these filters." : "Tags appear here as recipes are added."}
                </p>
              )}
              {groups.map(([category, list]) => {
                const open = openCategories.has(category);
                // Ranked by how many recipes use each tag overall, so filtering doesn't reshuffle them.
                const few = fewOf(list, (t) => filters.tags.includes(t.name) || filters.excludedTags.includes(t.name));
                const more = expanded.has(category);
                const shown = more ? list : few;
                return (
                  <section key={category} className="border-b border-spine-line py-1 last:border-0">
                    <button
                      type="button"
                      onClick={() => toggleCategory(category)}
                      aria-expanded={open}
                      className="flex h-10 w-full items-center gap-2.5 rounded px-3 text-[15px] font-semibold text-cream/90 hover:text-cream"
                    >
                      <span className="text-cream-soft">{CATEGORY_ICONS[category]}</span>
                      <span className="flex-1 text-left">{category}</span>
                      <ChevronDown className={cx("size-4 text-cream-soft transition-transform duration-200", !open && "-rotate-90")} />
                    </button>
                    {open && (
                      <div className="flex animate-fade-in flex-wrap gap-x-1 gap-y-0.5 px-1 pt-0.5 pb-3">
                        {shown.map((t) => {
                          const selected = filters.tags.includes(t.name);
                          const hidden = filters.excludedTags.includes(t.name);
                          return (
                            <button
                              key={t.name}
                              type="button"
                              onClick={() => cycleTag(t.name)}
                              aria-label={hidden ? `${t.name}, hidden` : selected ? `${t.name}, showing only these` : t.name}
                              title={hidden ? "Hidden. Click to stop hiding." : selected ? "Click again to hide these recipes" : undefined}
                              // An index of plain words: a chosen tag gets a label, and a hidden one is struck through.
                              className={cx(
                                "inline-flex h-7 items-center gap-1.5 rounded-[3px] px-2 text-sm transition-colors duration-150",
                                selected && LABEL,
                                hidden && "text-[#ffd2c0] hover:bg-white/8",
                                !selected && !hidden && "text-cream/90 hover:bg-white/8",
                              )}
                            >
                              {hidden && <EyeOff className="size-3.5 shrink-0" />}
                              <span className="relative">
                                {t.name}
                                <span
                                  aria-hidden
                                  className={cx(
                                    "absolute inset-x-[-1px] top-[55%] h-px origin-left bg-current opacity-70 transition-transform duration-300 ease-paper",
                                    hidden ? "scale-x-100" : "scale-x-0",
                                  )}
                                />
                              </span>
                              <span className={cx("text-xs tabular-nums", selected ? "text-label-ink/55" : "text-cream-soft/70")}>{t.count}</span>
                            </button>
                          );
                        })}
                        {few.length < list.length && (
                          <button
                            type="button"
                            onClick={() => toggleExpanded(category)}
                            aria-expanded={more}
                            className="inline-flex h-7 items-center gap-1 rounded-[3px] px-2 text-sm text-cream-soft transition-colors duration-150 hover:bg-white/8 hover:text-cream"
                          >
                            {more ? "Fewer" : `${list.length - few.length} more`}
                            <ChevronDown className={cx("size-3.5 transition-transform duration-200", more && "rotate-180")} />
                          </button>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
            </nav>
          </div>
        </>
      )}

      <div className="border-t border-spine-line p-4">
        {!sheetRef && <UpdateNotice updates={updates} />}
        <button
          type="button"
          onClick={onSettings}
          className="flex h-10 w-full items-center gap-3 rounded px-3 text-[15px] text-cream/80 hover:bg-white/8 hover:text-cream"
        >
          <Settings className="size-[18px]" />
          Settings
        </button>
      </div>
    </aside>
  );
});

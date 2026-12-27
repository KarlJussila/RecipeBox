import { ChevronDown, ShoppingBasket, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import type { RecipeSummary } from "../lib/types";
import { RecipeImage } from "./RecipeImage";
import { cx } from "./ui";

export interface OpenRecipesProps {
  recipes: RecipeSummary[];
  /** The one on screen, if any. */
  current: string | null;
  folded: boolean;
  onFold: (folded: boolean) => void;
  onOpen: (id: string) => void;
  onClose: (id: string) => void;
  onCloseAll: () => void;
  /** Puts them all on the shopping list; absent when they all are. */
  onShopForAll?: () => void;
}

/** In pixels, as the classes below draw them. */
const HEADER = 32;
const ROW = 46;
const SHOP = 42;

/**
 * The recipes she has open, to go between them. In a column it gives up its height last,
 * down to a couple of recipes and part of the next, and then scrolls.
 */
export function OpenRecipesList({
  recipes,
  current,
  folded,
  onFold,
  onOpen,
  onClose,
  onCloseAll,
  onShopForAll,
  on,
  menu,
  className,
}: OpenRecipesProps & {
  /** What it's drawn on: the green tin, or a card. */
  on: "tin" | "card";
  /** Opened from a button, so it has no need to fold. */
  menu?: boolean;
  /** Margins, not padding: it knows its own least height. */
  className?: string;
}) {
  const tin = on === "tin";
  const list = useRef<HTMLUListElement>(null);
  const shown = menu || !folded;

  // The current recipe is kept in view. Only the list scrolls for it, never what's around it.
  useLayoutEffect(() => {
    const ul = list.current;
    const row = ul?.querySelector<HTMLElement>("[data-current]");
    if (!ul || !row) return;
    const above = row.offsetTop - ul.scrollTop;
    if (above < 0) ul.scrollTop += above;
    else if (above + row.offsetHeight > ul.clientHeight) ul.scrollTop += above + row.offsetHeight - ul.clientHeight;
  }, [current, shown, recipes.length]);

  const label = cx("text-[11px] font-bold tracking-[0.16em] uppercase", tin ? "text-cream-soft" : "text-print-ink");
  const quiet = tin ? "text-cream-soft hover:text-cream" : "text-ink-faint hover:text-ink";
  return (
    <section aria-label="Open recipes" className={cx("flex flex-col", className)} style={{ minHeight: HEADER + (shown ? Math.min(recipes.length, 2.5) * ROW + SHOP : 0) }}>
      <div className="flex h-8 shrink-0 items-start justify-between px-3">
        {menu ? (
          <h3 className={label}>Open recipes</h3>
        ) : (
          <button type="button" onClick={() => onFold(!folded)} aria-expanded={shown} className={cx("-my-1 flex items-center gap-1.5 py-1", quiet)}>
            <span className={label}>Open recipes</span>
            {folded && <span className="text-xs tabular-nums">{recipes.length}</span>}
            <ChevronDown className={cx("size-3.5 transition-transform duration-200", folded && "-rotate-90")} />
          </button>
        )}
        {shown && (
          <button type="button" onClick={onCloseAll} className={cx("text-xs font-semibold", quiet)}>
            Close all
          </button>
        )}
      </div>
      {shown && (
        <ul ref={list} className={cx("relative min-h-0 overflow-y-auto overscroll-contain", tin ? "scrollbar-spine" : "scrollbar-quiet")}>
          {recipes.map((r) => {
            const active = r.id === current;
            return (
              <li key={r.id} data-current={active || undefined} className="group/open relative">
                <button
                  type="button"
                  onClick={() => !active && onOpen(r.id)}
                  aria-current={active ? "page" : undefined}
                  title={r.title}
                  className={cx(
                    "flex h-[46px] w-full items-center gap-3 rounded pr-9 pl-[7px] text-left text-[15px] transition-colors duration-150",
                    active && "font-semibold",
                    tin
                      ? active
                        ? "bg-label text-label-ink shadow-[0_1px_2px_rgb(0_0_0/0.18)]"
                        : "text-cream/90 group-hover/open:bg-white/8 hover:text-cream"
                      : active
                        ? "bg-umber/11 text-ink"
                        : "text-ink-soft group-hover/open:bg-umber/5 hover:text-ink",
                  )}
                >
                  <span className="@container size-[34px] shrink-0 overflow-hidden rounded-[2px] [&_span]:text-xl">
                    <RecipeImage file={r.image} title={r.title} card className="size-full" />
                  </span>
                  <span className="truncate">{r.title}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onClose(r.id)}
                  aria-label={`Close ${r.title}`}
                  title="Close"
                  className={cx(
                    "absolute top-[9px] right-1 flex size-7 items-center justify-center rounded-full group-hover/open:opacity-100 focus-visible:opacity-100",
                    active ? "opacity-70" : "opacity-0",
                    tin && !active ? "text-cream hover:bg-white/12" : tin ? "text-label-ink hover:bg-black/8" : "text-ink hover:bg-umber/10",
                  )}
                >
                  <X className="size-3.5" strokeWidth={2.5} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {shown && (
        <button
          type="button"
          onClick={onShopForAll}
          disabled={!onShopForAll}
          className={cx(
            "mt-0.5 flex h-10 w-full shrink-0 items-center gap-3 rounded pl-[15px] text-left text-sm font-semibold transition-colors duration-150",
            tin ? "text-cream enabled:hover:bg-white/8 disabled:text-cream-soft/80" : "text-ink-soft enabled:hover:bg-umber/5 enabled:hover:text-ink disabled:text-ink-faint",
          )}
        >
          <ShoppingBasket className="mr-px size-[18px] shrink-0" />
          {onShopForAll ? "Add all to shopping list" : "All on your shopping list"}
        </button>
      )}
    </section>
  );
}

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Clock, ShoppingBasket } from "lucide-react";
import { formatMinutes } from "../lib/extract/duration";
import { LoadPhotos, nearScreen, photoSweep, scrollParent, useNearScreen, type NearScreen, type PhotoSweep } from "../lib/nearScreen";
import { shoppingList, useOnShoppingList } from "../lib/shoppingList";
import type { RecipeSummary } from "../lib/types";
import { RecipeImage } from "./RecipeImage";
import { cx, Eyebrow } from "./ui";

/** Recipes added in the last few minutes are set down into the box once, the first time they're shown. */
const settled = new Set<string>();
function useArriving(recipe: RecipeSummary): boolean {
  const [arriving] = useState(() => !settled.has(recipe.id) && Date.now() - Date.parse(recipe.createdAt) < 10 * 60 * 1000);
  useEffect(() => void settled.add(recipe.id), [recipe.id]);
  return arriving;
}

function BasketButton({ recipe }: { recipe: RecipeSummary }) {
  const listed = useOnShoppingList(recipe.id);
  const label = listed ? "Take off the shopping list" : "Add to shopping list";
  return (
    <button
      type="button"
      onClick={() => (listed ? shoppingList.remove(recipe.id) : shoppingList.add([recipe.id]))}
      aria-label={label}
      title={label}
      aria-pressed={listed}
      className={cx(
        // It comes and goes by color, not opacity or scale, which would give it a layer of its
        // own (see `card-cast`).
        "flex size-10 items-center justify-center rounded-full transition-[background-color,color,box-shadow] duration-150",
        listed
          ? "bg-spine text-cream shadow-soft"
          : "bg-transparent text-transparent group-hover:bg-card/90 group-hover:text-ink-soft group-hover:shadow-soft hover:bg-card focus-visible:bg-card/90 focus-visible:text-ink-soft focus-visible:shadow-soft",
      )}
    >
      <ShoppingBasket className="size-5" strokeWidth={1.9} />
    </button>
  );
}

function Meta({ recipe }: { recipe: RecipeSummary }) {
  if (recipe.totalMinutes === null) return null;
  return (
    <p className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap text-ink-faint tabular-nums">
      <Clock className="size-3.5" />
      {formatMinutes(recipe.totalMinutes)}
    </p>
  );
}

/**
 * A card's photo keeps its own shape, so the cards fall at different heights, but one much
 * taller than 5:7 is trimmed so it doesn't run the length of the column. A missing photo
 * gets the usual 4:3 patch.
 */
function photoAspect(recipe: RecipeSummary): number {
  return recipe.image && recipe.imageAspect ? Math.min(Math.max(recipe.imageAspect, 9 / 16), 7 / 5) : 3 / 4;
}
const photoShape = (recipe: RecipeSummary) => `1 / ${photoAspect(recipe)}`;

/**
 * About how tall a card in a column this wide will be, before it's been measured: its
 * photo, and its writing below, with a title over a line's worth of letters taken to wrap.
 * The closer this is, the fewer cards move to another column (and are built again) once
 * they're measured.
 */
function guessHeight(recipe: RecipeSummary, column: number): number {
  const lines = recipe.title.length * 9.1 > column - 36 ? 2 : 1;
  return (column - 24) * photoAspect(recipe) + 63 + 29 * lines - (recipe.sourceName ? 0 : 20) - (recipe.totalMinutes === null ? 24 : 0);
}

/**
 * Each recipe is an index card in the box. Pointed at, it lifts a little; pressed, it settles
 * back down. Its shadow follows (`card-cast`). It moves by `top` rather than a transform,
 * which would give it a layer of its own (see `card-cast`).
 */
const HANDLED = "top-0 transition-[top] duration-300 ease-paper group-hover:-top-[3px] active:top-0 active:duration-100";

export const RecipeCard = memo(function RecipeCard({
  recipe,
  onOpen,
}: {
  recipe: RecipeSummary;
  onOpen: (id: string) => void;
}) {
  const arriving = useArriving(recipe);
  return (
    <article className={cx("group card-cast relative", arriving && "animate-drop-in")}>
      <button
        type="button"
        onClick={() => onOpen(recipe.id)}
        data-tile={recipe.id}
        className={cx("peer card-face relative block w-full px-3 pt-3 pb-4 text-left", HANDLED)}
        aria-label={recipe.title}
      >
        <div
          data-turn="photo"
          style={{ aspectRatio: photoShape(recipe) }}
          className="overflow-hidden rounded-[2px] ring-1 ring-[rgb(60_40_20/0.12)]"
        >
          <RecipeImage file={recipe.image} title={recipe.title} card className="size-full" />
        </div>
        <div className="px-1.5 pt-3.5">
          {recipe.sourceName && <Eyebrow className="truncate">{recipe.sourceName}</Eyebrow>}
          <h3 className="mt-1.5 line-clamp-2 font-hand text-[17px] leading-[1.7] text-hand-ink">{recipe.title}</h3>
          <div className="mt-1">
            <Meta recipe={recipe} />
          </div>
        </div>
      </button>
      {/* Set in from the photo's corner, it rises and settles with the card under it. */}
      <div
        data-basket
        className="absolute top-5 right-5 transition-[top] duration-300 ease-paper group-hover:top-[17px] peer-active:top-5 peer-active:duration-100"
      >
        <BasketButton recipe={recipe} />
      </div>
    </article>
  );
});

/** The newest recipe, set large like a magazine cover. */
export const FeaturedRecipe = memo(function FeaturedRecipe({
  recipe,
  onOpen,
}: {
  recipe: RecipeSummary;
  onOpen: (id: string) => void;
}) {
  const arriving = useArriving(recipe);
  return (
    <article className={cx("group relative", arriving ? "animate-drop-in" : "animate-rise")}>
      <button
        type="button"
        onClick={() => onOpen(recipe.id)}
        aria-label={recipe.title}
        data-tile={recipe.id}
        className="peer card-stock relative top-0 grid w-full p-4 text-left shadow-card transition-[top,box-shadow] duration-300 ease-paper group-hover:-top-[2px] group-hover:shadow-card-lift active:top-0 active:shadow-card-press active:duration-100 @3xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"
      >
        <div data-turn="photo" className="overflow-hidden rounded-[2px] ring-1 ring-[rgb(60_40_20/0.12)]">
          <RecipeImage file={recipe.image} title={recipe.title} className="aspect-[16/10] size-full" />
        </div>
        <div className="flex flex-col justify-center gap-4 p-8 @3xl:p-10">
          <p className="inline-flex items-center gap-2 text-xs font-bold tracking-[0.16em] text-tomato uppercase">
            <span className="size-1.5 rounded-full bg-tomato" />
            Just added
          </p>
          <h2 className="font-hand text-[30px] leading-[1.6] text-balance text-hand-ink">{recipe.title}</h2>
          {recipe.description && <p className="line-clamp-3 text-[16px] leading-relaxed text-ink-soft">{recipe.description}</p>}
          <div className="flex items-center gap-4 pt-1">
            {recipe.sourceName && <Eyebrow>{recipe.sourceName}</Eyebrow>}
            <Meta recipe={recipe} />
          </div>
        </div>
      </button>
      <div className="absolute top-6 left-6 transition-[top] duration-300 ease-paper group-hover:top-[22px] peer-active:top-6 peer-active:duration-100">
        <BasketButton recipe={recipe} />
      </div>
    </article>
  );
});

/** The narrowest a card gets, and the space around each card, across and down alike. */
const CARD_MIN = 248;
const GAP = 28;

/**
 * Room around each card for its shadow, its lift when pointed at, and its drop when new.
 * The slot around a card clips to its own box (that's what lets the browser skip cards
 * off screen), so it's padded out by this much and pulled back in by the same.
 */
const ROOM = { top: 20, side: 20, bottom: 40 };

/**
 * Each card's measured height, by everything that sets it: the column width, and the
 * parts of the recipe the card shows. Kept between visits, so coming back from a recipe
 * finds every card already sized and the grid doesn't have to lay all of them out again.
 * A height measured before the fonts were in isn't `sure`: the handwriting can wrap a
 * title differently once it arrives.
 */
const cardHeights = new Map<string, { height: number; sure: boolean }>();
const sizeKey = (r: RecipeSummary, column: number) =>
  [column, r.id, r.title, r.sourceName, r.totalMinutes === null, r.image, r.imageAspect].join("|");

/**
 * Holds one card in its column. Once the card's height is sure, the browser skips
 * drawing it while it's well off screen, standing in a box of that height, so a box of
 * hundreds of recipes lays out as quickly as a few dozen. A guessed height won't do: the
 * cards on screen would jump as the ones above them came into view. When the card comes
 * within a screen and a half of view, it's drawn ahead of showing, and its photo loads then
 * if the grid's sweep through the box hasn't loaded it already.
 *
 * Nothing in a card may get a compositing layer of its own (backdrop-filter, will-change,
 * and the like): WebKitGTK 2.54 can deadlock when layers come and go while the page
 * scrolls on its own thread, and skipping cards makes their layers come and go.
 */
const Slot = memo(function Slot({
  recipe,
  index,
  height,
  near,
  sweep,
  measure,
  onOpen,
}: {
  recipe: RecipeSummary;
  index: number;
  height: number | undefined;
  near: NearScreen;
  sweep: PhotoSweep;
  measure: ResizeObserver;
  onOpen: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useNearScreen(near, ref);
  const load = sweep.use(index) || seen;
  // The same callback every render: a new one would be detached and attached again, and
  // each fresh observe measures the card again.
  const attach = useCallback(
    (el: HTMLDivElement | null) => {
      ref.current = el;
      if (!el) return;
      measure.observe(el);
      return () => measure.unobserve(el);
    },
    [measure],
  );
  return (
    <div
      ref={attach}
      data-id={recipe.id}
      style={{
        padding: `${ROOM.top}px ${ROOM.side}px ${ROOM.bottom}px`,
        margin: `-${ROOM.top}px -${ROOM.side}px -${ROOM.bottom}px`,
        ...(height !== undefined && { contentVisibility: "auto", containIntrinsicHeight: `${height}px` }),
      }}
    >
      <LoadPhotos value={load}>
        <RecipeCard recipe={recipe} onOpen={onOpen} />
      </LoadPhotos>
    </div>
  );
});

/**
 * The cards laid out like a spread of index cards: in columns, each card dropped into
 * whichever column is shortest so far, so the space between cards is the same every way
 * while their tops don't line up in rows. Each card's height is measured as it renders.
 * The shortest column is judged from heights guessed before the cards are measured, so on
 * a first showing the columns can end a little unevenly.
 */
export const RecipeGrid = memo(function RecipeGrid({
  recipes,
  paused = false,
  onOpen,
}: {
  recipes: RecipeSummary[];
  /** Pauses background photo sweeping while a recipe, the editor, or the shopping list covers the grid. */
  paused?: boolean;
  onOpen: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer = 0;
    let lastCols = 0;
    const apply = (w: number) => {
      lastCols = Math.max(1, Math.floor((w + GAP) / (CARD_MIN + GAP)));
      setWidth(w);
    };
    // A width of nothing (the grid hidden) would pile every card into one column.
    // Column-count changes apply immediately; continuous pixel drags settle after 120 ms
    // so resizing the window doesn't thrash the masonry layout on every frame.
    const read = () => {
      const w = el.clientWidth;
      if (w <= 0) return;
      const nextCols = Math.max(1, Math.floor((w + GAP) / (CARD_MIN + GAP)));
      clearTimeout(timer);
      if (lastCols === 0 || nextCols !== lastCols) apply(w);
      else timer = window.setTimeout(() => apply(w), 120);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, []);
  const count = Math.max(1, Math.floor((width + GAP) / (CARD_MIN + GAP)));
  const column = Math.round((width - GAP * (count - 1)) / count);

  const near = useMemo(() => nearScreen(() => scrollParent(ref.current)), []);
  useEffect(() => () => near.stop(), [near]);
  const sweep = useMemo(() => photoSweep(), []);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  useEffect(
    () => sweep.start(recipes.length, () => pausedRef.current || document.hidden || "scrolling" in (ref.current?.dataset ?? {})),
    [sweep, recipes.length],
  );
  const { index, byId } = useMemo(
    () => ({
      index: new Map(recipes.map((r, i) => [r.id, i])),
      byId: new Map(recipes.map((r) => [r.id, r])),
    }),
    [recipes],
  );

  // While the box scrolls, cards passing under the pointer don't lift. Each lift gives the
  // card a compositing layer for a moment, and WebKitGTK can deadlock when layers come and
  // go mid-scroll (see Slot). It also spares the browser restyling cards it's sliding past.
  useEffect(() => {
    const grid = ref.current;
    const scroller = scrollParent(grid);
    if (!grid || !scroller) return;
    let settle = 0;
    const onScroll = () => {
      if (!("scrolling" in grid.dataset)) grid.dataset.scrolling = "";
      clearTimeout(settle);
      settle = window.setTimeout(() => delete grid.dataset.scrolling, 150);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      clearTimeout(settle);
    };
  }, []);

  const byIdRef = useRef(byId);
  byIdRef.current = byId;
  const columnRef = useRef(column);
  columnRef.current = column;
  // Counts measurements, so the slots take up their cards' new heights.
  const [, setMeasured] = useState(0);
  const record = useMemo(() => {
    // Once the fonts are in, every card is measured again, so it can be skipped while off
    // screen. (WebKitGTK doesn't always say when fonts finish loading, but `ready` keeps
    // its word.)
    let waiting = false;
    const afterFonts = () => {
      if (waiting) return;
      waiting = true;
      void document.fonts.ready.then(() => {
        waiting = false;
        if (ref.current) {
          record(
            Array.from(ref.current.querySelectorAll("[data-id]"), (slot) => ({
              slot,
              boxHeight: slot.getBoundingClientRect().height,
            })),
          );
        }
      });
    };
    const record = (items: Iterable<{ slot: Element; boxHeight: number }>) => {
      const sure = document.fonts.status === "loaded";
      if (!sure) afterFonts();
      let changed = false;
      for (const { slot, boxHeight } of items) {
        const recipe = byIdRef.current.get((slot as HTMLElement).dataset.id!);
        if (!recipe) continue;
        const key = sizeKey(recipe, columnRef.current);
        // Exact, not rounded: rounding would leave every card skipped off screen up to half
        // a pixel off, and the cards below would creep as the ones above came into view.
        const height = boxHeight - ROOM.top - ROOM.bottom;
        // Hidden while a recipe is open, the slot has no size to measure.
        if (height <= 0) continue;
        const known = cardHeights.get(key);
        if (known?.height !== height || known.sure !== sure) {
          cardHeights.set(key, { height, sure });
          changed = true;
        }
      }
      if (changed) setMeasured((m) => m + 1);
    };
    return record;
  }, []);
  const measure = useMemo(
    () =>
      new ResizeObserver((entries) =>
        record(
          entries.map((e) => ({
            slot: e.target,
            boxHeight: e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height + ROOM.top + ROOM.bottom,
          })),
        ),
      ),
    [record],
  );
  useEffect(() => () => measure.disconnect(), [measure]);

  // Each card's column is settled when the cards are laid out, from the heights known then
  // (or guessed), and kept while they're measured: a card moved to another column is built
  // all over again, and the handwriting arriving nudges every card's height a little.
  // A change that leaves the cards in the same order, like new tags, leaves them where they are.
  const order = useMemo(() => recipes.map((r) => r.id).join(" "), [recipes]);
  const placed = useMemo(() => {
    const cols: string[][] = Array.from({ length: count }, () => []);
    const tops = new Array<number>(count).fill(0);
    for (const recipe of recipes) {
      const i = tops.indexOf(Math.min(...tops));
      cols[i].push(recipe.id);
      tops[i] += (cardHeights.get(sizeKey(recipe, column))?.height ?? guessHeight(recipe, column)) + GAP;
    }
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order, count, column]);
  const columns = placed.map((ids) => ids.map((id) => byId.get(id)!));
  const sureHeight = (r: RecipeSummary) => {
    const known = cardHeights.get(sizeKey(r, column));
    return known?.sure ? known.height : undefined;
  };

  return (
    <div ref={ref} data-masonry className="flex items-start" style={{ gap: GAP }}>
      {/* The cards wait for the grid's width, so they're built once in the right columns
          rather than all in one column first. */}
      {width > 0 &&
        columns.map((col, i) => (
          <div key={i} className="flex min-w-0 flex-1 flex-col" style={{ gap: GAP }}>
            {col.map((r) => (
              <Slot
                key={r.id}
                recipe={r}
                index={index.get(r.id)!}
                height={sureHeight(r)}
                near={near}
                sweep={sweep}
                measure={measure}
                onOpen={onOpen}
              />
            ))}
          </div>
        ))}
    </div>
  );
});

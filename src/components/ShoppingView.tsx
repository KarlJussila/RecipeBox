import { ArrowLeft, Copy, Plus, Printer, Share, ShoppingBasket, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import type { Aisle } from "../lib/aisles";
import { byAisle, extraLines, listText, recipeLines, shoppingList, toBuy, useShoppingList, type Group, type Line } from "../lib/shoppingList";
import type { Recipe } from "../lib/types";
import { useMedia } from "../lib/useMedia";
import { RecipeImage } from "./RecipeImage";
import { IngredientText } from "./RecipeView";
import { Button, cx, GrowingTextarea, IconButton, isMac, PrintedHeading, useToast } from "./ui";

/** Crosses off its lines, or brings them back if they all are. */
function Cross({ lines, name }: { lines: Line[]; name: string }) {
  const done = lines.every((l) => l.crossed);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done ? true : lines.some((l) => l.crossed) ? "mixed" : false}
      aria-label={`Cross off ${name}`}
      onClick={() => shoppingList.cross(lines, !done)}
      className={cx(
        // Easier to hit than it looks.
        "relative mt-[3px] flex size-[18px] shrink-0 items-center justify-center rounded-full ring-[1.5px] transition-colors before:absolute before:-inset-[9px]",
        done ? "bg-leaf ring-leaf" : "ring-ink-faint/60 hover:ring-leaf",
      )}
    >
      {done && <span className="size-1.5 rounded-full bg-card" />}
    </button>
  );
}

/** Words she can click and type over. Enter or clicking away keeps the change, and Escape doesn't. */
function Words({ text, struck, onSave, children }: { text: string; struck: boolean; onSave: (text: string) => void; children: ReactNode }) {
  const [draft, setDraft] = useState<string | null>(null);
  const dropped = useRef(false);
  if (draft !== null) {
    return (
      <GrowingTextarea
        autoFocus
        value={draft}
        aria-label="Change this ingredient"
        onFocus={(e) => e.currentTarget.setSelectionRange(draft.length, draft.length)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const words = draft.replace(/\s+/g, " ").trim();
          if (!dropped.current && words !== text) onSave(words);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== "Escape") return;
          e.preventDefault();
          // Escape would close the whole page too.
          e.stopPropagation();
          dropped.current = e.key === "Escape";
          e.currentTarget.blur();
        }}
        className="-mx-1 -my-0.5 w-[calc(100%+0.5rem)] rounded-[2px] bg-field px-1 py-0.5 leading-snug text-ink ring-[1.5px] ring-leaf ring-inset focus:outline-none"
      />
    );
  }
  return (
    <button
      type="button"
      title="Click to change"
      onClick={() => {
        dropped.current = false;
        setDraft(text);
      }}
      className={cx(
        "block w-full cursor-text rounded-[2px] text-left leading-snug decoration-umber/50 decoration-dotted underline-offset-4 transition-colors duration-200 hover:underline",
        struck ? "text-ink-faint [&_strong]:text-ink-faint" : "text-ink-soft",
      )}
    >
      <span data-struck={struck || undefined} className="pen-strike">
        {children}
      </span>
    </button>
  );
}

function LineWords({ line }: { line: Line }) {
  return (
    <Words text={line.text} struck={line.crossed} onSave={(text) => shoppingList.edit(line, text)}>
      <IngredientText line={line.text} />
    </Words>
  );
}

const ROW = "flex items-start gap-3 border-b border-leaf/12 px-1 py-2 text-[16px]";

/** Every line of a recipe, with the ones crossed off struck through where they are. */
function Lines({ lines }: { lines: Line[] }) {
  return (
    <ul className="-mx-1">
      {lines.map((line) => (
        <li key={line.id} className={cx(ROW, "last:border-0")}>
          <Cross lines={[line]} name={line.text} />
          <span className="min-w-0 flex-1">
            <LineWords line={line} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Folds away once `gone`, after there's been time to see it struck. */
function Folds({ as: Tag = "div", gone, children }: { as?: "div" | "li" | "section"; gone: boolean; children: ReactNode }) {
  return (
    <Tag data-gone={gone || undefined} className="folds">
      <div className="min-h-0 overflow-hidden">{children}</div>
    </Tag>
  );
}

function GroupRow({ group }: { group: Group }) {
  const { lines } = group;
  const done = lines.every((l) => l.crossed);
  const name = group.name ?? lines[0].text;
  return (
    <Folds as="li" gone={done}>
      <div className={ROW}>
        <Cross lines={lines} name={name} />
        <div className="min-w-0 flex-1">
          {lines.length === 1 ? (
            <LineWords line={lines[0]} />
          ) : (
            <>
              <Words text={name} struck={done} onSave={(text) => shoppingList.name(group, text)}>
                <strong className="font-semibold text-ink">{name}</strong>
              </Words>
              {lines.map((line) => (
                <Folds key={line.id} gone={line.crossed && !done}>
                  <p className="pt-1 text-[14px] leading-snug text-ink-faint">{line.text}</p>
                </Folds>
              ))}
            </>
          )}
        </div>
      </div>
    </Folds>
  );
}

/** What's left to buy, by where it is in the shop. */
function Aisles({ aisles }: { aisles: { aisle: Aisle; groups: Group[] }[] }) {
  const gone = (groups: Group[]) => groups.every((g) => g.lines.every((l) => l.crossed));
  return (
    <div className="-mx-1">
      {aisles.map(({ aisle, groups }) => (
        <Folds key={aisle} as="section" gone={gone(groups)}>
          <div className="mx-1 flex items-baseline justify-between gap-3 border-b border-print-rule pb-1.5">
            <h3 className="printed-label">{aisle}</h3>
            {aisle === "Basics" && (
              <button
                type="button"
                onClick={() => shoppingList.cross(groups.flatMap((g) => g.lines), true)}
                className="text-[13.5px] font-semibold text-leaf-strong underline-offset-2 hover:underline"
              >
                I have all of these
              </button>
            )}
          </div>
          <ul className="pb-5">
            {groups.map((g) => (
              <GroupRow key={g.key} group={g} />
            ))}
          </ul>
        </Folds>
      ))}
      {aisles.every((a) => gone(a.groups)) && <p className="animate-fade-in px-1 text-[15px] text-ink-faint">{aisles.length ? "Nothing left to buy." : "Nothing on it yet."}</p>}
    </div>
  );
}

function AddExtra() {
  const [text, setText] = useState("");
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) shoppingList.addExtra(text.trim());
    setText("");
  };
  return (
    <form onSubmit={add} className="flex items-center gap-2.5">
      <Plus className="size-[18px] shrink-0 text-leaf-strong" />
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Add something else"
        placeholder="Add something else"
        className="h-9 min-w-0 flex-1 border-b border-umber/30 bg-transparent text-[16px] text-ink placeholder:text-ink-faint focus:border-leaf focus:shadow-[0_1px_0_var(--color-leaf)] focus:outline-none"
      />
    </form>
  );
}

function ListCard({ title, photo, off, onOff, children }: { title: string; photo?: ReactNode; off: string; onOff: () => void; children: ReactNode }) {
  return (
    <section className="card-stock stock-aged px-5 pt-4 pb-3 text-ink shadow-card">
      <div className="mb-1.5 flex items-center gap-3">
        {photo}
        <h2 className="min-w-0 flex-1 font-hand text-[17px] leading-normal text-hand-ink">{title}</h2>
        <IconButton label={off} onClick={onOff} className="-mr-2">
          <X className="size-4" />
        </IconButton>
      </div>
      {children}
    </section>
  );
}

/** On paper: a box to tick for each thing, and nothing she's crossed off. */
function PrintedList({ lines, recipes }: { lines: Line[]; recipes: Recipe[] }) {
  const { names } = useShoppingList();
  return (
    <div className="hidden text-black print:block">
      <h1 className="mb-5 font-serif text-[22pt] leading-tight font-semibold">Shopping list</h1>
      <div className="columns-2 gap-10">
        {toBuy(lines, names).map(({ aisle, items }) => (
          <section key={aisle} className="mb-5">
            <h2 className="printed-label break-after-avoid border-b border-black/40 pb-1">{aisle}</h2>
            <ul>
              {items.map(({ name, lines }, i) => (
                <li key={i} className="flex break-inside-avoid items-start gap-2.5 py-[5px] text-[11pt] leading-snug">
                  <span className="mt-[2px] size-[13px] shrink-0 rounded-[2px] border border-black/70" />
                  <span>
                    {name ? <strong className="font-semibold">{name}</strong> : <IngredientText line={lines[0]} />}
                    {name && lines.map((line, j) => <span key={j} className="block text-[10pt] text-black/75">{line}</span>)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {recipes.length > 0 && (
        <p className="mt-3 border-t border-black/30 pt-2.5 text-[10pt]">For {new Intl.ListFormat("en").format(recipes.map((r) => r.title))}</p>
      )}
    </div>
  );
}

const canShare = typeof navigator.share === "function";

/**
 * The shopping list: each recipe's ingredients to go through, beside what that leaves to
 * buy. Nothing here changes the recipes themselves.
 */
export function ShoppingView({
  inBox,
  refreshKey,
  sheetSlot,
  alone,
  onBack,
}: {
  /** The recipes in the box: one deleted since it was added is left out. */
  inBox: { id: string }[];
  refreshKey: number;
  /** Where the list goes, beside the recipes; without one, she switches between the two. */
  sheetSlot: HTMLElement | null;
  /** No sidebar beside the page, so the header clears the macOS window buttons. */
  alone: boolean;
  onBack: () => void;
}) {
  const toast = useToast();
  const list = useShoppingList();
  const [read, setRead] = useState<Map<string, Recipe> | null>(null);
  const [byRecipe, setByRecipe] = useState(true);
  const [scrolled, setScrolled] = useState(false);
  const twoUp = useMedia(alone ? "(min-width: 720px)" : "(min-width: 1080px)");

  const ids = list.ids.filter((id) => inBox.some((r) => r.id === id));
  const wanted = ids.join();
  useEffect(() => {
    let cancelled = false;
    void Promise.all(ids.map((id) => api.getRecipe(id))).then((all) => {
      if (!cancelled) setRead(new Map(all.flatMap((r) => (r ? [[r.id, r]] : []))));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, refreshKey]);

  const recipes = ids.flatMap((id) => read?.get(id) ?? []);
  const { cards, extras, lines, aisles } = useMemo(() => {
    const cards = recipes.map((recipe) => ({ recipe, lines: recipeLines(list, recipe) }));
    const extras = extraLines(list);
    const lines = [...cards.flatMap((c) => c.lines), ...extras];
    return { cards, extras, lines, aisles: byAisle(lines, list.names) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, read, wanted]);
  const empty = ids.length === 0 && extras.length === 0;
  const nothing = lines.every((l) => l.crossed);

  const undoable = (message: string, run: () => void) => {
    const undo = shoppingList.snapshot();
    run();
    toast({ message, tone: "info", action: { label: "Undo", run: undo } });
  };
  const print = () => api.print().catch((e) => toast({ message: `Couldn’t print: ${e}`, tone: "error" }));
  const send = async () => {
    const text = listText(lines, list.names);
    try {
      if (canShare) return await navigator.share({ title: "Shopping list", text });
    } catch (e) {
      // She closed the menu.
      if (e instanceof Error && e.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast({ message: "Copied. Paste it into a message or a note.", tone: "success" });
    } catch (e) {
      toast({ message: `Couldn’t copy the list: ${e}`, tone: "error" });
    }
  };

  // Set down in whichever column is shorter so far, by their number of lines.
  const columns: ReactNode[][] = twoUp ? [[], []] : [[]];
  const heights = columns.map(() => 0);
  const place = (size: number, card: ReactNode) => {
    const at = heights.indexOf(Math.min(...heights));
    columns[at].push(card);
    heights[at] += size + 2;
  };
  for (const { recipe, lines } of cards) {
    place(
      lines.length,
      <ListCard
        key={recipe.id}
        title={recipe.title}
        photo={<RecipeImage file={recipe.image} title={recipe.title} card className="size-12 shrink-0 rounded-[2px]" />}
        off={`Take ${recipe.title} off the list`}
        onOff={() => undoable(`Took ${recipe.title} off your shopping list`, () => shoppingList.remove(recipe.id))}
      >
        {lines.length ? <Lines lines={lines} /> : <p className="pb-2 text-[15px] text-ink-faint">No ingredients listed.</p>}
      </ListCard>,
    );
  }
  if (extras.length) {
    place(
      extras.length,
      <ListCard key="extras" title="Other things" off="Take the other things off the list" onOff={() => undoable("Took the other things off your shopping list", shoppingList.removeExtras)}>
        <Lines lines={extras} />
      </ListCard>,
    );
  }

  return (
    <div
      onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 8)}
      className="scrollbar-quiet @container relative h-full overflow-y-auto print:h-auto print:overflow-visible"
    >
      <header
        data-tauri-drag-region
        className={cx(
          "no-print sticky top-0 z-10 flex h-16 items-center gap-2 px-8 transition-colors duration-200",
          isMac && "pt-2",
          isMac && alone && "pl-24",
          scrolled && "paper-sheet border-b border-(--sheet-border) [--sheet-size:100cqw_100vh]",
        )}
      >
        <Button variant="ghost" icon={<ArrowLeft className="size-[18px]" />} onClick={onBack} className="-ml-3">
          All recipes
        </Button>
        <div className="flex-1" data-tauri-drag-region />
        {!empty && (
          <>
            <Button variant="ghost" onClick={() => undoable("Cleared your shopping list", shoppingList.clear)}>
              Clear list
            </Button>
            <Button icon={canShare ? <Share className="size-4" /> : <Copy className="size-4" />} onClick={send} disabled={nothing}>
              {canShare ? "Share" : "Copy"}
            </Button>
            <Button variant="primary" icon={<Printer className="size-4" />} onClick={print} disabled={nothing}>
              Print
            </Button>
          </>
        )}
      </header>

      <div className="no-print mx-auto max-w-[72rem] px-8 pt-2 pb-14">
        <h1 className="font-serif text-[38px] leading-[1.1] font-semibold tracking-tight text-ink">Shopping list</h1>
        {empty ? (
          <div className="flex animate-fade-in flex-col items-center gap-5 px-6 py-24 text-center">
            <ShoppingBasket className="size-12 text-leaf" strokeWidth={1.4} />
            <p className="max-w-sm text-[17px] leading-relaxed text-ink-soft">
              Point at a recipe in your box and click its basket. Its ingredients will be here to go through.
            </p>
            <Button onClick={onBack}>Choose recipes</Button>
          </div>
        ) : (
          <>
            <p className="mt-2 text-[16px] text-ink-soft">Cross off what you already have. Click any ingredient to change it.</p>
            {alone && (
              <div role="radiogroup" aria-label="Show the list" className="mt-5 inline-flex gap-1 rounded bg-umber/8 p-1">
                {[true, false].map((v) => (
                  <button
                    key={String(v)}
                    type="button"
                    role="radio"
                    aria-checked={byRecipe === v}
                    onClick={() => setByRecipe(v)}
                    className={cx(
                      "h-9 rounded-[3px] px-5 text-[15px] transition-colors",
                      byRecipe === v ? "animate-settle bg-card font-semibold text-ink shadow-[0_1px_2px_rgb(60_40_20/0.18)]" : "text-ink-soft hover:text-ink",
                    )}
                  >
                    {v ? "By recipe" : "By aisle"}
                  </button>
                ))}
              </div>
            )}
            {read && (byRecipe || !alone) && (
              <div className="mt-6 flex animate-fade-in items-start gap-6">
                {columns.map((cards, i) => (
                  <div key={i} className="flex min-w-0 flex-1 flex-col gap-6">
                    {cards}
                  </div>
                ))}
              </div>
            )}
            {read && alone && !byRecipe && (
              <div className="card-stock stock-aged mt-6 max-w-2xl animate-fade-in px-8 pt-7 pb-6 text-ink shadow-card">
                <Aisles aisles={aisles} />
                <AddExtra />
              </div>
            )}
          </>
        )}
      </div>

      {sheetSlot &&
        createPortal(
          <div className="card-stock stock-aged flex max-h-full min-h-0 animate-fade-in flex-col text-ink shadow-card">
            <div className="scrollbar-quiet min-h-0 overflow-y-auto px-7 pt-7 pb-3">
              <PrintedHeading className="mb-5">To buy</PrintedHeading>
              {read && <Aisles aisles={aisles} />}
            </div>
            <div className="mx-7 border-t border-print-rule pt-2 pb-6">
              <AddExtra />
            </div>
          </div>,
          sheetSlot,
        )}
      <PrintedList lines={lines} recipes={recipes} />
    </div>
  );
}

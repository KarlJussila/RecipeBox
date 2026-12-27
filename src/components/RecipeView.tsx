import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowLeft, ChefHat, ChevronDown, ExternalLink, FileOutput, FileSearch, Pencil, Printer, ShoppingBasket, Trash2 } from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { bucketSections } from "../lib/buckets";
import { formatMinutes } from "../lib/extract/duration";
import { splitAmount } from "../lib/ingredients";
import { lineKeys, openRecipes } from "../lib/openRecipes";
import { shoppingList, useOnShoppingList } from "../lib/shoppingList";
import type { Tag } from "../lib/tags";
import type { Recipe, Section } from "../lib/types";
const CookingMode = lazy(() => import("./CookingMode").then((m) => ({ default: m.CookingMode })));
import { OpenRecipesList, type OpenRecipesProps } from "./OpenRecipesList";
import { RecipeImage } from "./RecipeImage";
import { TagEditor } from "./TagEditor";
import { Button, cx, Dialog, IconButton, isMac, PrintedHeading, useToast } from "./ui";

export function IngredientText({ line }: { line: string }) {
  const [amount, rest] = splitAmount(line);
  return (
    <>
      {amount && <strong className="font-semibold text-ink transition-colors duration-200">{amount}</strong>}
      {rest}
    </>
  );
}

function Description({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 300;
  return (
    <div className="selectable">
      <p className={cx("text-[17px] leading-relaxed whitespace-pre-line text-ink-soft", long && !expanded && "line-clamp-4")}>{text}</p>
      {long && (
        <button type="button" onClick={() => setExpanded(!expanded)} className="no-print mt-1 text-sm font-semibold text-leaf hover:underline">
          {expanded ? "Show less" : "Read more"}
        </button>
      )}
    </div>
  );
}

export type Checked = { has: (key: string) => boolean; toggle: (key: string) => void };

/** The list she checks off as she gathers things, crossed off the same way wherever it shows. */
function IngredientList({ sections, checked, small }: { sections: Section[]; checked: Checked; small?: boolean }) {
  if (sections.length === 0) return <p className="text-ink-faint">No ingredients listed.</p>;
  const keys = lineKeys(sections);
  return (
    <div className="space-y-5">
      {sections.map((section, si) => (
        // On paper a long list may run onto the next page, between items, never under a group's label.
        <div key={si}>
          {section.heading && (
            <PrintedHeading as="p" faint className={cx("mb-1.5 break-after-avoid", small ? "pt-4" : "pt-[22px]")}>
              {section.heading}
            </PrintedHeading>
          )}
          <ul className="divide-y divide-leaf/12 print:divide-black/15">
            {section.items.map((item, i) => {
              const key = keys[si][i];
              const done = checked.has(key);
              return (
                <li key={key} className="break-inside-avoid">
                  {/* `relative` holds the hidden checkbox on its own line; it would otherwise stretch the sidebar. */}
                  <label className={cx("group relative flex cursor-pointer items-start gap-3 print:py-1.5", small ? "py-2" : "py-2.5")}>
                    <input type="checkbox" checked={done} onChange={() => checked.toggle(key)} className="peer sr-only" />
                    <span
                      aria-hidden
                      className={cx(
                        "no-print flex size-[18px] shrink-0 items-center justify-center rounded-full ring-[1.5px] transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-leaf",
                        small ? "mt-[2px]" : "mt-[3px]",
                        done ? "bg-leaf ring-leaf" : "ring-ink-faint/60 group-hover:ring-leaf",
                      )}
                    >
                      {done && <span className="size-1.5 rounded-full bg-card" />}
                    </span>
                    <span
                      className={cx(
                        "selectable leading-snug transition-colors duration-200 print:text-[11pt] print:text-ink",
                        small ? "text-[16px]" : "text-[17px]",
                        done ? "text-ink-faint [&_strong]:text-ink-faint" : "text-ink-soft",
                      )}
                    >
                      {/* Crossed off with a pen, the line drawn along the text as it wraps. */}
                      <span data-struck={done || undefined} className="pen-strike">
                        <IngredientText line={item} />
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function IngredientsHeading({ servings }: { servings: string | null }) {
  return (
    <div className="mb-4 text-center">
      <PrintedHeading>
        Ingredients
      </PrintedHeading>
      {servings && <p className="mt-1 text-sm text-ink-faint">Serves {servings}</p>}
    </div>
  );
}

/**
 * The ingredients on their own sheet of the same old stock as the card, laid on the tin
 * beside it so they stay in view while she works down the steps. It scrolls on its own
 * when the list is long.
 */
function IngredientsSheet({ sections, servings, checked }: { sections: Section[]; servings: string | null; checked: Checked }) {
  return (
    <div className="card-stock stock-aged flex max-h-full min-h-0 animate-fade-in flex-col text-ink shadow-card">
      <div className="scrollbar-quiet min-h-0 overflow-y-auto px-7 pt-7 pb-8">
        <IngredientsHeading servings={servings} />
        <IngredientList sections={sections} checked={checked} small />
      </div>
    </div>
  );
}

/** A step, with any list under it, like what "Sift together:" sifts, set like the ingredients. */
function StepText({ step }: { step: string }) {
  const [text, ...list] = step.split("\n");
  return (
    <span className="selectable pt-1 text-[18px] leading-[1.65] text-ink print:pt-0.5 print:text-[11pt] print:leading-normal">
      {text}
      {list.length > 0 && (
        <span className="mt-2.5 mb-1 block space-y-1.5 border-l-2 border-leaf/25 pl-4 text-[17px] leading-snug text-ink-soft print:mt-1 print:space-y-0.5 print:border-black/20 print:pl-3 print:text-[11pt]">
          {list.map((line, i) => (
            <span key={i} className="block">
              <IngredientText line={line} />
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

function StepHeading({ children }: { children: string }) {
  return <h3 className="mb-3 font-serif text-[22px] leading-snug font-semibold tracking-tight text-ink">{children}</h3>;
}

/**
 * The steps, numbered afresh under each heading the way a cookbook numbers a crust and its
 * filling. A recipe done in one step, like one told in a paragraph, isn't numbered at all.
 * `current` counts steps across the whole recipe, the same count cooking mode keeps.
 */
function Steps({ sections, current, onSelect }: { sections: Section[]; current: number | null; onSelect: (step: number | null) => void }) {
  let flat = -1;
  const numbered = sections.reduce((n, s) => n + s.items.length, 0) > 1;
  return (
    <div>
      <PrintedHeading className="mb-7 print:mb-3">
        Directions
      </PrintedHeading>
      {sections.length === 0 && <p className="text-ink-faint">No steps listed.</p>}
      <div className="space-y-8 print:space-y-5">
        {sections.map((section, si) => (
          <div key={si}>
            {section.heading && <StepHeading>{section.heading}</StepHeading>}
            <ol className="space-y-1.5">
              {section.items.map((step, i) => {
                flat += 1;
                const at = flat;
                const key = `${si}-${i}`;
                const active = current === at;
                return (
                  // In print, each step is its own formatting context: it sits beside the
                  // floated ingredients at the width left over, or takes the full width
                  // below them. WebKit only does that for a block with auto width and no
                  // negative margins, so the highlight's bleed lives on the button inside.
                  <li key={key} className="print-break-avoid flow-root">
                    <button
                      type="button"
                      onClick={() => onSelect(active ? null : at)}
                      aria-pressed={active}
                      className={cx(
                        "grid w-[calc(100%+2.5rem)] max-w-[52.5rem] gap-3 rounded px-5 py-4 text-left transition-colors duration-200 print:mx-0 print:w-full print:gap-2 print:p-0 print:py-1",
                        // A list hangs from the left edge under its numbers; a lone paragraph
                        // sits centered under the heading, as a paragraph on a page would.
                        numbered ? "-mx-5 grid-cols-[3rem_minmax(0,1fr)] print:grid-cols-[2rem_minmax(0,1fr)]" : "mx-[max(-1.25rem,calc((100%_-_52.5rem)/2))]",
                        active ? "bg-umber/9" : "hover:bg-umber/5",
                      )}
                    >
                      {numbered && (
                        <span className="font-serif text-[40px] leading-[0.9] font-medium text-leaf italic tabular-nums print:text-[22pt]">{i + 1}</span>
                      )}
                      <StepText step={step} />
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
    </div>
  );
}


/** The recipe's own tips and make-ahead advice: worth reading, but not steps. */
function Tips({ sections }: { sections: Section[] }) {
  if (sections.length === 0) return null;
  return (
    <div className="mt-14 print:mt-6">
      <PrintedHeading className="mb-7 print:mb-3">Notes</PrintedHeading>
      <div className="space-y-8 print:space-y-5">
        {sections.map((section, si) => (
          <div key={si}>
            {/* A site's own "Notes" label would only repeat the heading. */}
            {section.heading && section.heading.trim().toLowerCase() !== "notes" && <StepHeading>{section.heading}</StepHeading>}
            <ul className="space-y-3">
              {section.items.map((tip, i) => (
                <li key={i} className="selectable print-break-avoid flow-root max-w-[50rem] text-[17px] leading-[1.65] text-ink-soft print:text-[11pt] print:leading-normal">
                  {tip}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function Notes({ recipe, onSave }: { recipe: Recipe; onSave: (notes: string) => void }) {
  const [text, setText] = useState(recipe.notes);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setText(recipe.notes), [recipe.id, recipe.notes]);
  // Grow with the content so notes never scroll inside a tiny box.
  useEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 2}px`;
    }
  }, [text]);

  return (
    // Her own notes: a slip tucked in with the card, in her hand. It straightens while she writes.
    <section className="print-break-avoid mx-auto mt-16 max-w-2xl -rotate-[0.6deg] rounded-[1px] bg-slip px-8 pt-6 pb-7 shadow-photo transition-[rotate,translate] duration-300 ease-paper focus-within:-translate-y-0.5 focus-within:rotate-0 print:mt-8 print:max-w-none print:rotate-0 print:p-0">
      <h2 className="font-hand text-[17px] text-hand-ink">Kitchen notes</h2>
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== recipe.notes && onSave(text)}
        placeholder="What you changed, what you’d do next time, who loved it…"
        rows={3}
        className="mt-2 w-full resize-none bg-transparent font-hand text-[18px] leading-[1.9] text-hand-ink placeholder:text-hand-ink/40 focus:outline-none"
      />
    </section>
  );
}

/** The recipes she has open, behind a button for when there's no sidebar to list them in. */
function OpenRecipesMenu(props: OpenRecipesProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      ref.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <Button variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
        Open recipes
        <ChevronDown className={cx("size-4 transition-transform duration-200", open && "rotate-180")} />
      </Button>
      {open && (
        <div className="card-stock absolute top-full left-0 mt-1 flex max-h-[60vh] w-80 animate-fade-in flex-col px-3 pt-4 pb-3 shadow-card-lift">
          <OpenRecipesList {...props} on="card" menu />
        </div>
      )}
    </div>
  );
}

export function RecipeView({
  id,
  initial,
  refreshKey,
  allTags,
  tagging,
  onChooseTags,
  sheetSlot,
  alone,
  openList,
  cooking,
  onCooking,
  onBack,
  onEdit,
  onExport,
  onShopping,
  onDeleted,
  onChanged,
}: {
  id: string;
  /** The recipe, when it's already been read, so the page can draw at once. */
  initial?: Recipe | null;
  refreshKey: number;
  allTags: Tag[];
  /** True while the AI is choosing tags for this recipe. */
  tagging: boolean;
  /** Has the AI choose tags for this recipe; absent when AI is off. */
  onChooseTags?: () => void;
  /** Where the ingredients sheet goes, beside the card; without one they stay on the card. */
  sheetSlot: HTMLElement | null;
  /** No sidebar beside the page: the ingredients go on the card, and the header clears the macOS window buttons. */
  alone: boolean;
  /** The recipes she has open, when there are others to go to. */
  openList: OpenRecipesProps | null;
  cooking: boolean;
  onCooking: (cooking: boolean) => void;
  onBack: () => void;
  /** Opens the editor, on the page the recipe came from when `page` is set. */
  onEdit: () => void;
  onExport: (recipe: Recipe) => void;
  /** Goes to the shopping list. */
  onShopping: () => void;
  onDeleted: () => void;
  onChanged: () => void;
}) {
  const [recipe, setRecipe] = useState<Recipe | null | undefined>(initial?.id === id ? initial : undefined);
  const listed = useOnShoppingList(id);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const print = () => api.print().catch((e) => toast({ message: `Couldn’t print: ${e}`, tone: "error" }));
  // Lifted here so the sheet, the card's copy, and the printout agree.
  const [checkedKeys, setCheckedKeys] = useState(() => new Set(openRecipes.place(id).checked));
  useEffect(() => openRecipes.keepPlace(id, { checked: [...checkedKeys] }), [id, checkedKeys]);
  const checked: Checked = {
    has: (key) => checkedKeys.has(key),
    toggle: (key) =>
      setCheckedKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
  };
  // The step she's on, across the whole recipe, kept with the page and cooking mode alike.
  const [stepKey, setStepKey] = useState(() => openRecipes.place(id).step);
  useEffect(() => openRecipes.keepPlace(id, { step: stepKey }), [id, stepKey]);
  // Come to from another recipe's cooking mode, this one's is already up.
  const [cameCooking] = useState(cooking);

  useEffect(() => {
    let cancelled = false;
    api.getRecipe(id).then((r) => !cancelled && setRecipe(r));
    return () => {
      cancelled = true;
    };
  }, [id, refreshKey]);

  const ready = Boolean(recipe);
  useLayoutEffect(() => {
    if (ready) scrollRef.current?.scrollTo(0, openRecipes.place(id).scroll);
  }, [id, ready]);

  useEffect(() => {
    const root = scrollRef.current;
    const sentinel = topSentinelRef.current;
    if (!root || !sentinel) return;
    const observer = new IntersectionObserver((entries) => setScrolled(!entries.at(-1)!.isIntersecting), { root });
    observer.observe(sentinel);
    let timer = 0;
    let lastScroll = root.scrollTop;
    const flush = () => {
      if (!timer) return;
      clearTimeout(timer);
      timer = 0;
      openRecipes.keepPlace(id, { scroll: lastScroll });
    };
    const onScroll = () => {
      lastScroll = root.scrollTop;
      clearTimeout(timer);
      timer = window.setTimeout(flush, 250);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      root.removeEventListener("scroll", onScroll);
      flush();
    };
  }, [id, ready]);

  const ingredients = useMemo(() => (recipe ? bucketSections(recipe.ingredients) : []), [recipe?.ingredients]);
  const steps = useMemo(() => (recipe ? bucketSections(recipe.instructions, true) : []), [recipe?.instructions]);
  const tips = useMemo(() => (recipe ? bucketSections(recipe.tips) : []), [recipe?.tips]);
  const stepKeys = useMemo(() => lineKeys(steps).flat(), [steps]);

  if (recipe === undefined) return null;
  if (recipe === null) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-ink-soft">
        <p>This recipe no longer exists.</p>
        <Button onClick={onBack}>Back to recipes</Button>
      </div>
    );
  }

  const save = async (patch: Partial<Recipe>) => {
    const saved = await api.saveRecipe({ ...recipe, ...patch });
    setRecipe(saved);
    onChanged();
  };
  const setTags = async (tags: string[], categories?: Record<string, string>) => {
    setRecipe({ ...recipe, tags, needsTags: false });
    await api.setRecipeTags(recipe.id, tags, categories);
    onChanged();
  };
  const toggleListed = () => {
    if (listed) return shoppingList.remove(id);
    shoppingList.add([id]);
    toast({ message: "Added to your shopping list", tone: "success", action: { label: "See the list", run: onShopping } });
  };

  const stats = [
    recipe.prepMinutes !== null && { label: "Prep", value: formatMinutes(recipe.prepMinutes) },
    recipe.cookMinutes !== null && { label: "Cook", value: formatMinutes(recipe.cookMinutes) },
    recipe.totalMinutes !== null && { label: "Total", value: formatMinutes(recipe.totalMinutes) },
    recipe.servings && { label: "Serves", value: recipe.servings },
  ].filter((s): s is { label: string; value: string } => Boolean(s));
  const kitchen = [recipe.sourceName, recipe.author && (recipe.sourceName ? `by ${recipe.author}` : recipe.author)].filter(Boolean).join(", ");

  const hasSteps = stepKeys.length > 0;
  const stepAt = stepKey === null ? -1 : stepKeys.indexOf(stepKey);
  const currentStep = stepAt < 0 ? null : stepAt;
  const setCurrentStep = (step: number | null) => setStepKey(step === null ? null : stepKeys[step]);
  const startCooking = () => {
    setCurrentStep(currentStep ?? 0);
    onCooking(true);
  };

  return (
    <>
      <div
        ref={scrollRef}
        className="scrollbar-quiet @container relative h-full overflow-y-auto print:h-auto print:overflow-visible"
      >
        <div ref={topSentinelRef} aria-hidden className="pointer-events-none h-2 -mb-2" />
        <header
          data-tauri-drag-region
          className={cx(
            "no-print sticky top-0 z-10 flex items-center gap-1 px-8 transition-colors duration-200",
            isMac ? "h-16 pt-2" : "h-16",
            isMac && alone && "pl-24",
            // Cut from the same sheet as the page, so it doesn't show as a strip.
            scrolled && "paper-sheet border-b border-(--sheet-border) [--sheet-size:100cqw_100vh]",
          )}
        >
          <Button variant="ghost" icon={<ArrowLeft className="size-[18px]" />} onClick={onBack} className="-ml-3">
            All recipes
          </Button>
          {alone && openList && <OpenRecipesMenu {...openList} />}
          <div className="flex-1" data-tauri-drag-region />
          <IconButton label={listed ? "Take off the shopping list" : "Add to shopping list"} active={listed} aria-pressed={listed} onClick={toggleListed}>
            <ShoppingBasket className="size-5" />
          </IconButton>
          <IconButton label="Print" onClick={print}>
            <Printer className="size-5" />
          </IconButton>
          <IconButton label="Export to a file" onClick={() => onExport(recipe)}>
            <FileOutput className="size-5" />
          </IconButton>
          <IconButton label="Delete recipe" onClick={() => setConfirmDelete(true)}>
            <Trash2 className="size-5" />
          </IconButton>
          <Button icon={<Pencil className="size-4" />} onClick={onEdit} className="ml-2">
            Edit
          </Button>
        </header>

        {/* The card pulled out of the box: one older card holding the whole recipe. */}
        <div className="px-6 pt-2 pb-14 @3xl:px-8 print:p-0">
          <article
            data-turn="card"
            className="card-stock stock-aged mx-auto max-w-[68rem] animate-fade-in px-9 pt-12 pb-16 shadow-card @3xl:px-14 print:bg-none print:p-0 print:shadow-none"
          >
            {kitchen && (
              // Filled in by hand on the card's printed line, which runs as long as the name needs,
              // across the card above the photo's column.
              <p className="mb-[22px] flex w-fit max-w-full min-w-[min(100%,26rem)] items-baseline gap-3 border-b border-print-rule pb-0.5">
                <span className="printed-label shrink-0 text-[11px]">From the kitchen of</span>
                <span title={kitchen} className="selectable truncate font-hand text-[21px] text-hand-ink">
                  {kitchen}
                </span>
              </p>
            )}
            <section className="grid items-center gap-14 @5xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] print:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] print:gap-8">
              <div className="min-w-0">
                <h1 className="selectable font-hand text-[42px] leading-[1.5] text-balance text-hand-ink print:text-[26pt]">{recipe.title}</h1>
                {recipe.description && (
                  <div className="mt-6">
                    <Description text={recipe.description} />
                  </div>
                )}
                {stats.length > 0 && (
                  <dl
                    className={cx(
                      // A ruled line across the card.
                      "mt-8 grid gap-y-4 border-y border-umber/18 py-4",
                      stats.length > 3 ? "grid-cols-2 [&>*:nth-child(odd)]:border-l-0 [&>*:nth-child(odd)]:pl-0" : "auto-cols-fr grid-flow-col [&>*:first-child]:border-l-0 [&>*:first-child]:pl-0",
                    )}
                  >
                    {stats.map((s) => (
                      <div key={s.label} className="min-w-0 border-l border-umber/14 px-5">
                        <dt className="printed-label after:content-[':']">{s.label}</dt>
                        <dd className="mt-1 font-serif text-xl leading-tight font-semibold text-ink tabular-nums">{s.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <div className="no-print mt-8 flex flex-wrap items-center gap-4">
                  {hasSteps && (
                    <Button variant="primary" size="lg" icon={<ChefHat className="size-5" />} onClick={startCooking}>
                      Start cooking
                    </Button>
                  )}
                  <Button size="lg" icon={<ShoppingBasket className="size-5" />} onClick={toggleListed} aria-pressed={listed} className={cx(listed && "bg-leaf/12 text-leaf-strong")}>
                    {listed ? "On your shopping list" : "Add to shopping list"}
                  </Button>
                </div>
              </div>

              {/* The photo, a print tucked in with the card: crisp white, just not a light source. */}
              <figure className="mx-auto w-full max-w-md rotate-[1.4deg] rounded-[3px] bg-photo p-3 shadow-photo transition-[rotate] duration-500 ease-paper hover:rotate-0 @5xl:max-w-none print:max-w-none print:rotate-0 print:p-0">
                <div data-turn="photo" className="overflow-hidden rounded-[2px]">
                  <RecipeImage file={recipe.image} title={recipe.title} className="aspect-[4/3] w-full" />
                </div>
              </figure>
            </section>

            <TagEditor tags={recipe.tags} allTags={allTags} onChange={setTags} busy={tagging} onAskAi={onChooseTags} />

            {sheetSlot &&
              createPortal(<IngredientsSheet sections={ingredients} servings={recipe.servings} checked={checked} />, sheetSlot)}

            {/* On the card when the window's too narrow for the sheet, and always on paper:
                the steps sit beside the list there, then take the full width below it. */}
            <section className="flow-root print:mt-10">
              <div className={cx("mb-12 print:float-left print:mr-8 print:mb-4 print:w-[38%]", !alone && "hidden print:block")}>
                <IngredientsHeading servings={recipe.servings} />
                <IngredientList sections={ingredients} checked={checked} />
              </div>
              <Steps sections={steps} current={currentStep} onSelect={setCurrentStep} />
              <Tips sections={tips} />
            </section>

            <div className={cx(!recipe.notes.trim() && "print:hidden")}>
              <Notes recipe={recipe} onSave={(notes) => save({ notes })} />
            </div>

            {recipe.unused && (
              <div className="no-print mx-auto mt-16 flex max-w-xl flex-col items-center gap-3 border-y border-print-rule px-6 py-[22px] text-center">
                <p className="text-[16px] leading-relaxed text-ink-soft">
                  Recipe Box read this recipe from its web page and left a few of its lines out. If a step or ingredient is
                  missing or in the wrong place, you can fix it.
                </p>
                <Button icon={<FileSearch className="size-4" />} onClick={onEdit}>
                  Fix the recipe
                </Button>
              </div>
            )}

            {recipe.sourceUrl && (
              <p className={cx("no-print text-center text-[15px]", recipe.unused ? "mt-8" : "mt-16")}>
                <button
                  type="button"
                  onClick={() => openUrl(recipe.sourceUrl!)}
                  className="inline-flex items-center gap-1.5 font-semibold text-leaf hover:underline"
                >
                  See the original{recipe.sourceName ? ` on ${recipe.sourceName}` : ""}
                  <ExternalLink className="size-3.5" />
                </button>
              </p>
            )}
          </article>
        </div>

        <Dialog
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          title="Delete this recipe?"
          footer={
            <>
              <Button onClick={() => setConfirmDelete(false)}>Keep it</Button>
              <Button
                variant="danger"
                onClick={async () => {
                  await api.deleteRecipe(recipe.id);
                  setConfirmDelete(false);
                  onDeleted();
                }}
              >
                Delete
              </Button>
            </>
          }
        >
          <p className="text-[16px] leading-relaxed text-ink-soft">
            “{recipe.title}” will be removed from your recipe box, along with your notes. You can always save it again
            from the original website.
          </p>
        </Dialog>
      </div>

      {/* Outside the scroller: older WebKit, still on some Macs, places what's `fixed` inside a
          size container against that container rather than the window. */}
      {cooking && hasSteps && (
        <Suspense fallback={null}>
          <CookingMode
            recipe={recipe}
            checked={checked}
            step={currentStep ?? 0}
            onStep={setCurrentStep}
            onClose={() => onCooking(false)}
            openList={openList}
            still={cameCooking}
          />
        </Suspense>
      )}
    </>
  );
}

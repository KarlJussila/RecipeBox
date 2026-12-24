// Reading a recipe from a page without structured recipe data.
//
// The model reads the page from a file, page.md, and sorts the first recipe on it into
// the categories Recipe Box keeps a recipe in: its ingredients, steps, notes, and
// description, with every other line left unused. It sorts by line numbers, so what's
// kept is the page's own text. Each `set_category` replaces a category's lines with
// the lines given, taking them out of any other category, so a mistake is fixed by
// setting the category again. A line can be both an ingredient and a step, for a step
// with its ingredients listed under it. `add_ingredient` copies an ingredient written
// in a sentence, and `check_category` shows a category's lines. The job ends when the
// model's turn does.
// A call that can't be used is sent back to fix, but never the same name or words twice:
// a model that sends them again means them, and they're kept as given.
//
// The model reads its instructions from .opencode/agent/recipebox-reader.md, its tools
// from .opencode/plugin/recipebox.ts, and the messages from .opencode/messages/reader.md.

import { runJob, tool } from "./llm";
import { reader as say } from "./messages";
import { PageLines, flat, type Match } from "./page-lines";
import type { ReadablePage } from "./extract/page";
import { servingsFrom } from "./extract/text";
import { layOut } from "./layout";
import type { RecipeDraft } from "./types";

type PageRecipe = Pick<
  RecipeDraft,
  "title" | "description" | "servings" | "prepMinutes" | "cookMinutes" | "totalMinutes" | "ingredients" | "instructions" | "tips" | "unused"
>;

/** Where each part of the recipe came from on the page, by line index. */
export interface Reading {
  recipe: PageRecipe;
  lines: string[];
  /** Ingredient lines, and lines that only contain an ingredient inside a sentence. */
  ingredientLines: number[];
  ingredientParts: number[];
  stepLines: number[];
  tipLines: number[];
  descriptionLines: number[];
}

/** The categories a line can be put in; a line in none of them is unused. */
const CATEGORIES = ["ingredients", "steps", "notes", "description"] as const;
type Part = (typeof CATEGORIES)[number];
/** The categories a line can be in at once. */
const SHARED: Part[] = ["ingredients", "steps"];
type Quote = { line: number; text: string };
interface Details {
  name?: string;
  servings?: string | null;
  prepMinutes?: number | null;
  cookMinutes?: number | null;
  totalMinutes?: number | null;
}

/** How alike a model's words must be to the page's to be taken as a slip in copying them, unless only one letter is off. */
const NEAR = 0.85;
/** How many of a line's words a reply shows. */
const SHOWN_WORDS = 8;

/** A line that's no part of the recipe's ingredients or steps, though it sits among them: a yield, servings, or a link. */
const aside = (line: string) => /^(?:yield|makes|serves|servings?|serving size)\b|^<?https?:\/\/\S+>?$/.test(flat(line));
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "dozen"];
/** The whole numbers in some text, in figures or words up to twelve, as figures; "a dozen" is 12. */
const numbersIn = (text: string) =>
  [...text.toLowerCase().matchAll(/\d+|[a-z]+/g)].flatMap(([word]) => {
    if (/^\d+$/.test(word)) return [String(Number(word))];
    const n = NUMBER_WORDS.indexOf(word);
    return n < 0 ? [] : [String(n === 13 ? 12 : n)];
  });

/** Words that can stand around a number of servings without making it anything else. */
const SERVING_WORDS = /\b(?:serves|servings?|portions?|people|persons?|adults|a family of|family of|about|approximately|around|up to|large|small|generous|for)\b/g;
/**
 * The servings a model gave as just a number or a range ("Serves 8" is "8", "six to 8 people"
 * is "6-8"). It's null when the model says there are none, and undefined for anything else, like
 * the size of a pie.
 */
export function servingsGiven(given: unknown): string | null | undefined {
  // Some models send a list, or put quotes around the words.
  const text = String(given ?? "").trim().replace(/^\[?"(.*)"\]?$/, "$1").toLowerCase();
  if (!text || /^(?:none|null|not|n\/a|unknown|unspecified)\b/.test(text)) return null;
  const rest = text
    .replace(/^(?:makes|yields?)\b(?=.*\b(?:servings?|portions?|people)\b)/, "")
    .replace(/[a-z]+/g, (word) => (NUMBER_WORDS.includes(word) ? numbersIn(word)[0] : word))
    .replace(SERVING_WORDS, " ")
    .replace(/^[\s:]+|[\s:.]+$/g, "");
  const [, from, to] = rest.match(/^([1-9]\d*)(?:\s*(?:-|–|—|to|or)\s*([1-9]\d*))?$/) ?? [];
  if (!from) return undefined;
  return to ? `${from}-${to}` : from;
}

/** Line indexes as a reply shows them, by number in page.md: "11–13, 15". */
const numbers = (indexes: number[]) => {
  const runs: [number, number][] = [];
  for (const i of [...indexes].sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && i === last[1] + 1) last[1] = i;
    else runs.push([i, i]);
  }
  return runs.map(([a, b]) => (a === b ? `${a + 1}` : `${a + 1}–${b + 1}`)).join(", ");
};

/** Reads the first recipe on a page, or returns null when the page has none. */
export async function readPage(
  model: string,
  pageText: string,
  title: string | null,
  url: string | null,
  /** links: each line's link texts, as readablePage finds them. */
  { links = [] as string[][] } = {},
): Promise<Reading | null> {
  const page = new PageLines(pageText.split("\n").filter((line) => line.trim()));
  const titlePage = new PageLines(title ? [title] : []);
  const { lines } = page;
  // The model reads the page from page.md, where line n is lines[n - 1], and sorts by line numbers.
  const file = lines.join("\n") + "\n";
  const about = [title && `Page title: ${title}`, url && `URL: ${url}`].filter(Boolean).join("\n");

  /** Which categories each sorted line is in: one, or both the ingredients and the steps. */
  const owner = new Map<number, Set<Part>>();
  let quotes: Quote[] = [];
  const details: Details = {};
  /** Names and quoted words sent back or corrected once, as flat text, so a second try is kept as given. */
  const insisted = new Set<string>();

  const inPart = (part: Part) => [...owner].filter(([, parts]) => parts.has(part)).map(([i]) => i);
  const isIn = (i: number, part: Part) => owner.get(i)?.has(part) ?? false;
  const takeOut = (i: number, part: Part) => {
    owner.get(i)?.delete(part);
    if (owner.get(i)?.size === 0) owner.delete(i);
  };
  /** The categories a line put in `part` comes out of: every other one, but an ingredient can stay a step, and a step an ingredient. */
  const others = (i: number, part: Part) =>
    [...(owner.get(i) ?? [])].filter((p) => p !== part && !(SHARED.includes(p) && SHARED.includes(part)));
  const firstIngredient = () => Math.min(...inPart("ingredients"));

  const mostlyName = (i: number) => flat(lines[i]).length <= flat(details.name ?? "").length + 20;
  /**
   * The line the recipe's name is on: of the lines that are mostly the name, the last one before
   * the recipe's first sorted line, or the first one when nothing is sorted yet.
   */
  const nameLine = () => {
    if (!details.name) return null;
    const all = page.mentions(details.name);
    const short = all.filter(mostlyName);
    const mentions = short.length > 0 ? short : all;
    if (owner.size === 0) return mentions[0] ?? null;
    const first = Math.min(...owner.keys());
    return mentions.filter((i) => i <= first).at(-1) ?? mentions[0] ?? null;
  };
  const hashHeading = (i: number) => /^#{1,6}\s/.test(lines[i].trim());
  /**
   * Whether a line put in a part is kept as a heading over the lines after it. A step or note
   * that reads as a bold or labeled line, like a bold first step, is a heading only inside a
   * run of its part's lines, not at either end of one, unless it only names the part.
   */
  const heads = (i: number, part: Part) => {
    const text = page.heading(i);
    if (text === null) return false;
    // A heading that only names the part, like "**Preparation**", is never a step or note.
    if (text === "" || part === "ingredients" || part === "description" || hashHeading(i)) return true;
    // In steps and notes, a plain line ending in a colon, like "Sift together:", is a step or note.
    if (!/^(\*\*|__)/.test(lines[i].trim())) return false;
    return isIn(i - 1, part) && isIn(i + 1, part);
  };

  /** Where each part's items are, from the categories, as layOut and the eval take them. The name's line is in none, unless it's a paragraph that mentions the name. */
  const build = () => {
    const titleLine = nameLine();
    const items = (part: Part) =>
      inPart(part).filter((i) => !(i === titleLine && mostlyName(i)) && !heads(i, part)).sort((a, b) => a - b);
    const ingredientLines = items("ingredients");
    const stepLines = items("steps");
    const tipLines = items("notes");
    const descriptionLines = items("description");
    const kept = quotes.filter((q) => !ingredientLines.includes(q.line));
    const layout = layOut({ lines, ingredientLines, stepLines, tipLines, descriptionLines, titleLine, quotes: kept });
    return { layout, ingredientLines, stepLines, tipLines, descriptionLines, titleLine, quotes: kept };
  };

  const minutes = (m: number | null | undefined) => (m ? `${m} minutes` : "-");
  const detailsText = () =>
    say("details", {
      name: details.name ?? "-",
      servings: details.servings || "-",
      prep: minutes(details.prepMinutes),
      cook: minutes(details.cookMinutes),
      total: minutes(details.totalMinutes),
    });

  /** A line as a reply shows it: its number and its first few words. */
  const shown = (i: number, note: string | null = null) => {
    const words = lines[i].trim().split(/\s+/);
    const text = words.length > SHOWN_WORDS ? `${words.slice(0, SHOWN_WORDS).join(" ")} …` : words.join(" ");
    return `line ${i + 1}: ${text}${note ? ` ${note}` : ""}`;
  };

  const known = (category: unknown) => {
    if (!(CATEGORIES as readonly unknown[]).includes(category))
      throw new Error(say("category: unknown", { category: String(category), categories: CATEGORIES.join(", ") }));
  };

  /** The lines in one category, in full. */
  const checkCategory = ({ category }: { category: Part }) => {
    known(category);
    const { quotes: kept } = build();
    const line = (i: number, text = lines[i]) => `line ${i + 1}: ${text}`;
    const rows = inPart(category).map((i) => ({ i, text: line(i) + (heads(i, category) ? ` ${say("put: heading")}` : "") }));
    if (category === "ingredients") rows.push(...kept.map((q) => ({ i: q.line, text: `${line(q.line, q.text)} ${say("in a sentence")}` })));
    rows.sort((x, y) => x.i - y.i);
    return rows.length === 0 ? say("check: empty", { category }) : say("check", { category, lines: rows.map((r) => r.text).join("\n") });
  };

  /** Line numbers from the model, like "8-9, 17-19, 24", as indexes into the page's lines. "none" is no lines. */
  const parse = (given: string): number[] => {
    const raw = String(given ?? "");
    if (/^\s*(?:none|nothing|-)?\s*$/i.test(raw)) return [];
    const tokens = raw
      .replace(/\blines?\b/gi, " ")
      .replace(/\s*(?:-|–|—|\bto\b)\s*/g, "-")
      .split(/[\s,;]+|\band\b/)
      .filter(Boolean);
    if (tokens.length === 0) throw new Error(say("lines: unreadable", { lines: raw }));
    const out = new Set<number>();
    for (const token of tokens) {
      const m = /^(\d+)(?:-(\d+))?$/.exec(token);
      if (!m) throw new Error(say("lines: unreadable", { lines: raw }));
      const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])];
      for (const n of [a, b]) if (n < 1 || n > lines.length) throw new Error(say("no such line", { line: String(n), count: String(lines.length) }));
      if (b < a) throw new Error(say("range: backwards", { first: String(a), last: String(b) }));
      for (let n = a; n <= b; n++) out.add(n - 1);
    }
    return [...out].sort((x, y) => x - y);
  };

  /**
   * Words the model copied from `where`, as the page writes them: the model's own when the page
   * has them, the page's when the model's are a near copy, and the model's again when it sends
   * the same words after they were sent back or corrected. Otherwise throws `refuse`, with the
   * page's closest words.
   */
  const copied = (words: string, where: { from: PageLines; label: (m: Match) => string }[], key: string, refuse: (closest: string) => string) => {
    const known = insisted.has(key);
    insisted.add(key);
    if (known || where.some(({ from }) => from.mentions(words).length > 0)) return { text: words, corrected: false };
    const matches = where
      .flatMap(({ from, label }) => from.closest(words).map((m) => ({ ...m, label: label(m) })))
      .sort((a, b) => b.likeness - a.likeness);
    if (matches[0] && (matches[0].likeness >= NEAR || matches[0].edits <= 1)) return { text: matches[0].text, corrected: true };
    throw new Error(refuse(matches.slice(0, 3).map((m) => m.label).join("\n")));
  };

  /** Whether the page shows a name only as a line that's nearly all link, like "Source: <a>Soft Sugar Cookies</a>". */
  const onlyLinked = (name: string) => {
    const q = flat(name);
    const linked = (i: number) => {
      const texts = (links[i] ?? []).map(flat);
      const rest = texts.reduce((line, text) => line.replace(text, ""), flat(lines[i])).replace(/[^a-z0-9]+/g, "");
      return texts.some((text) => text.includes(q)) && rest.length <= 12;
    };
    // A card with a linked title and an excerpt under it can be the page's own recipe, so those don't count.
    const mentions = page.mentions(name);
    return mentions.length > 0 && mentions.every(linked) && !flat(title ?? "").includes(q);
  };

  /**
   * What a put reply adds about lines it didn't touch: the ingredients added from inside
   * sentences, which putting ingredients keeps, and a line ending in a colon right above a run
   * of the put lines that's in no category, like a heading or step over them the model passed by.
   */
  const afterPut = (category: Part, wanted: number[]) => {
    const notes: string[] = [];
    if (category === "ingredients" && quotes.length > 0) {
      const kept = [...quotes].sort((a, b) => a.line - b.line).map((q) => `line ${q.line + 1}: ${q.text}`);
      notes.push(say("put: added kept", { lines: kept.join("\n") }));
    }
    if (category === "ingredients" || category === "steps") {
      for (const i of wanted) {
        const above = i - 1;
        if (above < 0 || wanted.includes(above) || owner.has(above)) continue;
        const text = lines[above].trim();
        if (!text.endsWith(":") || !page.heading(above) || aside(text)) continue;
        notes.push(say("put: colon above", { line: String(above + 1), next: String(i + 1), text }));
      }
    }
    return notes;
  };

  const setCategory = ({ category, lines: given }: { category: Part; lines?: string }) => {
    known(category);
    const indexes = parse(given ?? "");

    // Yields and links stay out of the ingredients and steps, and the description ends where the ingredients begin.
    const why = (i: number) =>
      (category === "ingredients" || category === "steps") && aside(lines[i]) ? "put: aside"
      : category === "description" && i > firstIngredient() ? "put: below the ingredients"
      : null;
    const left = indexes.filter((i) => why(i) !== null);
    const lineFor = (i: number) => shown(i, say(why(i)!));
    if (indexes.length > 0 && left.length === indexes.length) throw new Error(say("put: left out", { category, lines: left.map(lineFor).join("\n") }));
    const wanted = indexes.filter((i) => !left.includes(i));
    const before = inPart(category);
    if (before.length === wanted.length && wanted.every((i) => isIn(i, category))) {
      const text = wanted.length === 0 ? say("put: empty", { category }) : say("put: already", { category, lines: numbers(wanted) });
      return [text, ...afterPut(category, wanted)].join("\n\n");
    }

    const dropped = before.filter((i) => !wanted.includes(i));
    for (const i of dropped) takeOut(i, category);
    const took = new Map<Part, number[]>();
    for (const i of wanted) {
      for (const from of others(i, category)) {
        took.set(from, [...(took.get(from) ?? []), i]);
        takeOut(i, from);
      }
      owner.set(i, (owner.get(i) ?? new Set<Part>()).add(category));
    }
    // A line put in the ingredients whole drops the words copied from it.
    if (category === "ingredients") quotes = quotes.filter((q) => !wanted.includes(q.line));
    // Ingredients that now start above some of the description take those lines out of it.
    const below = category === "ingredients" ? inPart("description").filter((i) => i > firstIngredient()) : [];
    for (const i of below) takeOut(i, "description");

    const parts = [
      wanted.length === 0
        ? say("put: empty", { category })
        : say("put", { category, numbers: numbers(wanted), lines: wanted.map((i) => shown(i, heads(i, category) ? say("put: heading") : null)).join("\n") }),
    ];
    if (left.length > 0) parts.push(say("left out", { lines: left.map(lineFor).join("\n") }));
    for (const [from, moved] of took) parts.push(say("taken", { from, lines: numbers(moved) }));
    if (dropped.length > 0) parts.push(say("dropped", { category, lines: numbers(dropped) }));
    if (below.length > 0) parts.push(say("description: below the ingredients", { lines: numbers(below) }));
    parts.push(...afterPut(category, wanted));
    return parts.join("\n\n");
  };

  const add = ({ line: given, text }: { line: number; text: string }) => {
    const [i] = parse(String(given ?? ""));
    if (i === undefined) throw new Error(say("lines: unreadable", { lines: String(given ?? "") }));
    const words = String(text ?? "").trim();
    if (!words) throw new Error(say("add: no words"));
    if (isIn(i, "ingredients")) return say("add: whole line", { line: String(i + 1) });
    const found = copied(words, [{ from: new PageLines([lines[i]]), label: (m) => m.text }], `${i}:${flat(words)}`, () =>
      say("add: not on the line", { words, line: `line ${i + 1}: ${lines[i]}` }),
    );
    if (quotes.some((q) => q.line === i && flat(q.text) === flat(found.text))) return say("add: already", { line: String(i + 1), words: found.text });
    quotes.push({ line: i, text: found.text });
    return say(found.corrected ? "add: as the page writes it" : "add", { line: String(i + 1), words: found.text });
  };

  /**
   * Whether the page has these servings' numbers, in figures or words. A model that sends the
   * same servings again means them, and they're kept.
   */
  const pageNumbers = new Set(numbersIn([title ?? "", ...lines].join("\n")));
  const onPage = (servings: string) => {
    const key = `servings:${servings}`;
    const known = insisted.has(key);
    insisted.add(key);
    return known || numbersIn(servings).every((n) => pageNumbers.has(n));
  };

  const set = (given: Details) => {
    let corrected = false;
    if (given.name !== undefined) {
      const name = String(given.name).trim();
      if (!name) throw new Error(say("name: empty"));
      const where = [
        { from: page, label: (m: Match) => `line ${m.line + 1}: ${m.text}` },
        { from: titlePage, label: (m: Match) => say("the page title", { title: m.text }) },
      ];
      const found = copied(name, where, `name:${flat(name)}`, (closest) => say("name: not on the page", { name, closest }));
      details.name = found.text;
      corrected = found.corrected;
    }
    // Servings that aren't a number, or that the page doesn't give, are left out, and the rest is saved.
    let refused = "";
    if (given.servings !== undefined) {
      const servings = servingsGiven(given.servings);
      const words = { servings: String(given.servings).trim() };
      if (servings === undefined) refused = say("servings: not a number", words);
      else if (servings !== null && !onPage(servings)) refused = say("servings: not on the page", words);
      else details.servings = servings;
    }
    for (const key of ["prepMinutes", "cookMinutes", "totalMinutes"] as const) {
      if (given[key] !== undefined) details[key] = given[key];
    }
    let text = say("set", { details: detailsText() });
    if (refused) text += `\n\n${refused}`;
    if (corrected) text += `\n\n${say("name: as the page writes it", { name: details.name! })}`;
    if (given.name !== undefined && onlyLinked(details.name!)) text += `\n\n${say("name: only a link", { name: details.name! })}`;
    return text;
  };

  /** What the recipe still lacks to be kept, as the reminder says it. */
  const missing = () => [
    ...(details.name ? [] : [say("missing: name")]),
    ...(inPart("ingredients").length > 0 || inPart("steps").length > 0 || quotes.length > 0 ? [] : [say("missing: parts")]),
  ];

  const tools = [
    tool("set_category", setCategory),
    tool("add_ingredient", add),
    tool("set_recipe_details", set),
    tool("check_category", checkCategory),
  ];

  const { session } = await runJob(model, "recipebox-reader", say("start", { about }).trim(), tools, { files: { "page.md": file } });
  // A model sometimes stops before it's done; it's told what's missing once, in the same session.
  // One that saved nothing found no recipe on the page.
  const lacking = missing();
  const nothing = !details.name && owner.size === 0 && quotes.length === 0;
  if (session && !nothing && lacking.length > 0) {
    await runJob(model, "recipebox-reader", say("not finished", { missing: lacking.join(" ") }), tools, { files: { "page.md": file }, session });
  }
  if (!details.name) return null;

  const built = build();
  const recipe: PageRecipe = {
    ...built.layout,
    title: details.name,
    servings: servingsFrom(details.servings),
    prepMinutes: details.prepMinutes ?? null,
    cookMinutes: details.cookMinutes ?? null,
    totalMinutes: details.totalMinutes ?? null,
  };
  return {
    recipe,
    lines,
    ingredientLines: built.ingredientLines,
    ingredientParts: [...new Set(built.quotes.map((q) => q.line))],
    stepLines: built.stepLines,
    tipLines: built.tipLines,
    descriptionLines: built.descriptionLines,
  };
}

/** Reads a recipe from a page's text, or returns null when the page has none. */
export async function extractRecipe(
  model: string,
  page: ReadablePage,
  title: string | null,
  url: string | null,
): Promise<PageRecipe | null> {
  const reading = await readPage(model, page.text, title, url, { links: page.links });
  if (!reading || (reading.recipe.ingredients.length === 0 && reading.recipe.instructions.length === 0)) return null;
  return reading.recipe;
}

// Reading a recipe from a page without structured recipe data.
//
// The model reads the page from a file, page.md, and sorts the first recipe on it into
// the buckets Recipe Box keeps a recipe in: its ingredients, steps, notes, and
// description, with every other line left unused. It sorts by line numbers, so what's
// kept is the page's own text. Each `put_lines` sets one bucket to exactly the lines
// given, taking them out of any other bucket, so a mistake is fixed by putting the
// bucket again. `add_ingredient` copies an ingredient named inside a sentence, and
// `check_bucket` shows a bucket's lines. The job ends when the model's turn does.
// A call that can't be used is sent back to fix, but never the same name or words twice:
// a model that sends them again means them, and they're kept as given.
//
// The model reads its instructions from .opencode/agent/recipebox-reader.md, its tools
// from .opencode/plugin/recipebox.ts, and the messages from .opencode/messages/reader.md.

import type { LlmSettings } from "./api";
import { runJob, tool, type ToolReply } from "./llm";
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

const BUCKETS = ["ingredients", "steps", "notes", "description", "unused"] as const;
type Bucket = (typeof BUCKETS)[number];
/** The buckets a line can be put in; a line in none of them is unused. */
type Part = Exclude<Bucket, "unused">;
type Quote = { line: number; text: string };
interface Details {
  name?: string;
  servings?: string | null;
  prepMinutes?: number | null;
  cookMinutes?: number | null;
  totalMinutes?: number | null;
}

/** Calls a job may make before Recipe Box keeps the recipe as it is. */
const MOST_CALLS = 30;
/** How alike a model's words must be to the page's to be taken as a slip in copying them, unless only one letter is off. */
const NEAR = 0.85;
/** How many of a line's words a reply shows. */
const SHOWN_WORDS = 8;

/** A line that's no part of the recipe's ingredients or steps, though it sits among them: a yield, servings, or a link. */
const aside = (line: string) => /^(?:yield|makes|serves|servings?|serving size)\b|^<?https?:\/\/\S+>?$/.test(flat(line));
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
  llm: LlmSettings,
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

  /** Which bucket each sorted line is in. */
  const owner = new Map<number, Part>();
  let quotes: Quote[] = [];
  const details: Details = {};
  /** Names and quoted words sent back or corrected once, as flat text, so a second try is kept as given. */
  const insisted = new Set<string>();
  let calls = 0;
  let ended = false;

  const inPart = (part: Part) => [...owner].filter(([, p]) => p === part).map(([i]) => i);
  const firstIngredient = () => Math.min(...inPart("ingredients"));

  /**
   * The line the recipe's name is on: of the lines that are mostly the name, the last one before
   * the recipe's first sorted line, or the first one when nothing is sorted yet.
   */
  const nameLine = () => {
    if (!details.name) return null;
    const all = page.mentions(details.name);
    const short = all.filter((i) => flat(lines[i]).length <= flat(details.name!).length + 20);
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
    return owner.get(i - 1) === part && owner.get(i + 1) === part;
  };

  /** Where each part's items are, from the buckets, as layOut and the eval take them. The name's line is in none. */
  const build = () => {
    const titleLine = nameLine();
    const items = (part: Part) =>
      inPart(part).filter((i) => i !== titleLine && !heads(i, part)).sort((a, b) => a - b);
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

  const unknownBucket = (bucket: unknown, buckets: readonly string[]) =>
    new Error(say("bucket: unknown", { bucket: String(bucket), buckets: buckets.join(", ") }));

  /** The lines in one bucket, in full. Unused is every line of page.md that isn't in another bucket. */
  const checkBucket = ({ bucket }: { bucket: Bucket }) => {
    if (!(BUCKETS as readonly string[]).includes(bucket)) throw unknownBucket(bucket, BUCKETS);
    const { titleLine, quotes: kept } = build();
    const line = (i: number, text = lines[i]) => `line ${i + 1}: ${text}`;
    if (bucket === "unused") {
      const rows = lines.flatMap((_, i) => (owner.has(i) ? [] : [line(i)]));
      return rows.length === 0 ? say("check: empty", { bucket }) : say("check", { bucket, lines: rows.join("\n") });
    }
    const rows = inPart(bucket)
      .filter((i) => i !== titleLine)
      .map((i) => ({ i, text: line(i) + (heads(i, bucket) ? ` ${say("put: heading")}` : "") }));
    if (bucket === "ingredients") rows.push(...kept.map((q) => ({ i: q.line, text: `${line(q.line, q.text)} ${say("in a sentence")}` })));
    rows.sort((x, y) => x.i - y.i);
    return rows.length === 0 ? say("check: empty", { bucket }) : say("check", { bucket, lines: rows.map((r) => r.text).join("\n") });
  };

  /** Ends the job once it's made too many calls, so a model stuck repeating itself stops. */
  const spent = (): ToolReply | null => {
    if (++calls <= MOST_CALLS) return null;
    ended = true;
    return { text: say("kept as is"), endJob: true };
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

  const put = ({ bucket, lines: given }: { bucket: Bucket; lines?: string }) => {
    if (!(BUCKETS as readonly string[]).includes(bucket)) throw unknownBucket(bucket, BUCKETS);
    // Every call counts, refused or not.
    const over = spent();
    if (over) return over;
    const indexes = parse(given ?? "");

    if (bucket === "unused") {
      const taken = indexes.filter((i) => owner.has(i));
      if (taken.length === 0) return say("unused: already", { lines: numbers(indexes) || "-" });
      const from = new Map<Part, number[]>();
      for (const i of taken) from.set(owner.get(i)!, [...(from.get(owner.get(i)!) ?? []), i]);
      for (const i of taken) owner.delete(i);
      return [...from].map(([part, moved]) => say("taken", { from: part, lines: numbers(moved) })).join("\n");
    }

    // Yields and links stay out of the ingredients and steps, and the description ends where the ingredients begin.
    const why = (i: number) =>
      (bucket === "ingredients" || bucket === "steps") && aside(lines[i]) ? "put: aside"
      : bucket === "description" && i > firstIngredient() ? "put: below the ingredients"
      : null;
    const left = indexes.filter((i) => why(i) !== null);
    const lineFor = (i: number) => shown(i, say(why(i)!));
    if (indexes.length > 0 && left.length === indexes.length) throw new Error(say("put: left out", { bucket, lines: left.map(lineFor).join("\n") }));
    const wanted = indexes.filter((i) => !left.includes(i));
    const before = inPart(bucket);
    if (before.length === wanted.length && wanted.every((i) => owner.get(i) === bucket)) {
      return wanted.length === 0 ? say("put: empty", { bucket }) : say("put: already", { bucket, lines: numbers(wanted) });
    }

    const dropped = before.filter((i) => !wanted.includes(i));
    for (const i of dropped) owner.delete(i);
    const took = new Map<Part, number[]>();
    for (const i of wanted) {
      const from = owner.get(i);
      if (from && from !== bucket) took.set(from, [...(took.get(from) ?? []), i]);
      owner.set(i, bucket);
    }
    // A line put in the ingredients whole drops the words copied from it.
    if (bucket === "ingredients") quotes = quotes.filter((q) => !wanted.includes(q.line));
    // Ingredients that now start above some of the description take those lines out of it.
    const below = bucket === "ingredients" ? inPart("description").filter((i) => i > firstIngredient()) : [];
    for (const i of below) owner.delete(i);

    const parts = [
      wanted.length === 0
        ? say("put: empty", { bucket })
        : say("put", { bucket, numbers: numbers(wanted), lines: wanted.map((i) => shown(i, heads(i, bucket) ? say("put: heading") : null)).join("\n") }),
    ];
    if (left.length > 0) parts.push(say("left out", { lines: left.map(lineFor).join("\n") }));
    for (const [from, moved] of took) parts.push(say("taken", { from, lines: numbers(moved) }));
    if (dropped.length > 0) parts.push(say("dropped", { bucket, lines: numbers(dropped) }));
    if (below.length > 0) parts.push(say("description: below the ingredients", { lines: numbers(below) }));
    return parts.join("\n\n");
  };

  const add = ({ line: given, text }: { line: number; text: string }) => {
    const over = spent();
    if (over) return over;
    const [i] = parse(String(given ?? ""));
    if (i === undefined) throw new Error(say("lines: unreadable", { lines: String(given ?? "") }));
    const words = String(text ?? "").trim();
    if (!words) throw new Error(say("add: no words"));
    if (owner.get(i) === "ingredients") return say("add: whole line", { line: String(i + 1) });
    const found = copied(words, [{ from: new PageLines([lines[i]]), label: (m) => m.text }], `${i}:${flat(words)}`, () =>
      say("add: not on the line", { words, line: `line ${i + 1}: ${lines[i]}` }),
    );
    if (quotes.some((q) => q.line === i && flat(q.text) === flat(found.text))) return say("add: already", { line: String(i + 1), words: found.text });
    quotes.push({ line: i, text: found.text });
    return say(found.corrected ? "add: as the page writes it" : "add", { line: String(i + 1), words: found.text });
  };

  const set = (given: Details) => {
    const over = spent();
    if (over) return over;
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
    for (const key of ["servings", "prepMinutes", "cookMinutes", "totalMinutes"] as const) {
      if (given[key] !== undefined) (details as Record<string, unknown>)[key] = given[key];
    }
    let text = say("set", { details: detailsText() });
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
    tool("put_lines", put),
    tool("add_ingredient", add),
    tool("set_recipe_details", set),
    tool("check_bucket", (args: { bucket: Bucket }) => spent() ?? checkBucket(args)),
  ];

  const { session } = await runJob(llm, "recipebox-reader", say("start", { about }).trim(), tools, { files: { "page.md": file } });
  // A model sometimes stops before it's done; it's told what's missing once, in the same session.
  const lacking = missing();
  if (!ended && session && lacking.length > 0) {
    await runJob(llm, "recipebox-reader", say("not finished", { missing: lacking.join(" ") }), tools, { files: { "page.md": file }, session });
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
  llm: LlmSettings,
  page: ReadablePage,
  title: string | null,
  url: string | null,
): Promise<PageRecipe | null> {
  const reading = await readPage(llm, page.text, title, url, { links: page.links });
  if (!reading || (reading.recipe.ingredients.length === 0 && reading.recipe.instructions.length === 0)) return null;
  return reading.recipe;
}

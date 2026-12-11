// Reading a recipe from a page without structured recipe data.
//
// The model reads the page from a file, page.md, and sorts the first recipe on it into
// the buckets Recipe Box keeps a recipe in: its ingredients, steps, notes, and
// description, with every other line left in unused. It sorts by line numbers, so
// what's kept is the page's own text. Putting a line in a bucket takes it out of the
// one it was in, so a mistake is fixed by putting the line where it belongs. Each put's
// result shows what it moved, and `check_bucket` shows the lines in a bucket, so the
// model can check its work.
// A call that can't be used is sent back to fix.
//
// The model reads its instructions from .opencode/agent/recipebox-reader.md and the
// recipe-buckets skill, its tools from .opencode/plugin/recipebox.ts, and the messages
// from .opencode/messages/reader.md.

import type { LlmSettings } from "./api";
import { runJob, tool, type ToolReply } from "./llm";
import { reader as say } from "./messages";
import { PageLines, flat } from "./page-lines";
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

/** Puts and checks a job may make before Recipe Box keeps the recipe as it is. */
const MOST_CALLS = 30;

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
  const { lines } = page;
  // The model reads the page from page.md, where line n is lines[n - 1], and sorts by line numbers.
  const file = lines.join("\n") + "\n";
  const about = [title && `Page title: ${title}`, url && `URL: ${url}`].filter(Boolean).join("\n");

  /** Which bucket each sorted line is in. */
  const owner = new Map<number, Part>();
  let quotes: Quote[] = [];
  const details: Details = {};
  let finished = false;
  let calls = 0;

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

  /** Where each part's items are, from the buckets, as layOut and the eval take them. */
  const build = () => {
    const titleLine = nameLine();
    const items = (part: Part) =>
      [...owner].filter(([i, p]) => p === part && i !== titleLine && !heads(i, part)).map(([i]) => i).sort((a, b) => a - b);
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

  /** The lines in one bucket. Unused is every line of page.md that isn't in another bucket. */
  const checkBucket = ({ bucket }: { bucket: Bucket }) => {
    if (!(BUCKETS as readonly string[]).includes(bucket)) throw new Error(say("bucket: unknown", { bucket: String(bucket), buckets: BUCKETS.join(", ") }));
    const { titleLine, quotes: kept } = build();
    const line = (i: number, text = lines[i]) => `line ${i + 1}: ${text}`;
    if (bucket === "unused") {
      const rows = lines.flatMap((_, i) => (owner.has(i) ? [] : [line(i)]));
      return rows.length === 0 ? say("check: empty", { bucket }) : say("check", { bucket, lines: rows.join("\n") });
    }
    const rows = [...owner]
      .filter(([i, p]) => p === bucket && i !== titleLine)
      .map(([i]) => ({ i, text: line(i) + (heads(i, bucket) ? ` ${say("put: heading")}` : "") }));
    if (bucket === "ingredients") rows.push(...kept.map((q) => ({ i: q.line, text: `${line(q.line, q.text)} ${say("in a sentence")}` })));
    rows.sort((x, y) => x.i - y.i);
    return rows.length === 0 ? say("check: empty", { bucket }) : say("check", { bucket, lines: rows.map((r) => r.text).join("\n") });
  };

  /** Ends the job once it's made too many calls, so a model stuck repeating itself stops. */
  const spent = (): ToolReply | null => {
    if (++calls <= MOST_CALLS) return null;
    finished = true;
    return { text: say("kept as is"), endJob: true };
  };

  /** Line numbers from the model, like "8-9, 17-19, 24", as indexes into the page's lines. */
  const parse = (given: string): number[] => {
    const raw = String(given ?? "");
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
  const state = () => JSON.stringify([[...owner].sort((a, b) => a[0] - b[0]), quotes]);

  const put = ({ bucket, lines: given, words = [] }: { bucket: Bucket; lines?: string; words?: { line: number; words: string }[] }) => {
    if (!(BUCKETS as readonly string[]).includes(bucket)) throw new Error(say("bucket: unknown", { bucket: String(bucket), buckets: BUCKETS.join(", ") }));
    // Every put counts, refused or not.
    const over = spent();
    if (over) return over;
    // The name comes first, so a page whose recipe gets sorted is never left without one.
    if (!details.name) throw new Error(say("no name"));
    if (words.length > 0 && bucket !== "ingredients") throw new Error(say("words: not ingredients"));
    const indexes = given === undefined || String(given).trim() === "" ? [] : parse(given);
    if (indexes.length === 0 && words.length === 0) throw new Error(say("lines: unreadable", { lines: "" }));
    const found = words.map(({ line: n, words: w }) => {
      const [i] = parse(String(n));
      if (!flat(lines[i]).includes(flat(w))) throw new Error(say("words not on the line", { words: w, line: `line ${i + 1}: ${lines[i]}` }));
      return { line: i, text: w.trim() };
    });

    // The recipe's name stays out of every bucket, yields and links stay out of the ingredients and steps,
    // and the description ends where the ingredients begin.
    const titleLine = nameLine();
    const firstIngredient = Math.min(...[...owner].filter(([, p]) => p === "ingredients").map(([i]) => i));
    const why = (i: number) =>
      bucket === "unused" ? null
      : i === titleLine ? "put: name"
      : (bucket === "ingredients" || bucket === "steps") && aside(lines[i]) ? "put: aside"
      : bucket === "description" && i > firstIngredient ? "put: below the ingredients"
      : null;
    const left = indexes.filter((i) => why(i) !== null);
    const moving = indexes.filter((i) => !left.includes(i));
    const line = (i: number) => `line ${i + 1}: ${lines[i]}${why(i) ? ` ${say(why(i)!)}` : ""}`;
    if (moving.length === 0 && found.length === 0) throw new Error(say("put: left out", { bucket, lines: left.map(line).join("\n") }));

    const before = state();
    const took = new Map<Part, number[]>();
    for (const i of moving) {
      const from = owner.get(i);
      if (from && from !== bucket) took.set(from, [...(took.get(from) ?? []), i]);
      if (bucket === "unused") owner.delete(i);
      else owner.set(i, bucket);
    }
    for (const i of left) if (why(i) === "put: aside") owner.delete(i);
    // A line put in the ingredients whole drops the words copied from it; words copied from a line replace those before.
    const whole = new Set(bucket === "ingredients" ? moving : []);
    quotes = [...quotes.filter((q) => !whole.has(q.line) && !found.some((f) => f.line === q.line)), ...found];
    if (state() === before) return say("put: already", { bucket, lines: numbers([...indexes, ...found.map((q) => q.line)]) });

    const listed = [
      ...indexes.map((i) => ({ i, text: why(i) || bucket === "unused" || !heads(i, bucket) ? line(i) : `${line(i)} ${say("put: heading")}` })),
      ...found.map((q) => ({ i: q.line, text: `line ${q.line + 1}: ${q.text} ${say("in a sentence")}` })),
    ].sort((a, b) => a.i - b.i);
    const parts = [say("put", { bucket, lines: listed.map((l) => l.text).join("\n") })];
    for (const [from, moved] of took) parts.push(say("moved", { from, bucket, lines: numbers(moved) }));
    return parts.join("\n\n");
  };

  const set = (given: Details) => {
    if (given.name !== undefined) {
      const name = String(given.name).trim();
      if (!name || (page.mentions(name).length === 0 && !flat(title ?? "").includes(flat(name)))) throw new Error(say("name: not on the page", { name }));
      details.name = name;
    }
    for (const key of ["servings", "prepMinutes", "cookMinutes", "totalMinutes"] as const) {
      if (given[key] !== undefined) (details as Record<string, unknown>)[key] = given[key];
    }
    let text = say("set", { details: detailsText() });
    if (given.name !== undefined && onlyLinked(details.name!)) text += `\n\n${say("name: only a link", { name: details.name! })}`;
    return text;
  };

  const tools = [
    tool("put_lines", put),
    tool("set_recipe_details", set),
    tool("check_bucket", (args: { bucket: Bucket }) => spent() ?? checkBucket(args)),
    tool("finish_recipe", () => {
      if (!details.name && (owner.size > 0 || quotes.length > 0)) throw new Error(say("no name"));
      finished = true;
      return { text: say("done"), endJob: true };
    }),
  ];

  const { session } = await runJob(llm, "recipebox-reader", say("start", { about }).trim(), tools, { files: { "page.md": file } });
  // A model sometimes stops before it's done; it's told so once, in the same session.
  if (!finished && session) await runJob(llm, "recipebox-reader", say("not finished"), tools, { files: { "page.md": file }, session });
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

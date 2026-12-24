// Where each line of a page goes in the recipe, decided once, when the reader has found
// the recipe's lines: the ingredients, steps, and notes under the headings the page
// gives them, and the lines around the recipe the reader left out, for the cook to
// move in if they belong.

import { itemsToBucket, type Item } from "./buckets";
import { clean, group, headingText } from "./page-lines";
import { splitTips, tidyNotes } from "./steps";
import type { Section } from "./types";

export interface PageLines {
  lines: string[];
  ingredientLines: number[];
  stepLines: number[];
  tipLines: number[];
  /** The paragraphs that introduce the recipe. */
  descriptionLines: number[];
  /** The line the recipe's name came from, when the page has it. */
  titleLine: number | null;
  /** Ingredients copied from inside a sentence, like "2 cups flour" from a step. */
  quotes: { line: number; text: string }[];
}

export interface PageLayout {
  description: string;
  ingredients: Section[];
  instructions: Section[];
  tips: Section[];
  /** The unused lines around the recipe, as bucket text. */
  unused: string;
}

/** How far past the recipe's last line unused lines are kept, when no heading comes first. */
const AFTER = 15;

/** An amount: "2", "1.5", "1/2", "1-2", "1½", "½". */
const AMOUNT = /^(?:\d+(?:[.,]\d+)?(?:\/\d+)?(?:[-–]\d+(?:[.,]\d+)?(?:\/\d+)?)?|\d*[½⅓⅔¼¾⅛⅜⅝⅞])$/;
/** Words after which an amount goes on with the same ingredient, as in "1 cup plus 2 tablespoons" or "dissolved in 1/2 cup milk". */
const JOINS = /^(?:plus|and|or|to|x|by|about|of|with|in|into|per|for|at|from|than|over|under|&|[-–]|\d.*)$/i;
/** The most words one ingredient of a run-together line has; a line that would need more is prose. */
const MOST_WORDS = 7;

/**
 * An ingredient line that holds several ingredients run together, like "1-2 lb. ground beef 2 eggs
 * 1/2 c. milk", as its ingredients: split before each amount that starts a new one. Any other
 * line comes back whole.
 */
export function splitIngredients(line: string): string[] {
  const words = line.split(/\s+/).filter(Boolean);
  if (!AMOUNT.test(words[0] ?? "")) return [line];
  const pieces: string[][] = [[]];
  let depth = 0;
  words.forEach((word, k) => {
    if (k > 0 && depth === 0 && AMOUNT.test(word) && !JOINS.test(words[k - 1])) pieces.push([]);
    pieces.at(-1)!.push(word);
    depth += (word.match(/\(/g) ?? []).length - (word.match(/\)/g) ?? []).length;
  });
  if (pieces.length < 2 || pieces.some((p) => p.length < 2 || p.length > MOST_WORDS)) return [line];
  return pieces.map((p) => p.join(" "));
}

/**
 * Steps with their lists: a step ending in a colon, like "Sift together:", takes the lines right
 * after it that are ingredients, or steps that start with an amount, each on a line of its own.
 * `ingredients` are the ingredient lines that aren't steps, which go in no step otherwise.
 */
function withLists(steps: { index: number; text: string }[], ingredients: { index: number; text: string }[], isIngredient: (index: number) => boolean) {
  const out: { index: number; text: string }[] = [];
  let last = -2;
  for (const line of [...steps.map((s) => ({ ...s, step: true })), ...ingredients.map((i) => ({ ...i, step: false }))].sort((a, b) => a.index - b.index)) {
    const lead = out.at(-1);
    const listed =
      lead !== undefined &&
      line.index === last + 1 &&
      lead.text.split("\n")[0].endsWith(":") &&
      (isIngredient(line.index) || AMOUNT.test(line.text.split(/\s+/)[0]));
    if (listed) lead.text += `\n${line.text}`;
    else if (line.step) out.push({ index: line.index, text: line.text });
    else continue;
    last = line.index;
  }
  return out;
}

export function layOut(page: PageLines): PageLayout {
  const { lines, titleLine } = page;
  const items = (indexes: number[]) => [...indexes].sort((a, b) => a - b).map((i) => ({ index: i, text: clean(lines[i]) }));
  const isIngredient = (i: number) => page.ingredientLines.includes(i);
  const heading = (i: number) => (i === titleLine ? null : headingText(lines[i] ?? ""));
  // An ingredient copied from a sentence sits where that sentence is.
  const quotes = page.quotes.map((q) => ({ index: q.line, text: q.text }));
  // Steps come under a part's heading when each part has its own ingredients and then
  // its steps; a heading over both is kept over each. When all the steps follow all the
  // ingredients, the last part's heading heads only its ingredients.
  const firstStep = Math.min(...page.stepLines);
  const interleaved = page.ingredientLines.some((i) => i > firstStep);
  const ingredientItems = items(page.ingredientLines).flatMap((item) => splitIngredients(item.text).map((text) => ({ index: item.index, text })));
  const ingredients = group(lines, [...ingredientItems, ...quotes], undefined, heading);
  const steps = group(
    lines,
    withLists(items(page.stepLines), items(page.ingredientLines.filter((i) => !page.stepLines.includes(i))), isIngredient),
    interleaved ? isIngredient : undefined,
    heading,
  );
  const notes = group(lines, items(page.tipLines), undefined, heading);
  // Trailing "Do ahead: ..." steps move to the notes. The headings are the ones the page has
  // between the lines, so a step ending in a colon, like "Sift together:", stays a step.
  const split = splitTips(steps.map((g) => g.section), false);

  const used = new Set([
    ...page.ingredientLines,
    ...page.stepLines,
    ...page.tipLines,
    ...page.descriptionLines,
    ...(titleLine === null ? [] : [titleLine]),
    ...[...ingredients, ...steps, ...notes].flatMap((g) => (g.line === null ? [] : [g.line])),
  ]);
  const parts = [...page.ingredientLines, ...page.stepLines, ...page.tipLines];
  const unused: Item[] = [];
  if (parts.length > 0) {
    const start = titleLine ?? Math.min(...parts);
    let end = Math.max(...parts);
    while (end + 1 < lines.length && end < Math.max(...parts) + AFTER && heading(end + 1) === null) end++;
    for (let i = start; i <= end; i++) {
      if (used.has(i)) continue;
      // Left-out lines are all plain lines; a heading among them keeps only its words.
      unused.push({ text: heading(i) ?? clean(lines[i]), heading: false });
    }
  }

  return {
    description: [...page.descriptionLines].sort((a, b) => a - b).map((i) => clean(lines[i])).join("\n\n"),
    ingredients: ingredients.map((g) => g.section),
    instructions: split.steps,
    tips: [...split.tips, ...tidyNotes(notes.map((g) => g.section), false)],
    unused: itemsToBucket(unused),
  };
}

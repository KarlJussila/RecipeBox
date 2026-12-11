// A page's lines as readableText writes them for the model: Markdown, with "#" headings,
// "**bold**" lines, and "- " or "1. " list items. The reader checks the model's answers
// against these lines and reads each line's kind back from that markup.

import type { Section } from "./types";

/** A line as words are compared with it: no markup or list marker, plain quotes and spaces, lowercase. */
export const flat = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[*#_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/^(?:[-•] |\d+[.)] )/, "");

/** A line as it's saved, without its markup. */
export const clean = (line: string) =>
  line
    .replace(/^(?:#{1,6} +|[-*•] +|\d+[.)] +)/, "")
    .replace(/\*\*/g, "")
    .trim();

/** How a line is marked as part of a list: "-", "1.", and so on, or "" when it isn't. */
export const marker = (line: string) => /^\s*(?:[-*•]|\d+[.)])\s/.exec(line)?.[0].trim().replace(/\d+/, "1") ?? "";

const HEADING = /^(?:#{1,6} +(.+?)|\*\*(.+?)\*\*|([^.!?]{1,60}):)\s*$/;
/** Headings that only say what part of the recipe follows. */
const GENERIC = /^(?:the )?(?:ingredients?|instructions?|directions?|method|steps?|preparation|notes?|tips?|recipe)$/i;

/**
 * A heading's text, "" for one that only names the part (like "Ingredients"), or null
 * for other lines. A heading is a "#" line, a bold line, or a short line ending in a
 * colon, like "For the sauce:".
 */
export function headingText(line: string): string | null {
  const m = HEADING.exec(line.trim());
  if (!m) return null;
  const text = (m[1] ?? m[2] ?? m[3]).replace(/[*#]+/g, "").replace(/:\s*$/, "").trim();
  return GENERIC.test(text) ? "" : text;
}

/**
 * Groups lines into sections, starting one at each heading between or just before
 * them, along with the line each section's heading came from. Looking back for the
 * first heading passes over `skip`ped lines, so steps that follow a part's ingredients
 * can come under that part's heading.
 */
export function group(
  lines: string[],
  items: { index: number; text: string }[],
  skip: (index: number) => boolean = () => false,
  heading: (index: number) => string | null = (i) => headingText(lines[i] ?? ""),
): { section: Section; line: number | null }[] {
  items = [...items].sort((a, b) => a.index - b.index);
  if (items.length === 0) return [];
  const sections: { section: Section; line: number | null }[] = [];
  let back = items[0].index - 1;
  while (back >= 0 && skip(back)) back--;
  const before = heading(back);
  let current = { section: { heading: before ?? "", items: [] as string[] }, line: before === null ? null : back };
  let last = items[0].index - 1;
  for (const item of items) {
    for (let i = last + 1; i < item.index; i++) {
      const text = heading(i);
      if (text === null) continue;
      if (current.section.items.length > 0) sections.push(current);
      current = { section: { heading: text, items: [] }, line: i };
    }
    current.section.items.push(item.text);
    last = item.index;
  }
  sections.push(current);
  return sections;
}

/** How many single-letter changes turn one string into the other. */
function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = row;
  }
  return previous[b.length];
}

/** Some words as a line writes them, and how alike they are to the words looked for: from 0 to 1, and in letters changed. */
export interface Match {
  line: number;
  text: string;
  likeness: number;
  edits: number;
}

/** A page's lines, for checking answers against them. */
export class PageLines {
  private readonly flats: string[];

  constructor(readonly lines: string[]) {
    this.flats = lines.map(flat);
  }

  /** The lines that contain some words. */
  mentions(words: string): number[] {
    const q = flat(words);
    return q ? this.flats.flatMap((f, i) => (f.includes(q) ? [i] : [])) : [];
  }

  /**
   * The stretch of each line most like `words`, best first: a run of about as many words, as the
   * line writes them without its markup, like "CARROT CAKE WITH CREAM CHEESE FROSTING" for a
   * model's "Carrot Cake with Cream Cheste Frosting".
   */
  closest(words: string): Match[] {
    const q = flat(words);
    if (!q) return [];
    const size = q.split(" ").length;
    const trim = (s: string) => s.replace(/^[^\p{L}\p{N}"'(]+|[^\p{L}\p{N}")']+$/gu, "");
    const matches = this.lines.flatMap((line, i) => {
      const words = clean(line).split(/\s+/).filter(Boolean);
      const stretches = [size - 1, size, size + 1]
        .filter((n) => n >= 1 && n <= words.length)
        .flatMap((n) => Array.from({ length: words.length - n + 1 }, (_, s) => trim(words.slice(s, s + n).join(" "))));
      if (stretches.length === 0 && words.length > 0) stretches.push(trim(words.join(" ")));
      let best: Match | null = null;
      for (const text of stretches) {
        const f = flat(text);
        const edits = distance(f, q);
        const likeness = 1 - edits / Math.max(f.length, q.length, 1);
        if (!best || likeness > best.likeness) best = { line: i, text, likeness, edits };
      }
      return best ? [best] : [];
    });
    return matches.sort((a, b) => b.likeness - a.likeness);
  }

  heading(index: number): string | null {
    return headingText(this.lines[index] ?? "");
  }

  marker(index: number): string {
    return marker(this.lines[index] ?? "");
  }
}

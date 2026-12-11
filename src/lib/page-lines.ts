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

  heading(index: number): string | null {
    return headingText(this.lines[index] ?? "");
  }

  marker(index: number): string {
    return marker(this.lines[index] ?? "");
  }
}

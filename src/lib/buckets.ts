// A recipe's ingredients, steps, notes, and unused lines are each kept as plain text:
// one item per line, and a line starting "# " is a heading over the items after it.
//
//   # For the crust
//   2 cups flour
//   1 tsp salt
//
// "#10 can of tomatoes" has no space after the "#", so it stays an item.
//
// Among the steps, a line starting "- " is in a list under the step before it:
//
//   Sift together:
//   - 5 cups flour
//   - 2 tsp salt
//
// As sections, such a step is one item, its list on the lines after its first.

import type { Section } from "./types";

export interface Item {
  text: string;
  heading: boolean;
  /** In the list under the step before it. */
  listed?: boolean;
}

const HEADING = /^#\s+(.*)$/;
const LISTED = /^-\s+(.*)$/;

/** The bucket's items. `steps` reads "- " lines as lists under steps; elsewhere they're plain lines. */
export function bucketItems(text: string, steps = false): Item[] {
  return text.split("\n").flatMap((raw): Item[] => {
    const line = raw.trim();
    if (!line) return [];
    const heading = HEADING.exec(line);
    if (heading) return [{ text: heading[1].trim(), heading: true }];
    const listed = steps ? LISTED.exec(line) : null;
    return [listed ? { text: listed[1].trim(), heading: false, listed: true } : { text: line, heading: false }];
  });
}

export function itemsToBucket(items: Item[]): string {
  return items
    .flatMap(({ text, heading, listed }) => {
      const line = text.replace(/\s+/g, " ").trim();
      return line ? [heading ? `# ${line}` : listed ? `- ${line}` : line] : [];
    })
    .join("\n");
}

/** The bucket's items in sections, for showing the recipe. With `steps`, a step's list joins it on lines of its own. */
export function bucketSections(text: string, steps = false): Section[] {
  const sections: Section[] = [];
  let current: Section = { heading: "", items: [] };
  for (const item of bucketItems(text, steps)) {
    if (item.heading) {
      if (current.items.length > 0) sections.push(current);
      current = { heading: item.text, items: [] };
    } else if (item.listed && current.items.length > 0) {
      current.items[current.items.length - 1] += `\n${item.text}`;
    } else {
      current.items.push(item.text);
    }
  }
  if (current.items.length > 0) sections.push(current);
  return sections;
}

export function sectionsToBucket(sections: Section[]): string {
  return itemsToBucket(
    sections.flatMap((s) => [
      ...(s.heading ? [{ text: s.heading, heading: true }] : []),
      ...s.items.flatMap((item) => item.split("\n").map((text, i) => ({ text, heading: false, listed: i > 0 }))),
    ]),
  );
}

import { useSyncExternalStore } from "react";
import { AISLES, placeIngredient, type Aisle } from "./aisles";
import { bucketSections } from "./buckets";
import { lineKeys } from "./openRecipes";
import type { Recipe } from "./types";

/** What she's done to one line of a recipe. The recipe itself never changes. */
interface Mark {
  /** What she typed over it. */
  text?: string;
  /** She has it, or doesn't need it. */
  crossed?: boolean;
}

/** Something on the list that isn't from a recipe. */
interface Extra extends Mark {
  id: string;
  text: string;
}

/** What she calls a group of lines, like "4 lemons", which holds only while the group is the same lines. */
interface GroupName {
  text: string;
  lines: string[];
}

export interface ShoppingList {
  /** The recipes to shop for, in the order they were added. */
  ids: string[];
  /** By recipe, then by line, as `lineKeys` names them, so editing the recipe doesn't move the other lines' marks. */
  marks: Record<string, Record<string, Mark>>;
  extras: Extra[];
  names: Record<string, GroupName>;
}

const KEY = "recipebox.shoppingList";
const EMPTY: ShoppingList = { ids: [], marks: {}, extras: [], names: {} };

export interface Line {
  /** Unlike any other line's on the list. */
  id: string;
  /** Null for something she added herself. */
  recipe: string | null;
  key: string;
  text: string;
  crossed: boolean;
  aisle: Aisle;
  item: string | null;
}

/** The shopping list, kept in `storage` for the next time the app opens. */
export function shoppingListStore(storage: Pick<Storage, "getItem" | "setItem">) {
  let state = EMPTY;
  try {
    const saved = JSON.parse(storage.getItem(KEY) ?? "{}");
    if (Array.isArray(saved.ids)) state = { ...EMPTY, ...saved };
  } catch {
    // Nothing readable was kept, so the list starts empty.
  }
  const listeners = new Set<() => void>();
  const change = (next: Partial<ShoppingList>) => {
    state = { ...state, ...next };
    try {
      storage.setItem(KEY, JSON.stringify(state));
    } catch {
      // Not remembered this time; the list still works.
    }
    for (const tell of listeners) tell();
  };
  const mark = (lines: Line[], mark: Mark) => {
    const marks = { ...state.marks };
    let extras = state.extras;
    for (const { recipe, key } of lines) {
      if (recipe === null) extras = extras.map((e) => (e.id === key ? { ...e, ...mark, text: mark.text ?? e.text } : e));
      else marks[recipe] = { ...marks[recipe], [key]: { ...marks[recipe]?.[key], ...mark } };
    }
    change({ marks, extras });
  };

  return {
    get: () => state,
    subscribe: (tell: () => void) => {
      listeners.add(tell);
      return () => void listeners.delete(tell);
    },
    add: (ids: string[]) => change({ ids: [...new Set([...state.ids, ...ids])] }),
    /** Takes a recipe off, along with what she did to its lines. */
    remove: (id: string) => {
      const { [id]: _, ...marks } = state.marks;
      change({ ids: state.ids.filter((i) => i !== id), marks });
    },
    clear: () => change(EMPTY),
    cross: (lines: Line[], crossed: boolean) => mark(lines, { crossed }),
    /** Without any text, a recipe's line goes back to what the recipe says, and one of her own is gone. */
    edit: (line: Line, text: string) => {
      if (text || line.recipe !== null) mark([line], { text: text || undefined });
      else change({ extras: state.extras.filter((e) => e.id !== line.key) });
    },
    name: (group: Group, text: string) => {
      const { [group.key]: _, ...names } = state.names;
      change({ names: text && text !== group.item ? { ...names, [group.key]: { text, lines: group.lines.map((l) => l.id) } } : names });
    },
    addExtra: (text: string) => change({ extras: [...state.extras, { id: crypto.randomUUID(), text }] }),
    removeExtras: () => change({ extras: [] }),
    /** The list as it is, to put back after clearing it. */
    snapshot: () => {
      const before = state;
      return () => change(before);
    },
  };
}

export const shoppingList = shoppingListStore(localStorage);

export const useShoppingList = () => useSyncExternalStore(shoppingList.subscribe, shoppingList.get);

/** Whether a recipe is on the list. Only a change to that draws the caller again. */
export const useOnShoppingList = (id: string) => useSyncExternalStore(shoppingList.subscribe, () => shoppingList.get().ids.includes(id));

/** A recipe's ingredient lines, as she's left them on the list. */
export function recipeLines(list: ShoppingList, recipe: Pick<Recipe, "id" | "ingredients">): Line[] {
  const sections = bucketSections(recipe.ingredients);
  const marks = list.marks[recipe.id] ?? {};
  return lineKeys(sections).flatMap((keys, s) =>
    keys.map((key, i) => {
      const text = marks[key]?.text ?? sections[s].items[i];
      return { id: `${recipe.id}/${key}`, recipe: recipe.id, key, text, crossed: marks[key]?.crossed ?? false, ...placeIngredient(text) };
    }),
  );
}

export function extraLines(list: ShoppingList): Line[] {
  return list.extras.map((e) => ({ id: `+/${e.id}`, recipe: null, key: e.id, text: e.text, crossed: e.crossed ?? false, aisle: "Other things", item: null }));
}

/** The lines for one thing, kept as the recipes say them: adding them up would mean guessing. */
export interface Group {
  key: string;
  item: string | null;
  /** The thing's name, or hers for it. */
  name: string | null;
  lines: Line[];
}

export function byAisle(lines: Line[], names: ShoppingList["names"]): { aisle: Aisle; groups: Group[] }[] {
  return AISLES.flatMap((aisle) => {
    const groups = new Map<string, Group>();
    for (const line of lines) {
      if (line.aisle !== aisle) continue;
      const key = line.item ?? line.id;
      const group = groups.get(key);
      if (group) group.lines.push(line);
      else groups.set(key, { key, item: line.item, name: line.item, lines: [line] });
    }
    for (const g of groups.values()) {
      const hers = names[g.key];
      if (hers && hers.lines.length === g.lines.length && g.lines.every((l) => hers.lines.includes(l.id))) g.name = hers.text;
    }
    return groups.size ? [{ aisle, groups: [...groups.values()] }] : [];
  });
}

/** Just what's left to buy, for paper and for sending: a lone line stands without its group's name. */
export function toBuy(lines: Line[], names: ShoppingList["names"]): { aisle: Aisle; items: { name: string | null; lines: string[] }[] }[] {
  return byAisle(lines, names).flatMap(({ aisle, groups }) => {
    const items = groups.flatMap((g) => {
      const left = g.lines.filter((l) => !l.crossed).map((l) => l.text);
      if (!left.length) return [];
      return [{ name: left.length > 1 || g.name !== g.item ? g.name : null, lines: left }];
    });
    return items.length ? [{ aisle, items }] : [];
  });
}

/** The list as plain text, for a message or a note. */
export function listText(lines: Line[], names: ShoppingList["names"]): string {
  return toBuy(lines, names)
    .map(({ aisle, items }) => [aisle, ...items.map((i) => `• ${i.name ? `${i.name} (${i.lines.join("; ")})` : i.lines[0]}`)].join("\n"))
    .join("\n\n");
}


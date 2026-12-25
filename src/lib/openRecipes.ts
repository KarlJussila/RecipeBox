import { useSyncExternalStore } from "react";
import type { Section } from "./types";

/** Where she is in a recipe. Lines are kept by their text, so editing one doesn't move the others' marks. */
export interface Place {
  /** The ingredients crossed off, as `lineKeys` names them. */
  checked: string[];
  /** The step she's on. */
  step: string | null;
  scroll: number;
}

export interface OpenRecipes {
  /** In the order they were opened. */
  ids: string[];
  /** The one on screen, or null when it's the library. */
  showing: string | null;
  /** Whether the list is folded away. */
  folded: boolean;
}

const KEY = "recipebox.openRecipes";
const START: Place = { checked: [], step: null, scroll: 0 };

const texts = (list: unknown): string[] => (Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);

/** The recipes she has open and her place in each, kept in `storage` for the next time the app opens. */
export function openRecipesStore(storage: Pick<Storage, "getItem" | "setItem">) {
  let state: OpenRecipes = { ids: [], showing: null, folded: false };
  let places = new Map<string, Place>();
  try {
    const saved = JSON.parse(storage.getItem(KEY) ?? "{}");
    const ids = [...new Set(texts(saved.ids))];
    state = { ids, showing: ids.includes(saved.showing) ? saved.showing : null, folded: saved.folded === true };
    for (const id of ids) {
      const p = saved.places?.[id];
      if (p) places.set(id, { checked: texts(p.checked), step: typeof p.step === "string" ? p.step : null, scroll: Number(p.scroll) || 0 });
    }
  } catch {
    // Nothing readable was kept, so it starts with nothing open.
  }

  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const write = () => {
    clearTimeout(timer);
    timer = undefined;
    try {
      storage.setItem(KEY, JSON.stringify({ ...state, places: Object.fromEntries(places) }));
    } catch {
      // Not remembered this time; the list still works.
    }
  };
  const change = (next: Partial<OpenRecipes>) => {
    state = { ...state, ...next };
    write();
    for (const tell of listeners) tell();
  };

  return {
    get: () => state,
    subscribe: (tell: () => void) => {
      listeners.add(tell);
      return () => void listeners.delete(tell);
    },
    /** Puts a recipe on screen, opening it if it isn't. Null is the library. */
    show: (id: string | null) => {
      if (id === state.showing) return;
      change({ showing: id, ids: id && !state.ids.includes(id) ? [...state.ids, id] : state.ids });
    },
    close: (ids: string[]) => {
      for (const id of ids) places.delete(id);
      change({ ids: state.ids.filter((id) => !ids.includes(id)), showing: state.showing && ids.includes(state.showing) ? null : state.showing });
    },
    fold: (folded: boolean) => change({ folded }),
    place: (id: string): Place => places.get(id) ?? START,
    /** Written a moment later, since scrolling calls this many times a second. */
    keepPlace: (id: string, change: Partial<Place>) => {
      if (!state.ids.includes(id)) return;
      places.set(id, { ...(places.get(id) ?? START), ...change });
      timer ??= setTimeout(write, 200);
    },
    /** Everything open and her place in each, to put back after closing them all. */
    snapshot: () => {
      const before = { ids: state.ids, places: new Map(places) };
      return () => {
        places = new Map([...before.places, ...places]);
        change({ ids: [...before.ids, ...state.ids.filter((id) => !before.ids.includes(id))] });
      };
    },
  };
}

export const openRecipes = openRecipesStore(localStorage);

export const useOpenRecipes = () => useSyncExternalStore(openRecipes.subscribe, openRecipes.get);

/** The recipe to go to when one is closed: the one after it, or else the one before. */
export function nextTo(ids: string[], id: string): string | null {
  const at = ids.indexOf(id);
  return ids[at + 1] ?? ids[at - 1] ?? null;
}

/** A name for each line: its text, numbered when the recipe says the same thing twice. */
export function lineKeys(sections: Section[]): string[][] {
  const seen = new Map<string, number>();
  return sections.map((s) =>
    s.items.map((text) => {
      const n = (seen.get(text) ?? 0) + 1;
      seen.set(text, n);
      return n === 1 ? text : `${text}\n${n}`;
    }),
  );
}

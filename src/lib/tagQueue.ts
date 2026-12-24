// Which recipe is tagged next. Recipes are saved untagged and tagged afterwards, so imports
// never wait on the AI service. Several can be tagged at once. Anything left untagged (offline,
// service hiccup) is retried soon, backing off to every 15 minutes. A recipe whose tags were
// asked for on its own page goes next, whether or not the rest are tagged automatically.

import type { AiSettings } from "./api";

export const MOST_AT_ONCE = 8;
export const tagsAtOnce = (ai: AiSettings | undefined) => Math.min(Math.max(ai?.atOnce ?? 1, 1), MOST_AT_ONCE);

const RETRY_MIN_MS = 60 * 1000;
export const RETRY_MAX_MS = 15 * 60 * 1000;

interface Options {
  /** How many recipes to tag at once. Read again before each recipe, so a change takes effect right away. */
  atOnce: () => number;
  /** A recipe to tag automatically that isn't one of these, or null. Also asked before each recipe. */
  next: (except: string[]) => Promise<string | null>;
  tag: (id: string, asked: boolean) => Promise<void>;
  /** The recipes being tagged, and those asked for that are waiting. */
  onBusy: (ids: Set<string>) => void;
  onError: (e: unknown) => void;
}

export function tagQueue({ atOnce, next, tag, onBusy, onError }: Options) {
  const askedFor: string[] = [];
  const inHand = new Set<string>();
  /** How many loops are taking recipes, each tagging one at a time. */
  let running = 0;
  /** After a failure, only recipes that were asked for are still tried. */
  let failed = false;
  let reporting = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = RETRY_MIN_MS;
  const showBusy = () => onBusy(new Set([...inHand, ...askedFor]));

  const take = async (): Promise<{ id: string; asked: boolean } | null> => {
    for (;;) {
      const asked = askedFor.shift();
      const id = asked ?? (failed ? null : await next([...inHand, ...askedFor]));
      if (!asked) {
        // While this looked, one may have been asked for, or another loop may have failed.
        if (askedFor.length > 0) continue;
        if (!id || failed) return null;
      }
      // Another loop can find the same recipe at the same time.
      if (!id || inHand.has(id)) continue;
      inHand.add(id);
      showBusy();
      return { id, asked: Boolean(asked) };
    }
  };

  const run = async () => {
    try {
      while (running <= atOnce()) {
        const recipe = await take();
        if (!recipe) break;
        try {
          await tag(recipe.id, recipe.asked);
          delay = RETRY_MIN_MS;
        } catch (e) {
          if (recipe.asked || (reporting && !failed)) onError(e);
          failed = true;
        } finally {
          inHand.delete(recipe.id);
          showBusy();
        }
      }
    } finally {
      running--;
      if (running === 0) {
        reporting = false;
        if (askedFor.length > 0) start();
        else if (failed) {
          timer = setTimeout(start, delay);
          delay = Math.min(delay * 2, RETRY_MAX_MS);
        }
      }
    }
  };

  /** Tags whatever is waiting. */
  const start = (opts: { reportErrors?: boolean } = {}) => {
    if (opts.reportErrors) reporting = true;
    if (running === 0) {
      clearTimeout(timer);
      failed = false;
    }
    while (running < atOnce()) {
      running++;
      void run();
    }
  };

  return {
    start,
    /** Tags this recipe next. */
    ask(id: string) {
      askedFor.push(id);
      showBusy();
      start();
    },
  };
}

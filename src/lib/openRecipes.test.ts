import { beforeEach, expect, test, vi } from "vitest";
import { lineKeys, nextTo, openRecipesStore } from "./openRecipes";

let kept: string | null;
const storage = { getItem: () => kept, setItem: (_: string, value: string) => void (kept = value) };
const open = () => openRecipesStore(storage);

beforeEach(() => {
  kept = null;
  vi.useFakeTimers();
});

test("open recipes, the one on screen, and her place in each come back", () => {
  const store = open();
  store.show("chicken");
  store.keepPlace("chicken", { checked: ["1 lemon"], step: "Heat the oven." });
  store.keepPlace("chicken", { scroll: 340 });
  store.show("beans");
  store.show("chicken");
  store.fold(true);
  vi.runAllTimers();

  const later = open();
  expect(later.get()).toEqual({ ids: ["chicken", "beans"], showing: "chicken", folded: true });
  expect(later.place("chicken")).toEqual({ checked: ["1 lemon"], step: "Heat the oven.", scroll: 340 });
  expect(later.place("beans")).toEqual({ checked: [], step: null, scroll: 0 });
});

test("closing a recipe forgets her place in it, even if it scrolls on its way out", () => {
  const store = open();
  store.show("chicken");
  store.keepPlace("chicken", { scroll: 340 });
  store.close(["chicken"]);
  store.keepPlace("chicken", { scroll: 350 });
  vi.runAllTimers();
  expect(open().get().ids).toEqual([]);
  expect(open().place("chicken").scroll).toBe(0);
});

test("closing them all can be undone, keeping what was opened since", () => {
  const store = open();
  store.show("chicken");
  store.keepPlace("chicken", { checked: ["1 lemon"] });
  store.show("beans");
  const undo = store.snapshot();
  store.close(["chicken", "beans"]);
  store.show("galette");
  undo();
  expect(store.get().ids).toEqual(["chicken", "beans", "galette"]);
  expect(store.place("chicken").checked).toEqual(["1 lemon"]);
});

test.each(["not json", "null", '{"ids":"chicken"}', '{"ids":["chicken",3],"places":{"chicken":{"checked":5}}}'])("starts cleanly from %s", (saved) => {
  kept = saved;
  const store = open();
  expect(store.get().showing).toBeNull();
  expect(store.place("chicken").checked).toEqual([]);
});

test("closing a recipe goes to its neighbor", () => {
  expect(nextTo(["a", "b", "c"], "b")).toBe("c");
  expect(nextTo(["a", "b", "c"], "c")).toBe("b");
  expect(nextTo(["a"], "a")).toBeNull();
});

test("a line said twice gets two names, and an edit elsewhere doesn't change either", () => {
  const before = lineKeys([{ heading: "Crust", items: ["1 tsp salt", "2 cups flour"] }, { heading: "Filling", items: ["1 tsp salt"] }]);
  expect(new Set(before.flat()).size).toBe(3);
  const after = lineKeys([{ heading: "Crust", items: ["1 cup butter", "1 tsp salt", "2 cups flour"] }, { heading: "Filling", items: ["1 tsp salt"] }]);
  expect(after[1]).toEqual(before[1]);
});

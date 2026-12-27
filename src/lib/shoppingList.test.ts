import { describe, expect, it } from "vitest";
import { byAisle, extraLines, listText, recipeLines, shoppingListStore, toBuy, type ShoppingList } from "./shoppingList";

function memory(saved?: string) {
  let text = saved ?? null;
  return { getItem: () => text, setItem: (_: string, value: string) => void (text = value) };
}

const PIE = { id: "pie", ingredients: "# Filling\n½ teaspoon lemon zest\n6 apples\n# Crust\n1 cup flour" };
const FISH = { id: "fish", ingredients: "1 pound cod\n1 lemon, juiced\n1 pound cod" };
const all = (list: ShoppingList) => [...list.ids.flatMap((id) => recipeLines(list, id === "pie" ? PIE : FISH)), ...extraLines(list)];
const started = (storage = memory()) => {
  const store = shoppingListStore(storage);
  store.add(["pie", "fish"]);
  return store;
};
const line = (list: ShoppingList, text: string) => all(list).find((l) => l.text === text)!;

describe("the shopping list", () => {
  it("puts lines for the same thing together without adding them up", () => {
    const list = started().get();
    const produce = byAisle(all(list), list.names)[0];
    expect(produce.aisle).toBe("Produce");
    expect(produce.groups.map((g) => [g.name, g.lines.map((l) => l.text)])).toEqual([
      ["Lemons", ["½ teaspoon lemon zest", "1 lemon, juiced"]],
      ["Apples", ["6 apples"]],
    ]);
  });

  it("tells a recipe's repeated lines apart", () => {
    const store = started();
    store.cross([line(store.get(), "1 pound cod")], true);
    expect(recipeLines(store.get(), FISH).map((l) => l.crossed)).toEqual([true, false, false]);
  });

  it("is there the next time the app opens", () => {
    const storage = memory();
    const store = started(storage);
    store.edit(line(store.get(), "6 apples"), "5 pears");
    store.addExtra("Paper towels");
    const again = shoppingListStore(storage).get();
    expect(again).toEqual(store.get());
    expect(line(again, "5 pears").item).toBe("Pears");
  });

  it("starts empty when what was kept can't be read", () => {
    expect(shoppingListStore(memory("{oops")).get().ids).toEqual([]);
    expect(shoppingListStore(memory('{"ids":4}')).get().ids).toEqual([]);
  });

  it("goes back to the recipe's words when an edit is emptied", () => {
    const store = started();
    store.edit(line(store.get(), "6 apples"), "5 pears");
    store.edit(line(store.get(), "5 pears"), "");
    expect(line(store.get(), "6 apples")).toBeDefined();
  });

  it("keeps marks on the other lines when the recipe is edited", () => {
    const store = started();
    store.cross([line(store.get(), "6 apples")], true);
    const edited = recipeLines(store.get(), { ...PIE, ingredients: `2 cups sugar\n${PIE.ingredients}` });
    expect(edited.filter((l) => l.crossed).map((l) => l.text)).toEqual(["6 apples"]);
  });

  it("drops her name for a group once the group changes", () => {
    const store = started();
    const lemons = () => byAisle(all(store.get()), store.get().names)[0].groups[0];
    store.name(lemons(), "2 lemons");
    expect(lemons().name).toBe("2 lemons");
    store.remove("fish");
    expect(lemons().name).toBe("Lemons");
  });

  it("forgets what was done to a recipe's lines when it's taken off", () => {
    const store = started();
    store.cross([line(store.get(), "6 apples")], true);
    const undo = store.snapshot();
    store.remove("pie");
    store.add(["pie"]);
    expect(line(store.get(), "6 apples").crossed).toBe(false);
    undo();
    expect(line(store.get(), "6 apples").crossed).toBe(true);
  });

  it("prints and sends only what's left to buy", () => {
    const store = started();
    store.cross([line(store.get(), "½ teaspoon lemon zest"), line(store.get(), "1 cup flour")], true);
    store.addExtra("Paper towels");
    const list = store.get();
    expect(toBuy(all(list), list.names).map((a) => a.aisle)).toEqual(["Produce", "Meat and fish", "Other things"]);
    expect(listText(all(list), list.names)).toBe(
      "Produce\n• 1 lemon, juiced\n• 6 apples\n\nMeat and fish\n• Cod (1 pound cod; 1 pound cod)\n\nOther things\n• Paper towels",
    );
  });
});

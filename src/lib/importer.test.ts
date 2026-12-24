import { expect, test, vi } from "vitest";

const box = vi.hoisted(() => ({ tags: [] as string[], suggest: vi.fn(), set: vi.fn() }));
vi.mock("./api", () => ({
  api: {
    getRecipe: async () => ({ tags: [...box.tags] }),
    allTags: async () => [],
    setRecipeTags: box.set,
  },
}));
vi.mock("./llm", () => ({ suggestTags: box.suggest }));

import { tagRecipe } from "./importer";

test("the AI's tags join the recipe's own, including changes made while it was choosing", async () => {
  box.tags = ["Soup", "Quick"];
  box.suggest.mockImplementation(async () => {
    box.tags = ["Soup", "Grandma's"];
    return [
      { name: "soup", category: "Dish" },
      { name: "Beef", category: "Ingredient" },
    ];
  });
  expect(await tagRecipe("1", "test/model")).toBe(1);
  expect(box.set).toHaveBeenCalledWith("1", ["Soup", "Grandma's", "Beef"], { Beef: "Ingredient" });
});

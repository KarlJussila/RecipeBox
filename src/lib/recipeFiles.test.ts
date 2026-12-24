import { expect, test, vi } from "vitest";

vi.mock("./api", () => ({ api: {} }));

import { fileNameFor } from "./recipeFiles";

test("names a file after its one recipe, or how many it has", () => {
  const name = (...titles: string[]) => fileNameFor(titles.map((title) => ({ title })));
  expect(name("Mom's Apple Pie")).toBe("Mom's Apple Pie.recipebox");
  expect(name('1/2 Batch: "Best" Cookies?')).toBe("1 2 Batch Best Cookies.recipebox");
  expect(name("...")).toBe("1 recipe.recipebox");
  expect(name("Soup", "Pie")).toBe("2 recipes.recipebox");
});

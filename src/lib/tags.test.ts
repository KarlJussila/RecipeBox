import { expect, test } from "vitest";
import { findTags } from "./tags";

test("a typed name finds the tags it could mean", () => {
  const tags = ["Egg", "Eggplant", "Gluten-Free", "Pie", "Sweet Potato", "Potato"].map((name) => ({ name, category: null }));
  const found = (typed: string) => findTags(tags, typed).map((t) => t.name);
  expect(found("  ")).toHaveLength(6);
  expect(found("eg")).toEqual(["Egg", "Eggplant"]);
  expect(found("Eggs")).toEqual(["Egg"]);
  expect(found("gluten free")).toEqual(["Gluten-Free"]);
  expect(found("potatoes")).toEqual(["Potato"]);
  expect(found("magpie")).toEqual([]);
});

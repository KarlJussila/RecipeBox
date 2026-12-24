import { expect, test } from "vitest";
import { bucketItems, bucketSections, sectionsToBucket } from "./buckets";

const STEPS = "# Bread\nSift together:\n- 5 cups flour\n- 2 tsp salt\nBake it.";

test("keeps a step's list under it, one line each", () => {
  const sections = [{ heading: "Bread", items: ["Sift together:\n5 cups flour\n2 tsp salt", "Bake it."] }];
  expect(sectionsToBucket(sections)).toBe(STEPS);
  expect(bucketSections(STEPS, true)).toEqual(sections);
});

test("reads a dash as a list only among the steps", () => {
  expect(bucketItems("- 2 eggs")).toEqual([{ text: "- 2 eggs", heading: false }]);
  expect(bucketSections("- 2 eggs\n- 1 cup milk")).toEqual([{ heading: "", items: ["- 2 eggs", "- 1 cup milk"] }]);
  // A list line with no step above it is a step.
  expect(bucketSections("# Bread\n- Knead it.", true)).toEqual([{ heading: "Bread", items: ["Knead it."] }]);
});

import { describe, expect, it } from "vitest";
import { placeIngredient } from "./aisles";

const at = (line: string) => {
  const { aisle, item } = placeIngredient(line);
  return `${aisle}: ${item}`;
};

describe("placeIngredient", () => {
  it.each([
    ["3 tablespoons lemon juice (from 1 lemon)", "Produce: Lemons"],
    ["2 garlic cloves, minced", "Produce: Garlic"],
    ["2 cloves garlic", "Produce: Garlic"],
    ["½ teaspoon ground cloves", "Pantry: Cloves"],
    ["2 cups chicken broth", "Pantry: Broth"],
    ["1 pound boneless, skinless chicken thighs", "Meat and fish: Chicken"],
    ["4 tablespoons unsalted butter", "Dairy and eggs: Butter"],
    ["½ cup smooth peanut butter", "Pantry: Peanut butter"],
    ["1 large eggplant", "Produce: Eggplant"],
    ["4 ounces feta cheese, crumbled", "Dairy and eggs: Feta"],
    ["Pinch of red-pepper flakes", "Pantry: Red pepper flakes"],
    ["1 red bell pepper, diced", "Produce: Bell peppers"],
    ["½ cup brown sugar", "Pantry: Brown sugar"],
    ["1 tablespoon toasted sesame oil", "Pantry: Sesame oil"],
  ])("%s", (line, place) => expect(at(line)).toBe(place));

  it("keeps what's on most kitchen shelves apart", () => {
    expect(at("Kosher salt and freshly ground black pepper")).toBe("Basics: Salt and pepper");
    expect(at("¼ cup extra-virgin olive oil")).toBe("Basics: Olive oil");
    expect(at("1 cup/125 grams all-purpose flour")).toBe("Basics: Flour");
    expect(at("2 tablespoons warm water")).toBe("Basics: Water");
  });

  it("finds the same thing in another part of the shop", () => {
    expect(at("1 (28-ounce) can whole peeled tomatoes")).toBe("Pantry: Canned tomatoes");
    expect(at("1 cup frozen peas")).toBe("Frozen: Frozen peas");
    expect(at("1 cup corn kernels (fresh or frozen)")).toBe("Produce: Corn");
    expect(at("1 teaspoon dried oregano")).toBe("Pantry: Dried oregano");
  });

  it("leaves what it doesn't know under other things", () => {
    expect(at("1 tube luster dust")).toBe("Other things: null");
  });
});

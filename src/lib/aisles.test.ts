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

  it.each([
    ["2 tablespoons tomato paste", "Pantry: Tomato paste"],
    ["2 cups tomato purée", "Pantry: Canned tomatoes"],
    ["¾ cup pumpkin purée", "Pantry: Canned pumpkin"],
    ["1 teaspoon lemon extract", "Pantry: Lemon extract"],
    ["1 can cherry pie filling", "Pantry: Cherry pie filling"],
    ["1 can orange juice concentrate", "Pantry: Orange juice concentrate"],
    ["1 can frozen orange juice concentrate", "Frozen: Frozen orange juice concentrate"],
    ["1 packet onion soup mix", "Pantry: Onion soup"],
    ["1 (10-ounce) can cream of chicken soup", "Pantry: Chicken soup"],
    ["1 cup mushroom stock", "Pantry: Broth"],
    ["1 (8-ounce) bottle clam juice", "Pantry: Clam juice"],
    ["2 teaspoons rose water", "Pantry: Rose water"],
    ["2 cups canned fried onions", "Pantry: Canned onions"],
    ["1 cup French fried onions", "Pantry: French fried onions"],
    ["1 cup pasta sauce", "Pantry: Tomato sauce"],
    ["1 tablespoon tamarind paste", "Pantry: null"],
  ])("keeps what's made from a thing apart from it: %s", (line, place) => expect(at(line)).toBe(place));

  it("still buys the thing itself when the cook does the work", () => {
    expect(at("½ cup orange juice")).toBe("Produce: Oranges");
    expect(at("3 garlic cloves, mashed to a paste")).toBe("Produce: Garlic");
    expect(at("1 teaspoon grated ginger or ginger paste")).toBe("Produce: Ginger");
    expect(at("5 ounces baby lettuce mix")).toBe("Produce: Lettuce");
    expect(at("2 tablespoons crispy fried shallots")).toBe("Produce: Shallots");
    expect(at("1 cup fried onions")).toBe("Produce: Onions");
    expect(at("1 teaspoon sea salt flakes")).toBe("Basics: Salt and pepper");
  });

  it("leaves out what the thing is packed in", () => {
    expect(at("6 sun-dried tomatoes in oil, drained")).toBe("Pantry: Sun-dried tomatoes");
    expect(at("4 anchovies packed in oil")).toBe("Pantry: Anchovies");
  });

  it("leaves what it doesn't know under other things", () => {
    expect(at("1 tube luster dust")).toBe("Other things: null");
  });
});

import { expect, test } from "vitest";
import { splitAmounts } from "./ingredients";
import { headlineCase } from "./extract/text";

// Amounts are marked with brackets.
test.each([
  "[2 cups] flour",
  "[1 ½ teaspoons] baking powder",
  "[1 1/2 cups] ([360 grams]) flour",
  "[1 (28-ounce; 800g) can] tomatoes",
  "[2 to 3 tablespoons] butter",
  "[½ cup] sugar",
  "[4] large eggs",
  "Kosher salt",
  "[About 2 cups] water",
  "[1/2 pound] ([225g]) chicken livers",
  "[3/4 cup] milk",
  // Past the start of the line.
  "[12 ounces/340 grams] cranberries",
  "Peel (orange part only) and juice of [1] orange (about [½ cup])",
  "[1 cup] plus [2 tablespoons/150 grams] all-purpose flour",
  "[½ cup to ¾ cup/100 to 150 grams] sugar, to taste",
  "[1 or 2] limes",
  "[1] large shallot or [½] red onion",
  "[3 tablespoons] lime juice (from [2] limes)",
  "[1 teaspoon] yeast dissolved in [2 tablespoons] water",
  "[2 heads] broccoli, [1 pound] each, cut into bite-size florets",
  // Sizes, temperatures, and kinds aren't amounts.
  "[4] carrots, peeled and cut into 2-inch pieces",
  "[1] rutabaga, peeled and cut into 12 to 16 pieces, about a pound",
  "[2] onions, cut into 3 or 4 wedges",
  "[2 sticks] butter in 8 pieces",
  "[3 pounds] eggplant, cut into ¼-inch- to ½-inch-thick planks",
  "[1] 4- to 5-pound boneless pork shoulder, cut into 4 pieces",
  "[1] 8-ounce/226 grams block cream cheese",
  "[1] 14-ounce can chickpeas, drained",
  "[1] snack-size (2-by-3-inch) sheet nori",
  "[2-inch] piece of ginger, finely grated",
  "[¾ cup] whole or 2 percent milk",
  "[1 cup] buttermilk, warmed to 100 degrees",
  "[¾ cup/180 milliliters] lukewarm water (105 to 115 degrees)",
  "[1 pound] shrimp (18 to 20 count)",
  "[2] leeks (see Tip 2), thinly sliced",
  "[¼ cup] dried apricots, soaked for ½ hour",
  "[153 grams] 00 flour ([1 cup] plus [1 tablespoon])",
])("%s", (marked) => {
  const parts = splitAmounts(marked.replace(/[[\]]/g, ""));
  expect(parts.map((p) => (p.amount ? `[${p.text}]` : p.text)).join("")).toBe(marked);
});

test("headline case for lowercase blog titles", () => {
  expect(headlineCase("mom's apple cake")).toBe("Mom's Apple Cake");
  expect(headlineCase("tomato sauce with onion and butter")).toBe("Tomato Sauce with Onion and Butter");
  expect(headlineCase("the best pancakes")).toBe("The Best Pancakes");
});

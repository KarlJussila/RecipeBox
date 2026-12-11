import { beforeEach, expect, test, vi } from "vitest";

type Reply = { text: string; endJob: boolean };
const bridge = vi.hoisted(() => ({
  /** As with Tauri events, every job's listener hears every call. */
  listeners: new Set<(event: { payload: unknown }) => void>(),
  run: vi.fn(),
  replies: [] as Reply[],
  waiting: new Map<string, (reply: Reply) => void>(),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_event: string, callback: (event: { payload: unknown }) => void) => {
    bridge.listeners.add(callback);
    return () => { bridge.listeners.delete(callback); };
  },
}));
vi.mock("./api", () => ({
  api: {
    opencodeRun: bridge.run,
    resolveToolCall: (call: string, reply: Reply) => {
      bridge.replies.push(reply);
      bridge.waiting.get(call)?.(reply);
      bridge.waiting.delete(call);
    },
  },
}));

import { headingText } from "./page-lines";
import { readPage } from "./reader";
import { layOut, splitIngredients } from "./layout";

const llm = { provider: "opencode" as const, model: "test/model", baseUrl: "", apiKey: "" };
beforeEach(() => {
  vi.clearAllMocks();
  bridge.replies = [];
});

const PAGE = `My grandmother made this every Sunday, and the crust is the best part.
## Grandma's Cream Pie
### Pie Crust
- 4 cups flour
- 2 tsp salt
1. Mix the flour and salt.
1. Bake for 20 minutes.
### Filling
- 2 cups sugar
- 3 cups milk
1. Cook until thick, then pour into the crust.
Keeps for three days in the fridge.
Comments
Lovely pie!`;

type Call = [name: string, args: unknown];

/**
 * A model that makes each job's calls in turn, and stops when a reply ends its job or it runs out
 * of calls. As opencode does, a job a reply didn't end comes back with its session.
 */
function model(...jobs: Call[][]) {
  bridge.run.mockImplementation(async (job: { id: string }) => {
    for (const [name, args] of jobs.shift() ?? []) {
      const reply = await new Promise<Reply>((resolve) => {
        const payload = { job: job.id, call: crypto.randomUUID(), name, arguments: args };
        bridge.waiting.set(payload.call, resolve);
        bridge.listeners.forEach((listener) => listener({ payload }));
      });
      if (reply.endJob) return { text: "", session: null };
    }
    return { text: "", session: "ses_1" };
  });
}


// PAGE's lines in page.md: 1 the story, 2 the name, 3 and 8 the parts' headings, 4–5 and 9–10 ingredients,
// 6–7 and 11 steps, 12 the note, 13–14 comments.
const pie = (): Call[] => [
  ["set_recipe_details", { name: "Grandma's Cream Pie", servings: "Serves 8" }],
  ["put_lines", { bucket: "ingredients", lines: "3-5, 8-10" }],
  ["put_lines", { bucket: "steps", lines: "6-7, 11" }],
  ["put_lines", { bucket: "notes", lines: "12" }],
  ["put_lines", { bucket: "description", lines: "1" }],
];

test("sorts a recipe into its buckets, and ends the job when the model's turn ends", async () => {
  model(pie());
  const reading = await readPage(llm, PAGE, null, null);
  expect(reading?.recipe).toEqual({
    title: "Grandma's Cream Pie",
    description: "My grandmother made this every Sunday, and the crust is the best part.",
    servings: "8",
    prepMinutes: null,
    cookMinutes: null,
    totalMinutes: null,
    ingredients: [{ heading: "Pie Crust", items: ["4 cups flour", "2 tsp salt"] }, { heading: "Filling", items: ["2 cups sugar", "3 cups milk"] }],
    instructions: [
      { heading: "Pie Crust", items: ["Mix the flour and salt.", "Bake for 20 minutes."] },
      { heading: "Filling", items: ["Cook until thick, then pour into the crust."] },
    ],
    tips: [{ heading: "", items: ["Keeps for three days in the fridge."] }],
    unused: "Comments\nLovely pie!",
  });
  expect(reading).toMatchObject({ ingredientLines: [3, 4, 8, 9], stepLines: [5, 6, 10], tipLines: [11], descriptionLines: [0] });
  expect(bridge.run).toHaveBeenCalledTimes(1);
  expect(bridge.run.mock.calls[0][0]).toMatchObject({ agent: "recipebox-reader", files: { "page.md": PAGE + "\n" } });
  expect(bridge.replies.every((r) => !r.endJob)).toBe(true);
});

test("shows each put's lines by number and first few words", async () => {
  model(pie());
  await readPage(llm, PAGE, null, null);
  expect(bridge.replies[0].text).toBe("Saved. Name: Grandma's Cream Pie. Serves: Serves 8. Prep: -. Cook: -. Total: -.");
  expect(bridge.replies[1].text).toBe(
    "ingredients now has lines 3–5, 8–10:\nline 3: ### Pie Crust (a heading)\nline 4: - 4 cups flour\nline 5: - 2 tsp salt\n" +
      "line 8: ### Filling (a heading)\nline 9: - 2 cups sugar\nline 10: - 3 cups milk",
  );
  expect(bridge.replies[4].text).toBe("description now has lines 1:\nline 1: My grandmother made this every Sunday, and the …");
});

test("checks one bucket at a time in full, with every line that isn't in another bucket in unused", async () => {
  model([
    ...pie().slice(0, 4),
    ["check_bucket", { bucket: "ingredients" }],
    ["check_bucket", { bucket: "description" }],
    ["check_bucket", { bucket: "unused" }],
  ]);
  await readPage(llm, PAGE, null, null);
  expect(bridge.replies.slice(4, 7).map((r) => r.text)).toEqual([
    "In ingredients:\nline 3: ### Pie Crust (a heading)\nline 4: - 4 cups flour\nline 5: - 2 tsp salt\n" +
      "line 8: ### Filling (a heading)\nline 9: - 2 cups sugar\nline 10: - 3 cups milk",
    "description is empty.",
    "In unused:\nline 1: My grandmother made this every Sunday, and the crust is the best part.\n" +
      "line 2: ## Grandma's Cream Pie\nline 13: Comments\nline 14: Lovely pie!",
  ]);
});

test("shows the name's line in the bucket it was put in, though the recipe leaves it out", async () => {
  model([
    ["put_lines", { bucket: "description", lines: "1-2" }],
    ["set_recipe_details", { name: "Grandma's Cream Pie" }],
    ["check_bucket", { bucket: "description" }],
    ...pie().slice(1, 3),
  ]);
  const reading = await readPage(llm, PAGE, null, null);
  expect(bridge.replies[2].text).toBe(
    "In description:\nline 1: My grandmother made this every Sunday, and the crust is the best part.\nline 2: ## Grandma's Cream Pie (a heading)",
  );
  expect(reading?.descriptionLines).toEqual([0]);
});

test("sets a bucket to exactly the lines put, taking them out of any other", async () => {
  const page = "Cake\n- 1 cup flour\n- 1 egg\n1. Mix.\n1. Bake.\nLet cool before frosting.\nPosted by Nettie";
  model([
    ["put_lines", { bucket: "ingredients", lines: "2-4" }],
    ["put_lines", { bucket: "steps", lines: "4-6" }],
    ["put_lines", { bucket: "ingredients", lines: "2-3" }],
    ["put_lines", { bucket: "steps", lines: "4-5" }],
    ["set_recipe_details", { name: "Cake" }],
  ]);
  const reading = await readPage(llm, page, null, null);
  expect(bridge.replies[1].text).toContain("Taken out of ingredients: lines 4.");
  expect(bridge.replies[2].text).toBe("Nothing changed. ingredients already has exactly lines 2–3.");
  expect(bridge.replies[3].text).toContain("No longer in steps: lines 6.");
  expect(reading).toMatchObject({ ingredientLines: [1, 2], stepLines: [3, 4], tipLines: [] });
});

test("empties a bucket with none, and takes lines out of every bucket through unused", async () => {
  const page = "Cake\n- 1 cup flour\n1. Mix.\nLet cool.\nPosted by Nettie";
  model([
    ["set_recipe_details", { name: "Cake" }],
    ["put_lines", { bucket: "ingredients", lines: "2" }],
    ["put_lines", { bucket: "steps", lines: "3-5" }],
    ["put_lines", { bucket: "notes", lines: "4" }],
    ["put_lines", { bucket: "unused", lines: "5" }],
    ["put_lines", { bucket: "notes", lines: "none" }],
    ["put_lines", { bucket: "unused", lines: "5" }],
  ]);
  const reading = await readPage(llm, page, null, null);
  expect(bridge.replies.slice(4).map((r) => r.text)).toEqual([
    "Taken out of steps: lines 5.",
    "notes is empty now.\n\nNo longer in notes: lines 4.",
    "Nothing changed. Lines 5 aren't in any bucket.",
  ]);
  expect(reading).toMatchObject({ ingredientLines: [1], stepLines: [2], tipLines: [] });
});

test("takes the lines however the model writes them", async () => {
  const page = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}.`).join("\n");
  model([
    ["set_recipe_details", { name: "Line 1" }],
    ["put_lines", { bucket: "steps", lines: "8 - 9, 17–19 and 24" }],
    ["put_lines", { bucket: "notes", lines: "lines 25 to 26; 28" }],
  ]);
  const reading = await readPage(llm, page, null, null);
  expect(reading).toMatchObject({ stepLines: [7, 8, 16, 17, 18, 23], tipLines: [24, 25, 27] });
});

test("sends back lines it can't read, a line page.md doesn't have, and a range given last line first", async () => {
  model([
    ["set_recipe_details", { name: "Grandma's Cream Pie" }],
    ["put_lines", { bucket: "steps", lines: "the steps" }],
    ["put_lines", { bucket: "steps", lines: "6-20" }],
    ["put_lines", { bucket: "steps", lines: "11-6" }],
    ["put_lines", { bucket: "recipe", lines: "6" }],
  ]);
  await readPage(llm, PAGE, null, null);
  expect(bridge.replies.slice(1, 5).map((r) => r.text)).toEqual([
    `"the steps" isn't a list of line numbers. Give them like "8-9, 17-19, 24".`,
    "page.md has no line 20. Its lines are numbered 1 to 14.",
    "Line 6 comes before line 11. Give the first line first.",
    `There's no bucket called "recipe". The buckets are ingredients, steps, notes, description, unused.`,
  ]);
});

test("tells a model that stops before the recipe is saved what's missing, once, in the same session", async () => {
  model(pie().slice(0, 1), pie().slice(1));
  const reading = await readPage(llm, PAGE, null, null);
  expect(bridge.run).toHaveBeenCalledTimes(2);
  expect(bridge.run.mock.calls[0][0].session).toBeUndefined();
  const second = bridge.run.mock.calls[1][0];
  expect(second.message).toBe("The recipe isn't saved yet. Nothing is in ingredients or steps yet. Carry on from where you stopped.");
  expect(second.session).toBe("ses_1");
  expect(second.files).toEqual({ "page.md": PAGE + "\n" });
  expect(reading?.descriptionLines).toEqual([0]);
});

test("sorts lines before the name, and asks for a name a recipe lacks", async () => {
  model(pie().slice(1), pie().slice(0, 1));
  const reading = await readPage(llm, PAGE, null, null);
  expect(bridge.run.mock.calls[1][0].message).toBe("The recipe isn't saved yet. It has no name yet. Carry on from where you stopped.");
  expect(reading?.recipe.title).toBe("Grandma's Cream Pie");
  expect(reading).toMatchObject({ ingredientLines: [3, 4, 8, 9], descriptionLines: [0] });
});

test("takes a model that saves nothing at its word that the page has no recipe", async () => {
  model([]);
  expect(await readPage(llm, PAGE, null, null)).toBeNull();
  expect(bridge.run).toHaveBeenCalledTimes(1);
});

test("saves a name copied with a slip as the page writes it", async () => {
  const page = "### CARROT CAKE WITH CREAM CHEESE FROSTING\n- 1 cup flour\n1. Bake.";
  model([["set_recipe_details", { name: "CARROT CAKE WITH CREAM CHESTE FROSTING" }], ["put_lines", { bucket: "ingredients", lines: "2" }]]);
  const reading = await readPage(llm, page, null, null);
  expect(bridge.replies[0].text).toContain(`The page writes the name "CARROT CAKE WITH CREAM CHEESE FROSTING", so it's saved that way.`);
  expect(reading?.recipe.title).toBe("CARROT CAKE WITH CREAM CHEESE FROSTING");
});

test("sends back a name the page doesn't have with the closest words, keeps it when sent again, and takes one from the page title", async () => {
  model([
    ["set_recipe_details", { name: "Nana's Pie" }],
    ["set_recipe_details", { name: "Nana's Pie" }],
    ["set_recipe_details", { name: "Cream Pie" }],
    ...pie().slice(1),
  ]);
  const reading = await readPage(llm, PAGE, "Cream Pie | Recipes", null);
  expect(bridge.replies[0].text).toMatch(/^page\.md doesn't have "Nana's Pie" in it, and it isn't the page title\. The closest words on the page are:\nline 2: /);
  expect(bridge.replies[1].text).toContain("Name: Nana's Pie.");
  expect(reading?.recipe.title).toBe("Cream Pie");
});

test("notes a recipe name that only appears as a link", async () => {
  const page = "Sugar Cookies\n- 2 cups flour\n1. Mix and bake.\nSource: Soft Sugar Cookies";
  model([["set_recipe_details", { name: "Soft Sugar Cookies" }], ["set_recipe_details", { name: "Sugar Cookies" }], ["put_lines", { bucket: "steps", lines: "3" }]]);
  const reading = await readPage(llm, page, null, null, { links: [[], [], [], ["Soft Sugar Cookies"]] });
  expect(bridge.replies[0].text).toContain(`"Soft Sugar Cookies" only appears on the page as a link to another page.`);
  expect(bridge.replies[1].text).not.toContain("only appears");
  expect(reading?.recipe.title).toBe("Sugar Cookies");
});

test("leaves yields and links out of the parts, and the recipe's name out of every bucket", async () => {
  const page = "Pancakes\n- 1 cup flour\nMakes 8 pancakes\n1. Mix.\nhttps://example.com/pancakes\n1. Fry.";
  model([
    ["put_lines", { bucket: "ingredients", lines: "1-3" }],
    ["put_lines", { bucket: "steps", lines: "4-6" }],
    ["set_recipe_details", { name: "Pancakes" }],
  ]);
  const reading = await readPage(llm, page, null, null);
  expect(bridge.replies[0].text).toBe(
    "ingredients now has lines 1–2:\nline 1: Pancakes\nline 2: - 1 cup flour\n\nLeft out:\nline 3: Makes 8 pancakes (a yield, servings, or a link, so left out)",
  );
  expect(reading).toMatchObject({ ingredientLines: [1], stepLines: [3, 5] });
});

test("keeps a bold first step as a step, and a # heading as a heading", async () => {
  const page = "Cookies\n- 1 cup flour\n**Preheat the oven.**\nBake.\n## Notes, tips, and variations\nUse butter.\nChill the dough.\n## Comments";
  model([
    ["set_recipe_details", { name: "Cookies" }],
    ["put_lines", { bucket: "ingredients", lines: "2" }],
    ["put_lines", { bucket: "steps", lines: "3-4" }],
    ["put_lines", { bucket: "notes", lines: "5-7" }],
  ]);
  const reading = await readPage(llm, page, null, null);
  expect(reading).toMatchObject({ stepLines: [2, 3], tipLines: [5, 6] });
  expect(reading?.recipe.tips).toEqual([{ heading: "Notes, tips, and variations", items: ["Use butter.", "Chill the dough."] }]);
});

test("keeps a step that ends in a colon as a step", async () => {
  const page = "Bread\n- 2 cups flour\n- 1 tsp soda\nSift together:\nflour and soda\nPlace in a large bowl:\nthe sifted flour\nBake 1 hour.";
  model([
    ["set_recipe_details", { name: "Bread" }],
    ["put_lines", { bucket: "ingredients", lines: "2-3" }],
    ["put_lines", { bucket: "steps", lines: "4-8" }],
  ]);
  const reading = await readPage(llm, page, null, null);
  expect(reading).toMatchObject({ stepLines: [3, 4, 5, 6, 7] });
  expect(reading?.recipe.instructions).toEqual([{ heading: "", items: ["Sift together:", "flour and soda", "Place in a large bowl:", "the sifted flour", "Bake 1 hour."] }]);
});

test("keeps a heading that only names the part as a heading, even first", async () => {
  const page = "Soup\n- 1 onion\n**Preparation**\n1. Chop the onion.\n1. Simmer.\n**Notes**\nIt freezes well.";
  model([
    ["set_recipe_details", { name: "Soup" }],
    ["put_lines", { bucket: "ingredients", lines: "2" }],
    ["put_lines", { bucket: "steps", lines: "3-5" }],
    ["put_lines", { bucket: "notes", lines: "6-7" }],
  ]);
  const reading = await readPage(llm, page, null, null);
  expect(bridge.replies[2].text).toContain("line 3: **Preparation** (a heading)");
  expect(reading).toMatchObject({ stepLines: [3, 4], tipLines: [6] });
  expect(reading?.recipe.instructions).toEqual([{ heading: "", items: ["Chop the onion.", "Simmer."] }]);
});

test("keeps the description above the ingredients, whichever is put first", async () => {
  const page = "We spent August at the lake.\nMy aunt made this cake every summer there.\nLake Cake\n- 1 cup flour\n1. Mix and bake.\nIt keeps a week.";
  model([
    ["set_recipe_details", { name: "Lake Cake" }],
    ["put_lines", { bucket: "description", lines: "1-2, 6" }],
    ["put_lines", { bucket: "ingredients", lines: "4" }],
    ["put_lines", { bucket: "description", lines: "2, 6" }],
    ["put_lines", { bucket: "steps", lines: "5" }],
  ]);
  const reading = await readPage(llm, page, null, null);
  expect(bridge.replies[2].text).toContain("Taken out of description, since they're below the ingredients now: lines 6.");
  expect(bridge.replies[3].text).toContain("Left out:\nline 6: It keeps a week. (below the ingredients, so not description)");
  expect(reading?.descriptionLines).toEqual([1]);
  expect(reading?.recipe.description).toBe("My aunt made this cake every summer there.");
});

test("adds an ingredient named inside a sentence as its own words", async () => {
  const page = "Custard\n- 1 cup sugar\nCream the sugar with butter, then add 1 cup milk and 2 eggs.";
  model([
    ["set_recipe_details", { name: "Custard" }],
    ["put_lines", { bucket: "ingredients", lines: "2" }],
    ["add_ingredient", { line: 3, text: "1 cup milk" }],
    ["add_ingredient", { line: 3, text: "2 egs" }],
    ["add_ingredient", { line: 3, text: "3 cups cream" }],
    ["add_ingredient", { line: 3, text: "1 cup milk" }],
    ["put_lines", { bucket: "steps", lines: "3" }],
    ["check_bucket", { bucket: "ingredients" }],
  ]);
  const reading = await readPage(llm, page, null, null);
  expect(bridge.replies.slice(2, 6).map((r) => r.text)).toEqual([
    "Added to ingredients, from line 3: 1 cup milk",
    "Added to ingredients, from line 3, as the page writes it: 2 eggs",
    `The page's line 3: Cream the sugar with butter, then add 1 cup milk and 2 eggs. doesn't have "3 cups cream" in it. Copy the ingredient's words from that line.`,
    `Nothing changed. "1 cup milk" from line 3 is already in ingredients.`,
  ]);
  expect(bridge.replies[7].text).toBe("In ingredients:\nline 2: - 1 cup sugar\nline 3: 1 cup milk (inside the sentence)\nline 3: 2 eggs (inside the sentence)");
  expect(reading?.recipe.ingredients).toEqual([{ heading: "", items: ["1 cup sugar", "1 cup milk", "2 eggs"] }]);
  expect(reading?.recipe.instructions).toEqual([{ heading: "", items: ["Cream the sugar with butter, then add 1 cup milk and 2 eggs."] }]);
  expect(reading?.ingredientParts).toEqual([2]);
});

test("splits a line of ingredients run together", () => {
  expect(splitIngredients("1-2 lb. ground beef 2 eggs 1/2 c. milk breadcrumbs")).toEqual(["1-2 lb. ground beef", "2 eggs", "1/2 c. milk breadcrumbs"]);
  expect(splitIngredients("1 1/2 cups flour")).toEqual(["1 1/2 cups flour"]);
  expect(splitIngredients("1 cup sugar plus 2 tablespoons")).toEqual(["1 cup sugar plus 2 tablespoons"]);
  expect(splitIngredients("2 teaspoons baking soda, dissolved in 1/2 c buttermilk")).toEqual(["2 teaspoons baking soda, dissolved in 1/2 c buttermilk"]);
  expect(splitIngredients("1 (14 ounce) can tomatoes")).toEqual(["1 (14 ounce) can tomatoes"]);
  expect(splitIngredients("Juice of 1 lemon")).toEqual(["Juice of 1 lemon"]);
});

test("reads headings the way pages write them", () => {
  expect(headingText("**For the croutons:**")).toBe("For the croutons");
  expect(headingText("## Ingredients")).toBe("");
  expect(headingText("Cream filling:")).toBe("Cream filling");
  expect(headingText("Mix the flour and salt.")).toBeNull();
});

test("keeps the lines the reader left out near the recipe, for the cook to move in", async () => {
  const page = "Cookies\nThese are soft and chewy, and they keep for days.\n- 2 cups flour\n1. Mix and bake.\n1. Cool on a rack.\nTip: They freeze well.\n### Comments\nYum!";
  model([
    ["set_recipe_details", { name: "Cookies" }],
    ["put_lines", { bucket: "ingredients", lines: "3" }],
    ["put_lines", { bucket: "steps", lines: "4" }],
    ["put_lines", { bucket: "notes", lines: "6" }],
    ["put_lines", { bucket: "description", lines: "2" }],
  ]);
  const recipe = (await readPage(llm, page, null, null))!.recipe;
  expect(recipe.description).toBe("These are soft and chewy, and they keep for days.");
  expect(recipe.instructions).toEqual([{ heading: "", items: ["Mix and bake."] }]);
  expect(recipe.tips).toEqual([{ heading: "Tip", items: ["They freeze well."] }]);
  // The comments start at a heading, so they're left out.
  expect(recipe.unused).toBe("Cool on a rack.");
});

const lay = (lines: string[], parts: Partial<Record<"ingredientLines" | "stepLines" | "tipLines", number[]>>, titleLine: number | null = null) =>
  layOut({ lines, ingredientLines: [], stepLines: [], tipLines: [], descriptionLines: [], titleLine, quotes: [], ...parts });

test("puts steps under a heading only when each part has its own steps", () => {
  // Like Mom's Apple Cake: two ingredient parts, then all the steps.
  const cake = lay(
    ["**Apple Cake**", "**For the apples**", "- 6 apples", "**For the cake**", "- 2 cups flour", "1. Toss the apples.", "1. Bake."],
    { ingredientLines: [2, 4], stepLines: [5, 6] },
    0,
  );
  expect(cake.ingredients.map((s) => s.heading)).toEqual(["For the apples", "For the cake"]);
  expect(cake.instructions).toEqual([{ heading: "", items: ["Toss the apples.", "Bake."] }]);
  expect(cake.unused).toBe("");
});

test("puts a heading over a part's ingredients and its steps in both", () => {
  const pie = lay(["### Crust", "- 1 cup flour", "1. Roll it out.", "### Filling", "- 2 eggs", "1. Whisk the eggs."], {
    ingredientLines: [1, 4],
    stepLines: [2, 5],
  });
  expect(pie.ingredients.map((s) => s.heading)).toEqual(["Crust", "Filling"]);
  expect(pie.instructions).toEqual([
    { heading: "Crust", items: ["Roll it out."] },
    { heading: "Filling", items: ["Whisk the eggs."] },
  ]);
});

test("keeps unused headings as plain lines, and stops after the recipe at a heading or fifteen lines", () => {
  const lines = ["Soup", "### Extras", "Serve with bread.", "- 1 onion", "1. Simmer.", ...Array.from({ length: 20 }, (_, i) => `Line ${i}`)];
  const soup = lay(lines, { ingredientLines: [3], stepLines: [4] }, 0);
  expect(soup.unused.split("\n").slice(0, 2)).toEqual(["Extras", "Serve with bread."]);
  expect(soup.unused.split("\n").at(-1)).toBe("Line 14");
});

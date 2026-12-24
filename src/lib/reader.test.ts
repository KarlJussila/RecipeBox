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
import { reader as say } from "./messages";
import { readPage, servingsGiven } from "./reader";
import { layOut, splitIngredients } from "./layout";

const MODEL = "test/model";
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
Keeps for three days in the fridge. Serves 8.
Comments
Lovely pie!`;

type Call = [name: string, args: unknown];

// Replies are compared to the messages in reader.md, so rewording one doesn't break a test.
const HEADING = say("put: heading");
/** The reply to a set_category call that did just what was asked, with the lines as it shows them. */
const put = (category: string, numbers: string, ...lines: string[]) => say("put", { category, numbers, lines: lines.join("\n") });
/** The reply to a set_recipe_details call that saved everything. */
const saved = (details: Partial<Record<"name" | "servings" | "prep" | "cook" | "total", string>>) =>
  say("set", { details: say("details", { name: "-", servings: "-", prep: "-", cook: "-", total: "-", ...details }) });
const together = (...messages: string[]) => messages.join("\n\n");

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
  ["set_category", { category: "ingredients", lines: "3-5, 8-10" }],
  ["set_category", { category: "steps", lines: "6-7, 11" }],
  ["set_category", { category: "notes", lines: "12" }],
  ["set_category", { category: "description", lines: "1" }],
];

test("sorts a recipe into its categories, and ends the job when the model's turn ends", async () => {
  model(pie());
  const reading = await readPage(MODEL, PAGE, null, null);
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
    tips: [{ heading: "", items: ["Keeps for three days in the fridge. Serves 8."] }],
    unused: "Comments\nLovely pie!",
  });
  expect(reading).toMatchObject({ ingredientLines: [3, 4, 8, 9], stepLines: [5, 6, 10], tipLines: [11], descriptionLines: [0] });
  expect(bridge.run).toHaveBeenCalledTimes(1);
  expect(bridge.run.mock.calls[0][0]).toMatchObject({ agent: "recipebox-reader", files: { "page.md": PAGE + "\n" } });
  expect(bridge.replies.every((r) => !r.endJob)).toBe(true);
});

test("shows each put's lines by number and first few words", async () => {
  model(pie());
  await readPage(MODEL, PAGE, null, null);
  expect(bridge.replies[0].text).toBe(saved({ name: "Grandma's Cream Pie", servings: "8" }));
  expect(bridge.replies[1].text).toBe(
    put(
      "ingredients", "3–5, 8–10",
      `line 3: ### Pie Crust ${HEADING}`, "line 4: - 4 cups flour", "line 5: - 2 tsp salt",
      `line 8: ### Filling ${HEADING}`, "line 9: - 2 cups sugar", "line 10: - 3 cups milk",
    ),
  );
  expect(bridge.replies[4].text).toBe(put("description", "1", "line 1: My grandmother made this every Sunday, and the …"));
});

test("checks one category at a time in full", async () => {
  model([
    ...pie().slice(0, 4),
    ["check_category", { category: "ingredients" }],
    ["check_category", { category: "description" }],
  ]);
  await readPage(MODEL, PAGE, null, null);
  expect(bridge.replies.slice(4, 6).map((r) => r.text)).toEqual([
    say("check", {
      category: "ingredients",
      lines:
        `line 3: ### Pie Crust ${HEADING}\nline 4: - 4 cups flour\nline 5: - 2 tsp salt\n` +
        `line 8: ### Filling ${HEADING}\nline 9: - 2 cups sugar\nline 10: - 3 cups milk`,
    }),
    say("check: empty", { category: "description" }),
  ]);
});

test("shows the name's line in the category it was put in, though the recipe leaves it out", async () => {
  model([
    ["set_category", { category: "description", lines: "1-2" }],
    ["set_recipe_details", { name: "Grandma's Cream Pie" }],
    ["check_category", { category: "description" }],
    ...pie().slice(1, 3),
  ]);
  const reading = await readPage(MODEL, PAGE, null, null);
  expect(bridge.replies[2].text).toBe(
    say("check", {
      category: "description",
      lines: `line 1: My grandmother made this every Sunday, and the crust is the best part.\nline 2: ## Grandma's Cream Pie ${HEADING}`,
    }),
  );
  expect(reading?.descriptionLines).toEqual([0]);
});

test("keeps a description that has the recipe's name in it, when no line is just the name", async () => {
  model([
    ["set_recipe_details", { name: "Family sugar cookie recipe" }],
    ["set_category", { category: "description", lines: "1" }],
    ["set_category", { category: "ingredients", lines: "4" }],
    ["set_category", { category: "steps", lines: "6" }],
  ]);
  const page = "A family sugar cookie recipe passed down from generation to generation.\nRecipe Source: Grandma\n## ingredients\n- 1 cup milk\n## instructions\n1. Roll out the dough.";
  const reading = await readPage(MODEL, page, null, null);
  expect(reading?.recipe.description).toBe("A family sugar cookie recipe passed down from generation to generation.");
  expect(reading?.recipe.unused).toContain("Recipe Source: Grandma");
});

test("replaces a category's lines, taking them out of any other but ingredients and steps", async () => {
  const page = "Cake\n- 1 cup flour\n- 1 egg\n1. Mix.\n1. Bake.\nLet cool before frosting.\nPosted by Nettie";
  model([
    ["set_category", { category: "ingredients", lines: "2-4" }],
    ["set_category", { category: "steps", lines: "4-6" }],
    ["set_category", { category: "ingredients", lines: "2-3" }],
    ["set_category", { category: "notes", lines: "6" }],
    ["set_category", { category: "steps", lines: "4-5" }],
    ["set_recipe_details", { name: "Cake" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  expect(bridge.replies[1].text).toBe(put("steps", "4–6", "line 4: 1. Mix.", "line 5: 1. Bake.", "line 6: Let cool before frosting."));
  expect(bridge.replies[2].text).toContain(say("dropped", { category: "ingredients", lines: "4" }));
  expect(bridge.replies[3].text).toContain(say("taken", { from: "steps", lines: "6" }));
  expect(bridge.replies[4].text).toBe(say("put: already", { category: "steps", lines: "4–5" }));
  expect(reading).toMatchObject({ ingredientLines: [1, 2], stepLines: [3, 4], tipLines: [5] });
});

test("keeps a step's ingredients in both, and lists them under it", async () => {
  const page = "Cake\nSift together:\n2 cups flour\n1 tsp salt\nAdd the eggs and bake.";
  model([
    ["set_recipe_details", { name: "Cake" }],
    ["set_category", { category: "ingredients", lines: "2-4" }],
    ["set_category", { category: "steps", lines: "2-5" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  expect(reading?.recipe.ingredients).toEqual([{ heading: "Sift together", items: ["2 cups flour", "1 tsp salt"] }]);
  expect(reading?.recipe.instructions).toEqual([{ heading: "", items: ["Sift together:\n2 cups flour\n1 tsp salt", "Add the eggs and bake."] }]);
});

test("leaves out servings the page doesn't give and saves the rest, unless the model sends them again", async () => {
  const page = "Cake\nServes six to 8\n- 1 cup flour\n1. Mix.";
  model([
    ["set_recipe_details", { name: "Cake", servings: "8-12", cookMinutes: 60 }],
    ["set_recipe_details", { servings: "6-8" }],
    ["set_recipe_details", { servings: "4" }],
    ["set_recipe_details", { servings: "4" }],
    ["set_category", { category: "ingredients", lines: "3" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  const notOnPage = (servings: string) => say("servings: not on the page", { servings });
  const cake = (servings: string) => saved({ name: "Cake", servings, cook: "60 minutes" });
  expect(bridge.replies.slice(0, 4).map((r) => r.text)).toEqual([
    together(cake("-"), notOnPage("8-12")),
    cake("6-8"),
    together(cake("6-8"), notOnPage("4")),
    cake("4"),
  ]);
  expect(reading?.recipe.servings).toBe("4");
});

test("saves servings as a number, and never a yield or a size, even sent twice", async () => {
  const page = "Pie\nMakes 1 (9-inch) pie, six large servings\n- 1 cup flour\n1. Mix.";
  model([
    ["set_recipe_details", { name: "Pie", servings: "1 (9-inch) pie" }],
    ["set_recipe_details", { servings: "1 (9-inch) pie" }],
    ["set_recipe_details", { servings: "six large servings" }],
    ["set_recipe_details", { servings: "1 pie", cookMinutes: 60 }],
    ["set_category", { category: "ingredients", lines: "3" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  const refused = (servings: string) => say("servings: not a number", { servings });
  expect(bridge.replies.slice(0, 4).map((r) => r.text)).toEqual([
    together(saved({ name: "Pie" }), refused("1 (9-inch) pie")),
    together(saved({ name: "Pie" }), refused("1 (9-inch) pie")),
    saved({ name: "Pie", servings: "6" }),
    together(saved({ name: "Pie", servings: "6", cook: "60 minutes" }), refused("1 pie")),
  ]);
  expect(reading?.recipe.servings).toBe("6");
});

// Every kind of servings models have sent.
test.each([
  ["10", "10"],
  ["4-6", "4-6"],
  ["8 - 10", "8-10"],
  ["6 to 8", "6-8"],
  ["8 to 10 people", "8-10"],
  ["Serves 8", "8"],
  ["Servings: 4", "4"],
  ["Yield: 4 servings", "4"],
  ["6 large servings", "6"],
  ["six large", "6"],
  ["a family of 5", "5"],
  ['["8 - 10"]', "8-10"],
  ['["six large"]', "6"],
  [["10"], "10"],
  [6, "6"],
  ["None specified", null],
  ["Not stated", null],
  ["null", null],
  ["", null],
  [null, null],
  ["1 pie", undefined],
  ["one 9-inch pie", undefined],
  ["1 lg loaf or 2 sm loaves", undefined],
  ["several dozen", undefined],
  ['two 9" pie crusts', undefined],
  ['8" (20cm) cake tins', undefined],
  ["9x5x2 1/2 loaf pans or 1 9x13x2 pan (serves 8-10)", undefined],
  ["4.02MB ∙ PDF file", undefined],
  ["Makes 16", undefined],
])("takes servings of %j as %j", (given, servings) => {
  expect(servingsGiven(given)).toBe(servings);
});

test("tells a model putting ingredients about the ones added from sentences, which stay", async () => {
  const page = "Bread\n- 2 cups flour\nBeat 2 eggs, then bake.";
  model([
    ["set_recipe_details", { name: "Bread" }],
    ["add_ingredient", { line: 3, text: "2 eggs" }],
    ["set_category", { category: "ingredients", lines: "2" }],
    ["set_category", { category: "ingredients", lines: "2" }],
    ["set_category", { category: "steps", lines: "3" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  const kept = say("put: added kept", { lines: "line 3: 2 eggs" });
  expect(bridge.replies[2].text).toBe(together(put("ingredients", "2", "line 2: - 2 cups flour"), kept));
  expect(bridge.replies[3].text).toBe(together(say("put: already", { category: "ingredients", lines: "2" }), kept));
  expect(reading?.recipe.ingredients).toEqual([{ heading: "", items: ["2 cups flour", "2 eggs"] }]);
});

test("points out a line ending in a colon right above put lines that's in no category", async () => {
  const page = "Bread\nSift together:\n2 cups flour\n1 tsp salt\nIngredients:\n2 eggs\nBake it.";
  model([
    ["set_recipe_details", { name: "Bread" }],
    ["set_category", { category: "ingredients", lines: "3-4, 6" }],
    ["set_category", { category: "steps", lines: "2, 7" }],
  ]);
  await readPage(MODEL, page, null, null);
  expect(bridge.replies[1].text).toBe(
    together(
      put("ingredients", "3–4, 6", "line 3: 2 cups flour", "line 4: 1 tsp salt", "line 6: 2 eggs"),
      say("put: colon above", { line: "2", next: "3", text: "Sift together:" }),
    ),
  );
  expect(bridge.replies[2].text).toBe(put("steps", "2, 7", "line 2: Sift together:", "line 7: Bake it."));
});

test("empties a category with none", async () => {
  const page = "Cake\n- 1 cup flour\n1. Mix.\nLet cool.\nPosted by Nettie";
  model([
    ["set_recipe_details", { name: "Cake" }],
    ["set_category", { category: "ingredients", lines: "2" }],
    ["set_category", { category: "steps", lines: "3-4" }],
    ["set_category", { category: "notes", lines: "4" }],
    ["set_category", { category: "notes", lines: "none" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  expect(bridge.replies.slice(4).map((r) => r.text)).toEqual([
    together(say("put: empty", { category: "notes" }), say("dropped", { category: "notes", lines: "4" })),
  ]);
  expect(reading).toMatchObject({ ingredientLines: [1], stepLines: [2], tipLines: [] });
});

test("takes the lines however the model writes them", async () => {
  const page = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}.`).join("\n");
  model([
    ["set_recipe_details", { name: "Line 1" }],
    ["set_category", { category: "steps", lines: "8 - 9, 17–19 and 24" }],
    ["set_category", { category: "notes", lines: "lines 25 to 26; 28" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  expect(reading).toMatchObject({ stepLines: [7, 8, 16, 17, 18, 23], tipLines: [24, 25, 27] });
});

test("sends back lines it can't read, a line page.md doesn't have, and a range given last line first", async () => {
  model([
    ["set_recipe_details", { name: "Grandma's Cream Pie" }],
    ["set_category", { category: "steps", lines: "the steps" }],
    ["set_category", { category: "steps", lines: "6-20" }],
    ["set_category", { category: "steps", lines: "11-6" }],
    ["set_category", { category: "recipe", lines: "6" }],
  ]);
  await readPage(MODEL, PAGE, null, null);
  expect(bridge.replies.slice(1, 5).map((r) => r.text)).toEqual([
    say("lines: unreadable", { lines: "the steps" }),
    say("no such line", { line: "20", count: "14" }),
    say("range: backwards", { first: "11", last: "6" }),
    say("category: unknown", { category: "recipe", categories: "ingredients, steps, notes, description" }),
  ]);
});

test("tells a model that stops before the recipe is saved what's missing, once, in the same session", async () => {
  model(pie().slice(0, 1), pie().slice(1));
  const reading = await readPage(MODEL, PAGE, null, null);
  expect(bridge.run).toHaveBeenCalledTimes(2);
  expect(bridge.run.mock.calls[0][0].session).toBeUndefined();
  const second = bridge.run.mock.calls[1][0];
  expect(second.message).toBe(say("not finished", { missing: say("missing: parts") }));
  expect(second.session).toBe("ses_1");
  expect(second.files).toEqual({ "page.md": PAGE + "\n" });
  expect(reading?.descriptionLines).toEqual([0]);
});

test("sorts lines before the name, and asks for a name a recipe lacks", async () => {
  model(pie().slice(1), pie().slice(0, 1));
  const reading = await readPage(MODEL, PAGE, null, null);
  expect(bridge.run.mock.calls[1][0].message).toBe(say("not finished", { missing: say("missing: name") }));
  expect(reading?.recipe.title).toBe("Grandma's Cream Pie");
  expect(reading).toMatchObject({ ingredientLines: [3, 4, 8, 9], descriptionLines: [0] });
});

test("takes a model that saves nothing at its word that the page has no recipe", async () => {
  model([]);
  expect(await readPage(MODEL, PAGE, null, null)).toBeNull();
  expect(bridge.run).toHaveBeenCalledTimes(1);
});

test("saves a name copied with a slip as the page writes it", async () => {
  const page = "### CARROT CAKE WITH CREAM CHEESE FROSTING\n- 1 cup flour\n1. Bake.";
  model([["set_recipe_details", { name: "CARROT CAKE WITH CREAM CHESTE FROSTING" }], ["set_category", { category: "ingredients", lines: "2" }]]);
  const reading = await readPage(MODEL, page, null, null);
  expect(bridge.replies[0].text).toContain(say("name: as the page writes it", { name: "CARROT CAKE WITH CREAM CHEESE FROSTING" }));
  expect(reading?.recipe.title).toBe("CARROT CAKE WITH CREAM CHEESE FROSTING");
});

test("sends back a name the page doesn't have with the closest words, keeps it when sent again, and takes one from the page title", async () => {
  model([
    ["set_recipe_details", { name: "Nana's Pie" }],
    ["set_recipe_details", { name: "Nana's Pie" }],
    ["set_recipe_details", { name: "Cream Pie" }],
    ...pie().slice(1),
  ]);
  const reading = await readPage(MODEL, PAGE, "Cream Pie | Recipes", null);
  expect(bridge.replies[0].text).toContain(say("name: not on the page", { name: "Nana's Pie", closest: "line 2: " }));
  expect(bridge.replies[1].text).toBe(saved({ name: "Nana's Pie" }));
  expect(reading?.recipe.title).toBe("Cream Pie");
});

test("notes a recipe name that only appears as a link", async () => {
  const page = "Sugar Cookies\n- 2 cups flour\n1. Mix and bake.\nSource: Soft Sugar Cookies";
  model([["set_recipe_details", { name: "Soft Sugar Cookies" }], ["set_recipe_details", { name: "Sugar Cookies" }], ["set_category", { category: "steps", lines: "3" }]]);
  const reading = await readPage(MODEL, page, null, null, { links: [[], [], [], ["Soft Sugar Cookies"]] });
  expect(bridge.replies[0].text).toContain(say("name: only a link", { name: "Soft Sugar Cookies" }));
  expect(bridge.replies[1].text).toBe(saved({ name: "Sugar Cookies" }));
  expect(reading?.recipe.title).toBe("Sugar Cookies");
});

test("leaves yields and links out of the parts, and the recipe's name out of every category", async () => {
  const page = "Pancakes\n- 1 cup flour\nMakes 8 pancakes\n1. Mix.\nhttps://example.com/pancakes\n1. Fry.";
  model([
    ["set_category", { category: "ingredients", lines: "1-3" }],
    ["set_category", { category: "steps", lines: "4-6" }],
    ["set_recipe_details", { name: "Pancakes" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  expect(bridge.replies[0].text).toBe(
    together(
      put("ingredients", "1–2", "line 1: Pancakes", "line 2: - 1 cup flour"),
      say("left out", { lines: `line 3: Makes 8 pancakes ${say("put: aside")}` }),
    ),
  );
  expect(reading).toMatchObject({ ingredientLines: [1], stepLines: [3, 5] });
});

test("keeps a bold first step as a step, and a # heading as a heading", async () => {
  const page = "Cookies\n- 1 cup flour\n**Preheat the oven.**\nBake.\n## Notes, tips, and variations\nUse butter.\nChill the dough.\n## Comments";
  model([
    ["set_recipe_details", { name: "Cookies" }],
    ["set_category", { category: "ingredients", lines: "2" }],
    ["set_category", { category: "steps", lines: "3-4" }],
    ["set_category", { category: "notes", lines: "5-7" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  expect(reading).toMatchObject({ stepLines: [2, 3], tipLines: [5, 6] });
  expect(reading?.recipe.tips).toEqual([{ heading: "Notes, tips, and variations", items: ["Use butter.", "Chill the dough."] }]);
});

test("keeps a step that ends in a colon as a step", async () => {
  const page = "Bread\n- 2 cups flour\n- 1 tsp soda\nSift together:\nflour and soda\nPlace in a large bowl:\nthe sifted flour\nBake 1 hour.";
  model([
    ["set_recipe_details", { name: "Bread" }],
    ["set_category", { category: "ingredients", lines: "2-3" }],
    ["set_category", { category: "steps", lines: "4-8" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  expect(reading).toMatchObject({ stepLines: [3, 4, 5, 6, 7] });
  expect(reading?.recipe.instructions).toEqual([{ heading: "", items: ["Sift together:", "flour and soda", "Place in a large bowl:", "the sifted flour", "Bake 1 hour."] }]);
});

test("keeps a heading that only names the part as a heading, even first", async () => {
  const page = "Soup\n- 1 onion\n**Preparation**\n1. Chop the onion.\n1. Simmer.\n**Notes**\nIt freezes well.";
  model([
    ["set_recipe_details", { name: "Soup" }],
    ["set_category", { category: "ingredients", lines: "2" }],
    ["set_category", { category: "steps", lines: "3-5" }],
    ["set_category", { category: "notes", lines: "6-7" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  expect(bridge.replies[2].text).toContain(`line 3: **Preparation** ${HEADING}`);
  expect(reading).toMatchObject({ stepLines: [3, 4], tipLines: [6] });
  expect(reading?.recipe.instructions).toEqual([{ heading: "", items: ["Chop the onion.", "Simmer."] }]);
});

test("keeps the description above the ingredients, whichever is put first", async () => {
  const page = "We spent August at the lake.\nMy aunt made this cake every summer there.\nLake Cake\n- 1 cup flour\n1. Mix and bake.\nIt keeps a week.";
  model([
    ["set_recipe_details", { name: "Lake Cake" }],
    ["set_category", { category: "description", lines: "1-2, 6" }],
    ["set_category", { category: "ingredients", lines: "4" }],
    ["set_category", { category: "description", lines: "2, 6" }],
    ["set_category", { category: "steps", lines: "5" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  expect(bridge.replies[2].text).toContain(say("description: below the ingredients", { lines: "6" }));
  expect(bridge.replies[3].text).toContain(say("left out", { lines: `line 6: It keeps a week. ${say("put: below the ingredients")}` }));
  expect(reading?.descriptionLines).toEqual([1]);
  expect(reading?.recipe.description).toBe("My aunt made this cake every summer there.");
});

test("adds an ingredient named inside a sentence as its own words", async () => {
  const page = "Custard\n- 1 cup sugar\nCream the sugar with butter, then add 1 cup milk and 2 eggs.";
  model([
    ["set_recipe_details", { name: "Custard" }],
    ["set_category", { category: "ingredients", lines: "2" }],
    ["add_ingredient", { line: 3, text: "1 cup milk" }],
    ["add_ingredient", { line: 3, text: "2 egs" }],
    ["add_ingredient", { line: 3, text: "3 cups cream" }],
    ["add_ingredient", { line: 3, text: "1 cup milk" }],
    ["set_category", { category: "steps", lines: "3" }],
    ["check_category", { category: "ingredients" }],
  ]);
  const reading = await readPage(MODEL, page, null, null);
  expect(bridge.replies.slice(2, 6).map((r) => r.text)).toEqual([
    say("add", { line: "3", words: "1 cup milk" }),
    say("add: as the page writes it", { line: "3", words: "2 eggs" }),
    say("add: not on the line", { line: "line 3: Cream the sugar with butter, then add 1 cup milk and 2 eggs.", words: "3 cups cream" }),
    say("add: already", { line: "3", words: "1 cup milk" }),
  ]);
  expect(bridge.replies[7].text).toBe(
    say("check", {
      category: "ingredients",
      lines: `line 2: - 1 cup sugar\nline 3: 1 cup milk ${say("in a sentence")}\nline 3: 2 eggs ${say("in a sentence")}`,
    }),
  );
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
    ["set_category", { category: "ingredients", lines: "3" }],
    ["set_category", { category: "steps", lines: "4" }],
    ["set_category", { category: "notes", lines: "6" }],
    ["set_category", { category: "description", lines: "2" }],
  ]);
  const recipe = (await readPage(MODEL, page, null, null))!.recipe;
  expect(recipe.description).toBe("These are soft and chewy, and they keep for days.");
  expect(recipe.instructions).toEqual([{ heading: "", items: ["Mix and bake."] }]);
  expect(recipe.tips).toEqual([{ heading: "Tip", items: ["They freeze well."] }]);
  // The comments start at a heading, so they're left out.
  expect(recipe.unused).toBe("Cool on a rack.");
});

const lay = (lines: string[], parts: Partial<Record<"ingredientLines" | "stepLines" | "tipLines", number[]>>, titleLine: number | null = null) =>
  layOut({ lines, ingredientLines: [], stepLines: [], tipLines: [], descriptionLines: [], titleLine, quotes: [], ...parts });

test("lists the ingredients and amounts after a step ending in a colon under it", () => {
  const bread = lay(
    ["Sift together:", "5 cups flour", "2 tsp salt", "Place in a large bowl:", "5 eggs, beaten lightly", "Mix them.", "Stir:", "Then bake it."],
    { ingredientLines: [4], stepLines: [0, 1, 2, 3, 4, 5, 6, 7] },
  );
  expect(bread.instructions).toEqual([
    { heading: "", items: ["Sift together:\n5 cups flour\n2 tsp salt", "Place in a large bowl:\n5 eggs, beaten lightly", "Mix them.", "Stir:", "Then bake it."] },
  ]);
});

test("lists the ingredients right after a step ending in a colon under it, though they aren't steps", () => {
  const bread = lay(["Place in a bowl:", "5 eggs", "1 cup sugar", "Mix them."], { ingredientLines: [1, 2], stepLines: [0, 3] });
  expect(bread.ingredients).toEqual([{ heading: "Place in a bowl", items: ["5 eggs", "1 cup sugar"] }]);
  expect(bread.instructions).toEqual([{ heading: "", items: ["Place in a bowl:\n5 eggs\n1 cup sugar", "Mix them."] }]);
});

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

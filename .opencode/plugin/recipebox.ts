// Recipe Box's tools. The model reads the page from page.md with OpenCode's own read and grep tools,
// and sorts the recipe's lines into the buckets Recipe Box keeps it in, by their line numbers in
// page.md. Each call goes to the app, which checks it against the page and replies with what it did or
// what to fix.
import type { Plugin } from "@opencode/plugin"

type Property = Record<string, unknown>
const text = (description: string): Property => ({ type: "string", description })
const line = (description: string): Property => ({ type: "integer", minimum: 1, description })
const object = (properties: Record<string, Property>, required: string[]): Property =>
  ({ type: "object", properties, required, additionalProperties: false })
const minutes = (description: string): Property => ({ anyOf: [{ type: "integer", exclusiveMinimum: 0 }, { type: "null" }], description })

interface RecipeTool {
  name: string
  description: string
  properties: Record<string, Property>
  required: string[]
}
const tools: RecipeTool[] = [
  // Reading a page (agent/recipebox-reader.md and skills/recipe-buckets).
  { name: "put_lines",
    description: "Puts lines of page.md in one of the recipe's buckets, taking them out of the bucket they were in.",
    properties: {
      bucket: { type: "string", enum: ["ingredients", "steps", "notes", "description", "unused"], description: "The bucket to put the lines in. Put lines in unused to take them out of the recipe" },
      lines: text(`The lines' numbers in page.md, like "8-9, 17-19, 24"`),
      words: { type: "array", description: "Only for ingredients named inside a sentence instead of on lines of their own",
        items: object({ line: line("The sentence's line number"), words: text("The ingredient with its amount, copied from the sentence") }, ["line", "words"]) },
    },
    required: ["bucket"] },
  { name: "set_recipe_details",
    description: "Saves the recipe's name, and how many it serves and how long it takes, as the page states them.",
    properties: {
      name: text("The recipe's name, as the page writes it"),
      servings: { type: ["string", "null"], description: `How many people it serves, like "4" or "6 to 8". Leave it out if the page doesn't say` },
      prepMinutes: minutes("Preparation time in minutes"),
      cookMinutes: minutes("Cooking or baking time in minutes"),
      totalMinutes: minutes("Total time in minutes, only if the page states a total"),
    },
    required: [] },
  { name: "check_bucket",
    description: "Shows the lines in a bucket.",
    properties: {
      bucket: { type: "string", enum: ["ingredients", "steps", "notes", "description", "unused"], description: "The bucket to show" },
    },
    required: ["bucket"] },
  { name: "finish_recipe",
    description: "Ends the job.",
    properties: {}, required: [] },

  // Tagging (agent/recipebox-tagger.md).
  { name: "set_tags",
    description: "Saves the fitting tags from the list, replacing any saved before.",
    properties: { tags: { type: "array", items: { type: "string" } } }, required: ["tags"] },
]

async function call(name: string, input: unknown) {
  const response = await fetch(process.env.RECIPEBOX_TOOL_URL!, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.RECIPEBOX_JOB}` },
    body: JSON.stringify({ name, arguments: input }),
  })
  if (!response.ok) throw new Error(`Recipe Box couldn't run ${name} (${response.status})`)
  const { text } = (await response.json()) as { text: string }
  return { content: text }
}

const RecipeBoxPlugin: Plugin.Plugin = {
  id: "recipebox",
  async setup(context) {
    await context.tool.transform((editor) => {
      for (const tool of tools) {
        editor.add({
          name: tool.name,
          description: tool.description,
          input: { type: "object", properties: tool.properties, required: tool.required, additionalProperties: false },
          options: { codemode: false },
          execute: (input) => call(tool.name, input),
        })
      }
    })
  },
}

export default RecipeBoxPlugin

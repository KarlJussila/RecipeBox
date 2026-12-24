// Recipe Box's tools. The model reads the page from page.md with OpenCode's own read and grep tools,
// and sorts the recipe's lines into the categories Recipe Box keeps it in, by their line numbers in
// page.md. Each call goes to the app, which checks it against the page and replies with what it did or
// what to fix.
import type { Plugin } from "@opencode/plugin"

type Property = Record<string, unknown>
const text = (description: string): Property => ({ type: "string", description })
const line = (description: string): Property => ({ type: "integer", minimum: 1, description })
const minutes = (description: string): Property => ({ anyOf: [{ type: "integer", exclusiveMinimum: 0 }, { type: "null" }], description })

interface RecipeTool {
  name: string
  description: string
  properties: Record<string, Property>
  required: string[]
}
const tools: RecipeTool[] = [
  // Reading a page (agent/recipebox-reader.md).
  { name: "set_category",
    description: "Replaces the lines in a category of the recipe with these lines from page.md.",
    properties: {
      category: { type: "string", enum: ["ingredients", "steps", "notes", "description"], description: "The category to set" },
      lines: text(`Line numbers in page.md, like "8-9, 17-19, 24", or "none" to empty the category`),
    },
    required: ["category", "lines"] },
  { name: "add_ingredient",
    description: "Adds an ingredient that is written in prose, rather than on its own line.",
    properties: {
      line: line("The line number in page.md it's written on"),
      text: text("The ingredient and its amount, copied as written"),
    },
    required: ["line", "text"] },
  { name: "set_recipe_details",
    description: "Sets the recipe name, servings, and/or cook time.",
    properties: {
      name: text("The recipe's name, as the page writes it"),
      servings: { type: ["string", "null"], description: `The number of servings (like "4" or "6-8"). Leave out if the page doesn't specify.` },
      prepMinutes: minutes("Prep time in minutes. Leave out if the page doesn't specify."),
      cookMinutes: minutes("Cook time in minutes. Leave out if the page doesn't specify."),
      totalMinutes: minutes("Total time in minutes. Leave out if the page doesn't specify."),
    },
    required: [] },
  { name: "check_category",
    description: "Shows the lines in a category.",
    properties: {
      category: { type: "string", enum: ["ingredients", "steps", "notes", "description"], description: "The category to show" },
    },
    required: ["category"] },

  // Tagging (agent/recipebox-tagger.md).
  { name: "set_tags",
    description: "Saves the fitting tags from the list, replacing any saved before.",
    properties: { tags: { type: "array", items: { type: "string" } } }, required: ["tags"] },
]

async function call(name: string, input: unknown, session: string) {
  const response = await fetch(process.env.RECIPEBOX_TOOL_URL!, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.RECIPEBOX_TOOL_KEY}` },
    body: JSON.stringify({ session, name, arguments: input }),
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
          execute: (input, { sessionID }) => call(tool.name, input, sessionID),
        })
      }
    })
    // OpenCode offers its skill tool even to an agent that denies every tool, and Recipe Box has no skills.
    await context.session.hook("context", (event) => {
      delete event.tools.skill
    })
  },
}

export default RecipeBoxPlugin

// The AI service: picks tags, and runs the jobs that read recipes from pages
// without structured data (see reader.ts).
//
// Every job runs through opencode (see src-tauri/src/opencode.rs), with either
// opencode's own models (OpenCode Zen's free ones by default) or an
// OpenAI-compatible service that Recipe Box adds to opencode as a provider.
// What the model reads is in .opencode: the agents' instructions, the tools in its
// plugin, and the questions and replies in messages. The model hands back its
// result through those tools, and the app answers each call here: it checks the
// result and explains any problem so the model can correct itself.

import { listen } from "@tauri-apps/api/event";
import { api, type JobEnd, type LlmSettings, type ToolCall, type ToolResult } from "./api";
import { AI_CATEGORY_NAMES, TIME_TAG, type Tag } from "./tags";
import { bucketItems, bucketSections } from "./buckets";
import { tagger as say } from "./messages";

export const DEFAULT_OPENCODE_MODEL = "opencode/mimo-v2.6-flash-free";
export const DEFAULT_LLM: LlmSettings = { provider: "opencode", baseUrl: "", apiKey: "", model: DEFAULT_OPENCODE_MODEL };

/** Saved settings, or the opencode default when nothing has been set up. */
export function effectiveLlm(llm: LlmSettings | undefined): LlmSettings {
  return llm ? { ...DEFAULT_LLM, ...llm } : DEFAULT_LLM;
}

export function llmConfigured(llm: LlmSettings | undefined): llm is LlmSettings {
  if (!llm?.model.trim()) return false;
  return llm.provider === "opencode" || Boolean(llm.baseUrl.trim());
}

// ---------------------------------------------------------------------------
// Jobs and tools

/** What the model reads back from a tool, and whether that ends the job. */
export type ToolReply = string | ToolResult;

/**
 * The app's side of one of the tools in .opencode/plugin/recipebox.ts. The plugin
 * declares each tool's input, and OpenCode checks calls against it.
 */
export interface Tool {
  name: string;
  /** Returns the model's answer, or throws to tell the model what to fix. */
  run: (args: never) => ToolReply | Promise<ToolReply>;
  /** A successful call is the job's answer, so the job ends without the model's closing reply. */
  ends: boolean;
}

export function tool<A>(name: string, run: (args: A) => ToolReply | Promise<ToolReply>, { ends = false } = {}): Tool {
  return { name, run: run as Tool["run"], ends };
}

/** The tool's answer, or what went wrong, which the model reads either way. */
async function answer(tool: Tool | undefined, args: unknown): Promise<ToolResult> {
  if (!tool) return { text: "Unknown tool", endJob: false };
  try {
    const reply = await tool.run(args as never);
    return typeof reply === "string" ? { text: reply, endJob: tool.ends } : reply;
  } catch (e) {
    return { text: e instanceof Error ? e.message : String(e), endJob: false };
  }
}

/**
 * Sends a message to one of the agents in .opencode/agent, in a new opencode session or
 * in `session`, answering its tool calls with `tools`. Returns the model's closing words
 * and its session, which are empty when a tool's answer ended the job.
 */
export async function runJob(
  llm: LlmSettings,
  agent: string,
  message: string,
  tools: Tool[],
  { files, session }: { files?: Record<string, string>; session?: string } = {},
): Promise<JobEnd> {
  const id = crypto.randomUUID();
  const unlisten = await listen<ToolCall>("ai-tool-call", ({ payload }) => {
    if (payload.job !== id) return;
    void answer(
      tools.find((t) => t.name === payload.name),
      payload.arguments,
    ).then((result) => api.resolveToolCall(payload.call, result));
  });
  try {
    return await api.opencodeRun({
      id,
      model: llm.model.trim(),
      service: llm.provider === "api" ? { baseUrl: llm.baseUrl.trim(), apiKey: llm.apiKey.trim() } : null,
      agent,
      message,
      files,
      session,
    });
  } finally {
    unlisten();
  }
}

// ---------------------------------------------------------------------------
// Tagging

export interface TaggableRecipe {
  title: string;
  description: string;
  /** Bucket text, as a recipe keeps it. */
  ingredients: string;
  instructions: string;
  keywords: string[];
}

export interface SuggestedTag {
  name: string;
  category: string;
}

export async function suggestTags(llm: LlmSettings, recipe: TaggableRecipe, collectionTags: Tag[]): Promise<SuggestedTag[]> {
  // The model chooses only from the collection's tags in the AI's categories.
  // Occasion and uncategorized tags are the cook's alone.
  const offered = new Map(
    collectionTags
      .filter((t) => t.category && AI_CATEGORY_NAMES.includes(t.category) && !TIME_TAG.test(t.name))
      .map((t) => [t.name.toLowerCase(), { name: t.name, category: t.category! }]),
  );
  let chosen: SuggestedTag[] | null = null;

  const tools = [
    tool("set_tags", ({ tags }: { tags: string[] }) => {
      const unknown = tags.filter((name) => !offered.has(name.trim().toLowerCase()));
      const result = [...new Set(tags.map((name) => name.trim().toLowerCase()))].flatMap((key) => offered.get(key) ?? []);
      const problems = unknown.map((tag) => say("not a listed tag", { tag }));
      if (problems.length > 0) throw new Error(say("not saved", { problems: problems.join("\n") }));
      chosen = result;
      return say("saved", { tags: result.map((t) => t.name).join(", ") });
    }, { ends: true }),
  ];

  try {
    await runJob(llm, "recipebox-tagger", tagMessage(recipe, [...offered.values()]), tools);
  } catch (e) {
    // A failure after the tags were saved, such as in the closing reply, doesn't matter.
    if (!chosen) throw e;
  }
  if (!chosen) throw new Error("The AI finished without choosing tags");
  return chosen;
}

function tagMessage(recipe: TaggableRecipe, tags: SuggestedTag[]): string {
  const lines = [`Recipe: ${recipe.title}`];
  if (recipe.description) lines.push("", recipe.description);
  if (recipe.keywords.length > 0) lines.push("", `Website keywords: ${recipe.keywords.join(", ")}`);
  lines.push("", "Ingredients:", ...bucketItems(recipe.ingredients).flatMap((i) => (i.heading ? [] : [`- ${i.text}`])));
  const steps = bucketSections(recipe.instructions, true).flatMap((s) => s.items);
  if (steps.length > 0) lines.push("", "Steps:", ...steps.map((step, i) => `${i + 1}. ${step.replaceAll("\n", "\n   - ")}`));
  lines.push("", "Tags you can use:");
  for (const category of AI_CATEGORY_NAMES) {
    const names = tags.filter((t) => t.category === category).map((t) => t.name);
    if (names.length > 0) lines.push(`${category}:`, names.join(", "));
  }
  return lines.join("\n");
}

/** Tags a tiny made-up recipe, without saving anything, to check the settings work. */
export async function testConnection(llm: LlmSettings): Promise<void> {
  const recipe = { title: "Grilled Cheese", description: "", ingredients: "bread\ncheddar\nbutter", instructions: "", keywords: [] };
  await suggestTags(llm, recipe, await api.allTags());
}

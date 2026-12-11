/// <reference types="node" />
// Tags recipes from the collection with a real model through opencode and reports what
// each got. Skipped unless RB_EVAL is set, since it runs a model:
//
//   RB_EVAL=1 RB_SERVICE=http://127.0.0.1:8092/v1 npx vitest run src/lib/tags.eval.test.ts
//
// RB_SERVICE  OpenAI-compatible service, or "none" for opencode's own models. Required:
//             LM Studio's server loads whatever model a request names.
// RB_MODEL    model (default spark)
// RB_RECIPES  recipe titles, separated by "|" (default three with a known answer)
// RB_RUN      a name for the run's folder in ~/rb-lab/app-eval/tags
//
// opencode runs the way the app runs it (src-tauri/src/opencode.rs): the same command
// and .opencode folder. Each job's opencode events are saved as they arrive.

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, test, vi } from "vitest";

const SERVICE = process.env.RB_SERVICE;
const MODEL = process.env.RB_MODEL ?? "spark";
const RECIPES = (process.env.RB_RECIPES ?? "Hash Brown Crust Quiche Lorraine|15-Minute Vegetable Curry|Zucchini Muffins").split("|");
const OUT = join(homedir(), "rb-lab/app-eval/tags", process.env.RB_RUN ?? "1");


const bridge = vi.hoisted(() => ({
  listeners: new Set<(event: { payload: unknown }) => void>(),
  waiting: new Map<string, (reply: { text: string; endJob: boolean }) => void>(),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_event: string, callback: (event: { payload: unknown }) => void) => {
    bridge.listeners.add(callback);
    return () => { bridge.listeners.delete(callback); };
  },
}));
vi.mock("./api", () => ({
  api: {
    opencodeRun: (job: AiJob) => opencodeRun(job),
    resolveToolCall: (call: string, reply: { text: string; endJob: boolean }) => {
      bridge.waiting.get(call)?.(reply);
      bridge.waiting.delete(call);
    },
  },
}));

import type { AiJob, JobEnd } from "./api";
import { suggestTags } from "./llm";
import { runOpencode } from "./opencode.eval";

/** The job's opencode events, saved as they arrive. */
let eventLog = "";

/** As run() in opencode.rs, with tools.rs's side done by the bridge. */
async function opencodeRun(job: AiJob): Promise<JobEnd> {
  const session = await runOpencode(job, (call) => new Promise((reply) => {
    const id = crypto.randomUUID();
    bridge.waiting.set(id, (result) => {
      appendFileSync(eventLog, JSON.stringify({ type: "recipebox-reply", call, reply: result }) + "\n");
      reply(result);
    });
    bridge.listeners.forEach((listener) => listener({ payload: { job: job.id, call: id, ...call } }));
  }), join(OUT, "opencode/sandbox"), (chunk) => appendFileSync(eventLog, chunk));
  return { text: "", session };
}

describe.runIf(process.env.RB_EVAL)("tagging recipes", () => {
  test("tags each recipe", async () => {
    if (!SERVICE) throw new Error("Set RB_SERVICE");
    const db = new DatabaseSync(join(homedir(), ".local/share/com.jussila.recipebox/recipes.db"), { readOnly: true });
    const tags = db.prepare("SELECT name, category FROM tags").all() as { name: string; category: string | null }[];
    const llm = SERVICE === "none"
      ? { provider: "opencode" as const, baseUrl: "", apiKey: "", model: MODEL }
      : { provider: "api" as const, baseUrl: SERVICE, apiKey: "", model: MODEL };
    mkdirSync(OUT, { recursive: true });
    const report: string[] = [];
    for (const [i, title] of RECIPES.entries()) {
      const row = db.prepare("SELECT title, description, ingredients, instructions, keywords FROM recipes WHERE title = ?").get(title) as
        | { title: string; description: string; ingredients: string; instructions: string; keywords: string }
        | undefined;
      if (!row) throw new Error(`No recipe called ${title}`);
      eventLog = join(OUT, `${String(i + 1).padStart(2, "0")}-events.jsonl`);
      writeFileSync(eventLog, "");
      const started = Date.now();
      let line: string;
      try {
        const chosen = await suggestTags(llm, { ...row, keywords: JSON.parse(row.keywords) }, tags);
        line = `${title}: ${chosen.map((t) => t.name).join(", ")}`;
      } catch (e) {
        line = `${title}: failed: ${e instanceof Error ? e.message : String(e)}`;
      }
      line += ` (${((Date.now() - started) / 1000).toFixed(1)} s)`;
      report.push(line);
      console.log(line);
    }
    writeFileSync(join(OUT, "report.txt"), report.join("\n") + "\n");
  }, 3_600_000);
});

/// <reference types="node" />
// Runs a job through opencode the way the app does (src-tauri/src/jobs.rs), for the evals:
// the same settings (opencode.rs) and the same .opencode folder, with a small server standing
// in for the app's /tool endpoint. Each job gets an opencode of its own rather than a session
// on a shared one, since each has its own output to save.

import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AiJob } from "./api";

export type Call = { name: string; arguments: unknown };
export type Reply = { text: string; endJob: boolean };

/** Adds the OpenAI-compatible service at `url` to opencode, with one model. */
function config(url: string, model: string) {
  return {
    providers: {
      "recipebox-service": {
        name: "Recipe Box service",
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: url },
        models: { [model]: { name: model, capabilities: { tools: true, input: ["text"], output: ["text"] } } },
      },
    },
  };
}

/**
 * Runs the job to the end, or until a reply ends it, answering each tool call with `answer`,
 * and returns its session, or null when a reply ended it.
 * `service` is an OpenAI-compatible service that has the job's model, or "none" for opencode's own models.
 * `sandbox` is the folder opencode runs in, with the job's files; `output` gets opencode's stdout as it arrives.
 */
export async function runOpencode(job: AiJob, service: string, answer: (call: Call) => Promise<Reply>, sandbox: string, output?: (chunk: string) => void): Promise<string | null> {
  let child: ChildProcess | null = null;
  let session: string | null = null;
  let ended = false;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        const reply = await answer(JSON.parse(body));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ text: reply.text }));
        // As jobs.rs does once an answer ends the job.
        if (reply.endJob) {
          ended = true;
          child?.kill("SIGKILL");
        }
      } catch (err) {
        res.writeHead(500);
        res.end(String(err));
      }
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const port = (server.address() as { port: number }).port;
  // As in jobs.rs, the sandbox holds only this job's files.
  rmSync(sandbox, { recursive: true, force: true });
  mkdirSync(sandbox, { recursive: true });
  for (const [name, text] of Object.entries(job.files ?? {})) writeFileSync(join(sandbox, name), text);
  const home = join(sandbox, "..", "opencode-home");
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  const own = service === "none";
  const model = own ? job.model : `recipebox-service/${job.model}`;
  try {
    await new Promise<void>((done, fail) => {
      const args = ["run", "--standalone", "--agent", job.agent, "--format", "json", "-m", model, ...(job.session ? ["--session", job.session] : [])];
      child = spawn("opencode", args, {
        cwd: sandbox,
        env: {
          ...process.env,
          OPENCODE_CONFIG_CONTENT: JSON.stringify(own ? {} : config(service, job.model)),
          OPENCODE_CONFIG_DIR: resolve(".opencode"),
          OPENCODE_DISABLE_CLAUDE_CODE: "1",
          OPENCODE_TEST_HOME: home,
          OPENCODE_DISABLE_PROJECT_CONFIG: "1",
          RECIPEBOX_TOOL_URL: `http://127.0.0.1:${port}/tool`,
          PWD: sandbox,
        },
      });
      let err = "";
      child.stderr!.on("data", (chunk) => { err += chunk; });
      // opencode reports a failed run on stdout, as a JSON event.
      child.stdout!.on("data", (chunk) => {
        session ??= /"sessionID":"([^"]+)"/.exec(String(chunk))?.[1] ?? null;
        err = (err + chunk).slice(-4000);
        output?.(String(chunk));
      });
      child.on("error", fail);
      child.on("close", (code, signal) => (code === 0 || signal === "SIGKILL" ? done() : fail(new Error(`opencode failed (${code}): ${err.slice(-400)}`))));
      child.stdin!.end(job.message);
    });
  } finally {
    server.close();
  }
  return ended ? null : session;
}

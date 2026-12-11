/// <reference types="node" />
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { messages, reader, tagger } from "./messages";

test("fills in a message's words", () => {
  const say = messages("# Title\n\nAbout these.\n\n## hello\n\nHi, {name}.\n\n## bye\n\nBye.\n");
  expect(say("hello", { name: "Ann" })).toBe("Hi, Ann.");
  expect(say("bye")).toBe("Bye.");
  expect(() => say("hello")).toThrow("needs {name}");
  expect(() => say("nope")).toThrow('no message "nope"');
});

test.each([
  ["reader.ts", reader],
  ["llm.ts", tagger],
])("every message %s sends is in .opencode/messages", (file, say) => {
  const any = new Proxy({}, { has: () => true, get: () => "x" }) as Record<string, string>;
  // say("heading", ...), or say(test ? "one" : "other", ...)
  const calls = readFileSync(`src/lib/${file}`, "utf8").matchAll(/say\((?:[^"()]*\?\s*)?"([^"]+)"(?:\s*:\s*"([^"]+)")?/g);
  const headings = [...calls].flatMap((m) => m.slice(1).filter(Boolean));
  expect(headings.length).toBeGreaterThan(2);
  for (const heading of headings) expect(() => say(heading, any)).not.toThrow();
});

test.each([
  ["reader.ts", "recipebox-reader"],
  ["llm.ts", "recipebox-tagger"],
])("every tool %s answers is in the plugin, and allowed for %s", (file, agent) => {
  const names = [...readFileSync(`src/lib/${file}`, "utf8").matchAll(/\btool\("([^"]+)"/g)].map((m) => m[1]);
  expect(names.length).toBeGreaterThan(0);
  const plugin = readFileSync(".opencode/plugin/recipebox.ts", "utf8");
  const allowed = readFileSync(`.opencode/agent/${agent}.md`, "utf8");
  for (const name of names) {
    expect(plugin).toContain(`name: "${name}"`);
    expect(allowed).toMatch(new RegExp(`^\\s+${name}: allow$`, "m"));
  }
});

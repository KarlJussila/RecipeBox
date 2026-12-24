import { describe, expect, test, vi } from "vitest";
import { fillForm, signInChoices, signInMethods, type FormField, type Service } from "./accounts";

vi.mock("./api", () => ({ api: {} }));

const service = (id: string, methods: Service["methods"], more: Partial<Service> = {}): Service => ({ id, name: id, methods, connections: [], ...more });

describe("services to sign in to", () => {
  test("well-known services come first, and the rest are by name", () => {
    const key = [{ type: "key" as const }];
    const { popular, others } = signInChoices([
      service("zeta", key),
      service("google", key),
      service("alpha", key),
      service("openai", key),
      service("opencode-go", key),
      service("tools", key, { metadata: { source: "mcp" } }),
      service("aws", [{ type: "env" }, { type: "external" }]),
    ]);
    expect(popular.map((s) => s.id)).toEqual(["openai", "google"]);
    expect(others.map((s) => s.id)).toEqual(["alpha", "zeta"]);
  });

  test("a browser sign-in is offered before a key", () => {
    const methods = signInMethods(service("openai", [{ type: "env" }, { type: "key" }, { type: "oauth", id: "browser", label: "ChatGPT" }]));
    expect(methods.map((m) => m.type)).toEqual(["oauth", "key"]);
  });
});

describe("what a service asks for on the way", () => {
  const fields: FormField[] = [
    { key: "server", type: "string", hidden: true, default: "https://example.com" },
    { key: "plan", type: "string", required: true, options: [{ value: "team", label: "Team" }, { value: "solo", label: "Solo" }] },
    { key: "company", type: "string", required: true, when: [{ key: "plan", op: "eq", value: "team" }] },
    { key: "region", type: "string", default: "us" },
  ];
  const keys = (list: FormField[]) => list.map((f) => f.key);

  test("a field shows once the answer it depends on is given", () => {
    expect(keys(fillForm(fields, {}).shown)).toEqual(["plan", "region"]);
    expect(keys(fillForm(fields, { plan: "team" }).shown)).toEqual(["plan", "company", "region"]);
  });

  test("it's ready when every required field showing is filled in", () => {
    expect(fillForm(fields, {}).ready).toBe(false);
    expect(fillForm(fields, { plan: "team", company: "" }).ready).toBe(false);
    expect(fillForm(fields, { plan: "solo" })).toMatchObject({ ready: true, answers: { server: "https://example.com", plan: "solo", region: "us" } });
  });

  test("an answer to a field that no longer shows isn't sent", () => {
    expect(fillForm(fields, { plan: "solo", company: "Acme" }).answers).not.toHaveProperty("company");
  });

  test("a default can be cleared", () => {
    expect(fillForm(fields, { plan: "solo", region: "" }).answers).not.toHaveProperty("region");
  });

  test("a page to visit has to be ticked off", () => {
    const page: FormField[] = [{ key: "terms", type: "external", url: "https://example.com" }];
    expect(fillForm(page, { terms: false }).ready).toBe(false);
    expect(fillForm(page, { terms: true })).toMatchObject({ ready: true, answers: { terms: true } });
  });

  test("no form means no answers", () => {
    expect(fillForm(undefined, {})).toEqual({ shown: [], answers: undefined, ready: true });
  });
});

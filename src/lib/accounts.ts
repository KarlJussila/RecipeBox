// Signing in to AI services, through opencode's own API (see src-tauri/src/accounts.rs).
// opencode says which services it knows, how each one signs in, and what each one asks for
// on the way. This has the shapes of its answers and the rules for its forms.

import { api } from "./api";

export interface Service {
  id: string;
  name: string;
  metadata?: { source?: string };
  methods: Method[];
  connections: Connection[];
}

/** An account signed in to here, or a key that opencode found in the computer's environment. */
export type Connection = { type: "credential"; id: string; label: string } | { type: "env"; name: string };

export type SignInMethod =
  | { type: "key"; label?: string; form?: FormField[] }
  | { type: "oauth"; id: string; label: string; form?: FormField[] };
/** The other types need a terminal or the computer's own setup. */
type Method = SignInMethod | { type: "command" | "external" | "env" };

type Value = string | number | boolean | string[];
export type Answers = Record<string, Value | undefined>;

interface FieldBase {
  key: string;
  title?: string;
  description?: string;
  required?: boolean;
  /** Filled in with the default, without asking. */
  hidden?: boolean;
  /** Asked only when the earlier answers fit all of these. */
  when?: { key: string; op: "eq" | "neq"; value: string | number | boolean }[];
}
interface Option {
  value: string;
  label: string;
  description?: string;
}
export type FormField =
  | (FieldBase & { type: "string"; placeholder?: string; default?: string; options?: Option[]; custom?: boolean })
  | (FieldBase & { type: "number" | "integer"; default?: number })
  | (FieldBase & { type: "boolean"; default?: boolean })
  | (FieldBase & { type: "multiselect"; options: Option[]; default?: string[] })
  /** Something to do on a web page before going on. */
  | (FieldBase & { type: "external"; url: string });

/** A sign-in waiting on the browser. */
export interface Attempt {
  attemptID: string;
  url: string;
  instructions: string;
  /** With "code", the browser shows a code to bring back here. */
  mode: "auto" | "code";
  /** Whether the address the browser ended on can be pasted, for when it couldn't reach this computer. */
  paste?: boolean;
  /** What the service wants shown during the sign-in, such as its terms. */
  notice?: string;
}

export type AttemptStatus = { status: "pending" | "complete" | "expired" } | { status: "failed"; message: string };

const service = (id: string) => `/api/integration/${encodeURIComponent(id)}`;
const attempt = (id: string, attemptID: string) => `${service(id)}/connect/oauth/${encodeURIComponent(attemptID)}`;

export const accounts = {
  services: () => api.opencodeApi<Service[]>("GET", "/api/integration"),
  saveKey: (id: string, key: string, answer?: Answers) => api.opencodeApi<null>("POST", `${service(id)}/connect/key`, { key, answer }),
  signIn: (id: string, methodID: string, answer?: Answers) =>
    api.opencodeApi<Attempt>("POST", `${service(id)}/connect/oauth`, { methodID, answer }),
  signInStatus: (id: string, attemptID: string) => api.opencodeApi<AttemptStatus>("GET", attempt(id, attemptID)),
  finishSignIn: (id: string, attemptID: string, code: string) =>
    api.opencodeApi<null>("POST", `${attempt(id, attemptID)}/complete`, { code }),
  cancelSignIn: (id: string, attemptID: string) => api.opencodeApi<null>("DELETE", attempt(id, attemptID)),
  signOut: (connectionID: string) => api.opencodeApi<null>("DELETE", `/api/credential/${encodeURIComponent(connectionID)}`),
};

/** The order opencode's own sign-in lists them in. */
const POPULAR = ["opencode", "google-ai-plan", "openai", "anthropic", "github-copilot", "google"];

/** The ways to sign in that work from this app, a browser sign-in before a key. */
export function signInMethods({ methods }: Service): SignInMethod[] {
  return methods
    .filter((m): m is SignInMethod => m.type === "key" || m.type === "oauth")
    .sort((a, b) => Number(a.type === "key") - Number(b.type === "key"));
}

/** The services someone can sign in to, split into the well-known ones and the rest by name. */
export function signInChoices(services: Service[]): { popular: Service[]; others: Service[] } {
  // OpenCode Go is signed in to through OpenCode. MCP servers give a model tools, not a model.
  const offered = services.filter((s) => signInMethods(s).length > 0 && s.id !== "opencode-go" && s.metadata?.source !== "mcp");
  return {
    popular: POPULAR.flatMap((id) => offered.find((s) => s.id === id) ?? []),
    others: offered.filter((s) => !POPULAR.includes(s.id)).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function applies(field: FormField, answers: Answers): boolean {
  return (field.when ?? []).every(({ key, op, value }) => {
    const given = answers[key];
    if (given === undefined) return false;
    const matches = Array.isArray(given) ? given.includes(String(value)) : given === value;
    return op === "eq" ? matches : !matches;
  });
}

/**
 * Works through a form with what's been typed so far: the fields to show, and the answers to
 * send. `ready` is false while a required field is empty.
 */
export function fillForm(fields: FormField[] | undefined, typed: Answers): { shown: FormField[]; answers: Answers | undefined; ready: boolean } {
  if (!fields) return { shown: [], answers: undefined, ready: true };
  const shown: FormField[] = [];
  const answers: Answers = {};
  let ready = true;
  for (const field of fields) {
    // Conditions only look at earlier fields, whose answers are in by now.
    if (!applies(field, answers)) continue;
    const start = field.type === "external" ? undefined : field.default;
    const value = field.hidden ? start : (typed[field.key] ?? start);
    if (!field.hidden) shown.push(field);
    // A page to visit counts once it's ticked off.
    const empty = value === undefined || value === "" || (field.type === "external" && value !== true);
    if (!empty) answers[field.key] = value;
    else if (field.required || field.type === "external") ready = false;
  }
  return { shown, answers, ready };
}

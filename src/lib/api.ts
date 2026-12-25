// Typed wrappers around the Rust commands in src-tauri/src/lib.rs.

import { Channel, invoke } from "@tauri-apps/api/core";
import type { Tag } from "./tags";
import type { Recipe, RecipeSummary } from "./types";

export interface AppInfo {
  version: string;
  dataDir: string;
  imagesDir: string;
  extensionDir: string | null;
  extensionPort: number;
  /** Whether the app can replace itself with a newer version. Only the Mac app can. */
  canUpdate: boolean;
}

export interface ImportRequest {
  id: string;
  url: string;
  html: string;
  /** Set when the page is one of many sent together, like a whole saved-recipes list. */
  batch?: { index: number; total: number };
}

export interface AiSettings {
  /** Off until someone turns it on in Settings. */
  on: boolean;
  /** opencode's name for the model, like "openai/gpt-5.5-mini". Empty until one is chosen and checked. */
  model: string;
  /** Whether new recipes are tagged on their own. */
  autoTag: boolean;
  /**
   * Automatic tagging takes recipes saved at this time or later: when AI was turned on, so the
   * recipes already in the box are left alone. Empty once the cook asks for those to be tagged too.
   */
  tagFrom: string;
  /** How many recipes to tag at the same time. One when it isn't set. */
  atOnce?: number;
}

/** How many recipes are waiting for tags, saved before and after some time. */
export interface Untagged {
  older: number;
  newer: number;
}

/** A model that can do the app's jobs. */
export interface AiModel {
  /** opencode's name for it: the provider, a slash, and the model. */
  id: string;
  name: string;
  provider: string;
  /** The service whose sign-in it uses. */
  integration: string | null;
}

export interface AiJob {
  id: string;
  model: string;
  /** One of the agents in .opencode/agent. */
  agent: string;
  message: string;
  /** Files for the agent to read, by name, such as the page it reads a recipe from. */
  files?: Record<string, string>;
  /** An earlier job's session, to send this message to instead of starting a new one. */
  session?: string;
}

/** How a job ended: the model's closing words, and its session, to send it more. */
export interface JobEnd {
  text: string;
  session: string | null;
}

/** A recipe in a recipe file, before it's added. */
export interface ListedRecipe {
  id: string;
  title: string;
  sourceName: string | null;
  tags: string[];
  /** Whether the box already has it, or one saved from the same page. */
  inBox: boolean;
}

/** Sent by Rust when the model calls one of a running job's tools. */
/** The app's answer to a tool call: what the model reads, and whether it ends the job. */
export interface ToolResult {
  text: string;
  endJob: boolean;
}

export interface ToolCall {
  job: string;
  call: string;
  name: string;
  arguments: unknown;
}

export type Appearance = "light" | "dark" | "system";

export interface Settings {
  ai?: AiSettings;
  /** Light unless chosen otherwise. */
  appearance?: Appearance;
}

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
let currentAppearance: Appearance = "light";

export function applyAppearance(appearance: Appearance = "light") {
  currentAppearance = appearance;
  const dark = appearance === "dark" || (appearance === "system" && darkQuery.matches);
  document.documentElement.classList.toggle("dark", dark);
}

darkQuery.addEventListener("change", () => applyAppearance(currentAppearance));

let info: AppInfo | null = null;

export async function loadAppInfo(): Promise<AppInfo> {
  info ??= await invoke<AppInfo>("app_info");
  return info;
}

// Served by the recipeimg:// protocol registered in lib.rs. Windows webviews
// reach custom protocols through http://<scheme>.localhost instead.
const IMAGE_BASE = navigator.userAgent.includes("Windows") ? "http://recipeimg.localhost/" : "recipeimg://localhost/";

/** URL the webview can load for an image stored in the app's images folder. */
/** A photo's address. `card` asks for the small copy made for the recipe grid. */
export function imageSrc(file: string | null, card = false): string | null {
  return file ? IMAGE_BASE + (card ? "thumb/" : "") + encodeURIComponent(file) : null;
}

export const api = {
  listRecipes: () => invoke<RecipeSummary[]>("list_recipes"),
  /** The newest recipe waiting for tags, saved at `since` or later, that isn't one of `except`. */
  nextUntagged: (since: string, except: string[]) => invoke<string | null>("next_untagged", { since, except }),
  countUntagged: (since: string) => invoke<Untagged>("count_untagged", { since }),
  getRecipe: (id: string) => invoke<Recipe | null>("get_recipe", { id }),
  saveRecipe: (recipe: Recipe) => invoke<Recipe>("save_recipe", { recipe }),
  deleteRecipe: (id: string) => invoke<void>("delete_recipe", { id }),
  setFavorite: (id: string, favorite: boolean) => invoke<void>("set_favorite", { id, favorite }),
  setRecipeTags: (id: string, tags: string[], categories?: Record<string, string>) =>
    invoke<string[]>("set_recipe_tags", { id, tags, categories }),
  createTag: (name: string, category: string | null) => invoke<void>("create_tag", { name, category }),
  setTagCategory: (name: string, category: string | null) => invoke<void>("set_tag_category", { name, category }),
  searchRecipes: (query: string) => invoke<string[]>("search_recipes", { query }),
  findBySourceUrl: (url: string) => invoke<string | null>("find_by_source_url", { url }),
  allTags: () => invoke<Tag[]>("all_tags"),
  renameTag: (from: string, to: string) => invoke<void>("rename_tag", { from, to }),
  deleteTag: (name: string) => invoke<void>("delete_tag", { name }),
  fetchPage: (url: string) => invoke<{ url: string; html: string }>("fetch_page", { url }),
  downloadImage: (url: string, referer: string | null) => invoke<string>("download_image", { url, referer }),
  saveImageBytes: (bytes: Uint8Array) => invoke<string>("save_image_bytes", bytes),
  /** `downloadSize` is in bytes, and null on a kind of computer opencode isn't made for. */
  opencodeStatus: () => invoke<{ installed: boolean; downloadSize: number | null }>("opencode_status"),
  /** Downloads opencode unless it's there already. False if it was canceled. */
  installOpencode: (onProgress?: (bytes: number) => void) => {
    const progress = new Channel<number>();
    if (onProgress) progress.onmessage = onProgress;
    return invoke<boolean>("install_opencode", { progress });
  },
  cancelOpencodeInstall: () => invoke<void>("cancel_opencode_install"),
  opencodeApi: <T>(method: string, path: string, body?: unknown) => invoke<T>("opencode_api", { method, path, body }),
  opencodeModels: () => invoke<AiModel[]>("opencode_models"),
  closeAccounts: () => invoke<void>("close_accounts"),
  opencodeRun: (job: AiJob) => invoke<JobEnd>("opencode_run", { job }),
  resolveToolCall: (call: string, result: ToolResult) => invoke<void>("resolve_tool_call", { call, result }),
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
  takePendingImports: () => invoke<ImportRequest[]>("take_pending_imports"),
  resolveImport: (id: string, result: unknown) => invoke<void>("resolve_import", { id, result }),
  exportBackup: (dest: string) => invoke<void>("export_backup", { dest }),
  restoreBackup: (src: string) => invoke<void>("restore_backup", { src }),
  exportRecipes: (ids: string[], dest: string) => invoke<void>("export_recipes", { ids, dest }),
  readRecipeFile: (src: string) => invoke<ListedRecipe[]>("read_recipe_file", { src }),
  /** Adds recipes from a file, and returns their ids here. */
  importRecipes: (src: string, ids: string[]) => invoke<string[]>("import_recipes", { src, ids }),
  /** Opens the print window for the page as it is. On a Mac the app has to open it (see print.rs). */
  print: async () => (navigator.userAgent.includes("Mac") ? invoke<void>("print_page") : window.print()),
  /** The number of a newer version, or null when this is the latest. */
  checkForUpdate: () => invoke<string | null>("check_for_update"),
  /** Puts the version just found in this one's place. It runs from the next start. */
  installUpdate: (onProgress: (percent: number) => void) => {
    const progress = new Channel<number>();
    progress.onmessage = onProgress;
    return invoke<void>("install_update", { progress });
  },
  restartApp: () => invoke<void>("restart_app"),
};

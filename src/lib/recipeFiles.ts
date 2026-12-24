// Recipe files: some recipes, or one, to keep or to give to another recipe box.

import { open, save } from "@tauri-apps/plugin-dialog";
import { api } from "./api";

const FILTERS = [{ name: "Recipe Box recipes", extensions: ["recipebox"] }];

export const countRecipes = (n: number) => `${n} ${n === 1 ? "recipe" : "recipes"}`;

/** A name for the file: the recipe's own when there's one, without what file names can't have in them. */
export function fileNameFor(recipes: { title: string }[]): string {
  const title = recipes.length === 1 ? recipes[0].title.replace(/[\\/:*?"<>|\s]+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "") : "";
  return `${title.slice(0, 80).trim() || countRecipes(recipes.length)}.recipebox`;
}

/** Asks where to save the recipes, and returns the file's path, or null if she changed her mind. */
export async function exportRecipes(recipes: { id: string; title: string }[]): Promise<string | null> {
  const dest = await save({ defaultPath: fileNameFor(recipes), filters: FILTERS });
  if (dest) await api.exportRecipes(recipes.map((r) => r.id), dest);
  return dest;
}

/** Asks for a recipe file, and returns its path. */
export async function chooseRecipeFile(): Promise<string | null> {
  return open({ filters: FILTERS });
}

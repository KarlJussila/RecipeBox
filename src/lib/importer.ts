import { api } from "./api";
import { extractFromHtml, readablePage } from "./extract/page";
import { tidyTitle } from "./extract/text";
import { suggestTags } from "./llm";
import { extractRecipe } from "./reader";
import { sectionsToBucket } from "./buckets";
import { splitTips } from "./steps";
import { emptyRecipe, type Recipe } from "./types";

export type ImportResult =
  | { status: "saved"; id: string; title: string }
  | { status: "duplicate"; id: string; title: string }
  | { status: "error"; message: string };

function stripTracking(url: string): string {
  try {
    const u = new URL(url);
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_|smid|ref$)/i.test(key)) u.searchParams.delete(key);
    }
    u.hash = "";
    return u.href;
  } catch {
    return url;
  }
}

/**
 * Turns a web page into a saved recipe: structured data first, the AI model as a
 * fallback for pages without it, unless `model` is null. Tagging happens afterwards
 * (see tagRecipe) so a slow AI service never holds up saving.
 */
export async function importHtml(html: string, pageUrl: string, model: string | null): Promise<ImportResult> {
  const { draft, complete, doc } = extractFromHtml(html, pageUrl);

  let failure: string | null = null;
  if (!complete && model) {
    try {
      const found = await extractRecipe(model, readablePage(doc), draft.title || null, draft.sourceUrl);
      if (found) {
        Object.assign(draft, {
          ...found,
          title: found.title || draft.title,
          description: found.description || draft.description,
        });
      }
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
    }
  }
  if (draft.ingredients.length === 0 && draft.instructions.length === 0) {
    return {
      status: "error",
      message: !model
        ? "Recipe Box can't read the recipe on this page, so nothing was saved. You can type it in yourself from Add recipe."
        : failure
          ? `The AI couldn't read this page: ${failure}`
          : "Couldn't find a recipe on this page.",
    };
  }

  const sourceUrl = stripTracking(draft.sourceUrl ?? pageUrl);
  const existing = (await api.findBySourceUrl(sourceUrl)) ?? (await api.findBySourceUrl(stripTracking(pageUrl)));
  if (existing) return { status: "duplicate", id: existing, title: draft.title };

  let image: string | null = null;
  if (draft.imageUrl) {
    image = await api.downloadImage(draft.imageUrl, pageUrl).catch(() => null);
  }

  // The AI reader files tips apart already; structured data mixes them into the steps.
  const { steps, tips } = splitTips(draft.instructions);
  const recipe: Recipe = {
    ...emptyRecipe(),
    title: tidyTitle(draft.title),
    description: draft.description,
    sourceUrl,
    sourceName: draft.sourceName,
    author: draft.author,
    image,
    servings: draft.servings,
    prepMinutes: draft.prepMinutes,
    cookMinutes: draft.cookMinutes,
    totalMinutes: draft.totalMinutes,
    ingredients: sectionsToBucket(draft.ingredients),
    instructions: sectionsToBucket(steps),
    tips: sectionsToBucket([...tips, ...draft.tips]),
    unused: draft.unused,
    // Site categories and cuisines are good search terms even when they aren't tags.
    keywords: [...new Set([...draft.keywords, ...draft.categories, ...draft.cuisines])],
    needsTags: true,
  };
  const saved = await api.saveRecipe(recipe);
  return { status: "saved", id: saved.id, title: saved.title };
}

export async function importUrl(url: string, model: string | null): Promise<ImportResult> {
  try {
    const page = await api.fetchPage(url.trim());
    return await importHtml(page.html, page.url, model);
  } catch (e) {
    return { status: "error", message: String(e) };
  }
}

/** Asks the AI for tags and adds them to the recipe's own. Returns how many were new to it. */
export async function tagRecipe(id: string, model: string): Promise<number> {
  const recipe = await api.getRecipe(id);
  if (!recipe) return 0;
  const suggested = await suggestTags(model, recipe, await api.allTags());
  // Read again, since the tags may have been changed by hand while the AI was choosing.
  const tags = (await api.getRecipe(id))?.tags;
  if (!tags) return 0;
  const added = suggested.filter((s) => !tags.some((t) => t.toLowerCase() === s.name.toLowerCase()));
  await api.setRecipeTags(id, [...tags, ...added.map((t) => t.name)], Object.fromEntries(added.map((t) => [t.name, t.category])));
  return added.length;
}

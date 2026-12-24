import { ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import { countRecipes } from "../lib/recipeFiles";
import { Button, Checkbox, Dialog, Spinner } from "./ui";

export interface Pickable {
  id: string;
  title: string;
  sourceName: string | null;
  tags: string[];
  /** In a file being added from: the box has this one already, so it starts unticked. */
  inBox?: boolean;
}

export interface Pick {
  title: string;
  recipes: Pickable[];
  /** What the button says before "12 recipes". */
  verb: string;
  /** Returns whether it's done, and false when the cook changed her mind and may choose again. */
  run: (chosen: Pickable[]) => Promise<boolean>;
}

/** Chooses which recipes go in a file, or come out of one: all of them, those with a tag, or one by one. */
export function RecipePicker({ pick, onClose }: { pick: Pick | null; onClose: () => void }) {
  return (
    <Dialog open={pick !== null} onClose={onClose} title={pick?.title ?? ""} width="max-w-xl">
      {pick && <Choices pick={pick} onClose={onClose} />}
    </Dialog>
  );
}

function Choices({ pick, onClose }: { pick: Pick; onClose: () => void }) {
  const { recipes, verb, run } = pick;
  const [unticked, setUnticked] = useState(() => new Set(recipes.filter((r) => r.inBox).map((r) => r.id)));
  const [tag, setTag] = useState("");
  const [busy, setBusy] = useState(false);
  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of recipes) for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts].sort(([a], [b]) => a.localeCompare(b));
  }, [recipes]);

  // Only what's in view is taken, so picking a tag is enough to choose its recipes.
  const shown = tag ? recipes.filter((r) => r.tags.includes(tag)) : recipes;
  const chosen = shown.filter((r) => !unticked.has(r.id));
  const all = chosen.length === shown.length;
  const tick = (list: Pickable[], on: boolean) =>
    setUnticked((prev) => {
      const next = new Set(prev);
      for (const r of list) if (on) next.delete(r.id); else next.add(r.id);
      return next;
    });

  const go = async () => {
    setBusy(true);
    const done = await run(chosen);
    setBusy(false);
    if (done) onClose();
  };

  return (
    <div className="pt-2">
      {recipes.length > 1 && (
        <div className="mb-3 flex items-center justify-between gap-4">
          <label className="flex cursor-pointer items-center gap-3 pl-3.5 text-[15px] font-semibold text-ink-soft">
            <Checkbox checked={all} onChange={(on) => tick(shown, on)} />
            Choose all
          </label>
          {tags.length > 0 && (
            <label className="relative min-w-0">
              <span className="sr-only">Show recipes tagged</span>
              <select
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                className="h-9 w-full appearance-none rounded bg-field pr-9 pl-3.5 text-[15px] text-ink-soft ring-1 ring-line hover:bg-umber/5 focus:ring-2 focus:ring-leaf focus:outline-none"
              >
                <option value="">Any tag</option>
                {tags.map(([name, count]) => (
                  <option key={name} value={name}>
                    {name} ({count})
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink-faint" />
            </label>
          )}
        </div>
      )}
      <ul className="scrollbar-quiet max-h-[48vh] divide-y divide-line overflow-y-auto overscroll-contain rounded ring-1 ring-line">
        {shown.map((r) => {
          const ticked = !unticked.has(r.id);
          const note = r.inBox ? (ticked ? "Adds a second copy" : "Already in your box") : r.sourceName;
          return (
            <li key={r.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3.5 py-2.5 hover:bg-umber/5">
                <Checkbox checked={ticked} onChange={(on) => tick([r], on)} />
                <span className="min-w-0 flex-1 truncate text-[15px] text-ink">{r.title}</span>
                {note && <span className="max-w-[40%] shrink-0 truncate text-sm text-ink-faint">{note}</span>}
              </label>
            </li>
          );
        })}
      </ul>
      <div className="mt-5 flex justify-end gap-3">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={go} disabled={busy || chosen.length === 0} icon={busy && <Spinner />}>
          {chosen.length === 0 ? "Choose a recipe" : `${verb} ${countRecipes(chosen.length)}`}
        </Button>
      </div>
    </div>
  );
}

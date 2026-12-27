import { FileInput, Link2, LoaderCircle, PenLine, Puzzle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Input } from "./ui";

export function looksLikeUrl(text: string): boolean {
  return /^https?:\/\/\S+\.\S+/i.test(text.trim());
}

export function AddRecipeDialog({
  open,
  onClose,
  onImport,
  onWriteOwn,
  onOpenFile,
  onShowExtensionHelp,
}: {
  open: boolean;
  onClose: () => void;
  /** Resolves with an error message, or null on success. */
  onImport: (url: string) => Promise<string | null>;
  onWriteOwn: () => void;
  onOpenFile: () => void;
  onShowExtensionHelp: () => void;
}) {
  const [url, setUrl] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setUrl("");
      setError(null);
      setBusy(false);
      input.current?.focus();
      // Pre-fill from the clipboard when it holds a link; that's usually why the dialog was opened.
      navigator.clipboard
        ?.readText()
        .then((text) => looksLikeUrl(text) && setUrl(text.trim()))
        .catch(() => {});
    }
  }, [open]);

  const submit = async () => {
    if (!looksLikeUrl(url)) {
      setError("That doesn't look like a web address. It should start with https://");
      return;
    }
    setBusy(true);
    setError(null);
    const message = await onImport(url.trim());
    setBusy(false);
    if (message) setError(message);
    else onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} title="Add a recipe" width="max-w-xl">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label htmlFor="recipe-url" className="flex items-center gap-2 text-[15px] font-semibold text-ink-soft">
          <Link2 className="size-4 text-leaf" />
          Paste a link to a recipe
        </label>
        <div className="mt-2 flex gap-2">
          <Input
            ref={input}
            id="recipe-url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://cooking.nytimes.com/recipes/…"
            disabled={busy}
            className="h-12 text-base"
          />
          <Button type="submit" variant="primary" size="lg" className="w-24 shrink-0" disabled={busy || !url.trim()} aria-label={busy ? "Adding recipe" : undefined}>
            {busy ? <LoaderCircle className="size-5 animate-spin" aria-hidden="true" /> : "Add"}
          </Button>
        </div>
        {error && <p className="mt-2 text-[15px] leading-snug text-tomato">{error}</p>}
      </form>

      <div className="mt-6 rounded bg-umber/5 p-4 ring-1 ring-umber/15 ring-inset">
        <p className="flex items-start gap-3 text-[15px] leading-relaxed text-ink">
          <Puzzle className="mt-0.5 size-5 shrink-0 text-leaf" />
          <span>
            For subscription sites like NYT Cooking, use the <strong>Recipe Box button</strong> in Chrome while you’re
            looking at the recipe. It saves the recipe exactly as you see it.{" "}
            <button type="button" onClick={onShowExtensionHelp} className="font-semibold text-leaf-strong underline underline-offset-2">
              Set it up
            </button>
          </span>
        </p>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-center gap-x-2">
        <Button variant="ghost" icon={<PenLine className="size-4" />} onClick={onWriteOwn}>
          Type in a recipe yourself
        </Button>
        <Button variant="ghost" icon={<FileInput className="size-4" />} onClick={onOpenFile}>
          Import from a file…
        </Button>
      </div>
    </Dialog>
  );
}

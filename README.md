# Recipe Box

A desktop recipe collection that works offline. Recipes are saved from cooking
websites with one click, then searched, tagged, and read in a clean,
print-friendly layout.

![The recipe collection, with the newest recipe at the top](docs/screenshots/library.webp)

- **Tauri 2** app (Rust backend, React + Tailwind frontend), so it's small and native on macOS and Linux.
- Recipes live in a local **SQLite** database with full-text search. Photos are downloaded, so everything works offline.
- A **Chrome extension** sends the page you're looking at to the app. Because it reads the page from your own logged-in browser, subscription sites like NYT Cooking work.
- On an NYT Cooking recipe box page, the extension can save the **whole list** (all saved recipes, or one folder). It pages through the list in a background tab, then fetches each recipe with your login, two seconds apart. Recipes already in the app are skipped, so running it again only adds new saves.
- An **AI model** can sort recipes into categorized tags (dish, ingredient, cuisine, dietary, method) and read pages that lack structured recipe data. It's off until you turn it on in Settings, where you sign in to an AI service and pick a model. Everything else works without it.

Click a tag to see only those recipes.

![The collection showing only Italian recipes](docs/screenshots/tags.webp)

A recipe opens beside its ingredients, which you can check off as you go.

![A recipe for a galette beside its ingredients](docs/screenshots/recipe.webp)

**Start cooking** shows one step at a time, in type large enough to read from across the counter.

![The first step in large type, with the ingredients beside it](docs/screenshots/cooking.webp)

## How importing works

1. The extension (or a pasted link) hands the app a page's HTML.
2. The app looks for schema.org `Recipe` data (JSON-LD or microdata). Nearly every recipe site publishes it for Google, including NYT Cooking, Serious Eats, Bon Appétit, Allrecipes, and America's Test Kitchen, so there's no per-site scraping code to maintain.
3. If a page has no structured data and AI is on, the page text goes to the model for extraction. With AI off, the app says it can't read the page, and the recipe can be typed in by hand.
4. The recipe is saved with its photo. With AI on, tagging happens in the background. The model can use only existing tags in the collection. New collections start with tags in several categories; you can add and organize your own. If the model is unreachable, tagging retries after a minute, backing off to every 15 minutes.

Pasting a link only works for pages that are publicly readable and don't block automated requests. For subscription sites, and for sites like Food52 that block them, use the browser button.

### Sites checked so far

| Site | Recipe data | Notes |
|---|---|---|
| NYT Cooking | JSON-LD | Full recipe, even for paywalled pages |
| America's Test Kitchen | JSON-LD | Full recipe, even for paywalled pages |
| Food52 | JSON-LD | Blocks direct downloads, so use the browser button |
| Smitten Kitchen, 2020s posts | Microdata and h-recipe | Jetpack recipe block |
| Smitten Kitchen, older posts | None, recipe is prose | Needs AI turned on |
| Serious Eats, Bon Appétit, Allrecipes | JSON-LD | |

## Installing on a Mac

1. Push a tag like `v0.2.0` (or run the **Release** workflow by hand). GitHub Actions builds the app and attaches `Recipe Box_x.y.z_aarch64.dmg` to a draft release.
2. Open the `.dmg` and drag **Recipe Box** to Applications.
3. The app isn't notarized (that needs a paid Apple developer account), so macOS refuses to open it the first time. Do one of these once:
   - Try to open it, dismiss the warning, then go to **System Settings → Privacy & Security**, scroll down, and click **Open Anyway**. (On macOS 15 and later, right-click → Open no longer skips the warning.)
   - Or clear the quarantine flag in Terminal:
     ```sh
     xattr -dr com.apple.quarantine "/Applications/Recipe Box.app"
     ```

   Updates work the same way. Downloading the `.dmg` with `curl -LO <url>` in Terminal skips the quarantine flag entirely.
4. Set up the browser button: **Settings → Chrome button** walks through it. In short: `chrome://extensions` → Developer mode → **Load unpacked** → choose the extension folder, then pin the button. The folder is inside the app, where the file chooser doesn't show it, so click **Copy folder location** in Recipe Box, press Cmd+Shift+G in the chooser, and paste.
5. For automatic tags, turn on AI (below).

## Turning on AI

Open **Settings → AI** and turn on **Use AI**.

1. The app asks to download [opencode](https://opencode.ai), the program it reaches AI services through (about 114 MB on a Mac, 235 MB unpacked).
2. Click **Sign in to a service…** and pick one, such as OpenAI. Sign in through the browser, or paste an API key. Some models from OpenCode itself need no account.
3. Pick a model. To see that it works, click **Check** beside it, which tags a made-up recipe.

From then on, new recipes are tagged as they're saved. Recipes already in the box are left alone until you click **Tag … older recipes**. They're tagged one at a time; to go faster, open **Advanced** and raise **Recipes to tag at once**.

To tag one recipe, open it, click the **+** tab, and click **Auto-tag** at the bottom of the menu. It adds to the tags already there, and works with automatic tagging off.

The app keeps its own copy of one tested opencode version, set in `install.rs`, and updates of the app replace it. That copy has its own sign-ins, so it shares nothing with an opencode you use in a terminal.

A model server that opencode doesn't know, like one on your own network, goes in `opencode-config/opencode.json` in the data folder, in [opencode's config format](https://opencode.ai/docs/providers). Its models then appear in Settings.

## Data and backups

Everything lives in the app data folder (**Settings → Backups → Open data folder**):

| | macOS | Linux |
|---|---|---|
| Data folder | `~/Library/Application Support/com.jussila.recipebox/` | `~/.local/share/com.jussila.recipebox/` |

- `recipes.db`: the SQLite database
- `images/`: recipe photos
- `backups/`: automatic daily database snapshots (the last 14 days)
- `settings.json`: AI settings and appearance
- `opencode/`: the downloaded opencode, its sign-ins, and its records of what models were asked
- `opencode-config/`: your own opencode providers, if you add any

**Save a backup…** writes one `.zip` with the database and every photo. Settings and sign-ins stay out of it. **Restore from a backup…** replaces the library and keeps a snapshot of the old one in `backups/`.

### Exporting and importing recipes

A `.recipebox` file holds one recipe, or as many as you choose, to give to someone else or move between computers. Importing one only adds recipes; it never changes or replaces any.

- **One recipe:** open it and click the export button beside Print.
- **All or some:** click **Export…** above the recipes. It lists the recipes showing, so tags, favorites, or a search in the library narrow it first. In the list, pick a tag or untick recipes to leave them out.
- **To import:** click **Add a recipe → Import from a file…** and choose which recipes to add. Recipes already in the box start unticked, and ticking one adds a second copy.

The file keeps everything about a recipe, including its photo, tags, favorite mark, and your kitchen notes. It's a zip with `recipes.json` and an `images/` folder.

## Development

Prerequisites: Node.js, Rust, and the [Tauri system dependencies](https://tauri.app/start/prerequisites/) (on Linux, `webkit2gtk-4.1`).

```sh
npm install
npm run tauri dev      # run the app with hot reload
npm test               # extractor tests (vitest)
cargo test --manifest-path src-tauri/Cargo.toml   # database tests
npm run tauri build    # build an installer for this platform
```

On Linux the app sets `WEBKIT_USE_SKIA_FOR_COMPOSITION=0`, because WebKitGTK 2.54's
default Skia compositor flashes frames at the end of transitions. To check whether a
newer WebKitGTK has fixed it, launch with `WEBKIT_USE_SKIA_FOR_COMPOSITION=1`.

Layout:

```
src/                  React frontend
  lib/extract/        schema.org recipe extraction (pure TS, unit tested)
  lib/importer.ts     page → saved recipe pipeline
  lib/llm.ts          AI jobs and their tools, tagging
  lib/tagQueue.ts     which recipe is tagged next, and how many at once
  lib/reader.ts       reads recipes from pages without recipe data
  lib/accounts.ts     signing in to AI services
  lib/tags.ts         tag categories
  components/         UI
src-tauri/src/
  db.rs               SQLite schema, queries, full-text search
  server.rs           localhost server the extension talks to (127.0.0.1:47811)
  fetch.rs            page and image downloads
  install.rs          downloads the app's own opencode
  accounts.rs         asks opencode for services, sign-ins, and models
  opencode.rs         runs the app's opencode server
  jobs.rs             runs AI jobs on it
  backup.rs           whole-library backups, daily snapshots
  recipe_file.rs      recipe files: export and import of chosen recipes
extension/            Chrome extension (Manifest V3, no build step)
```

The extension only accepts requests carrying an extension origin (or no origin at all, i.e. local tools like `curl`), so ordinary web pages can't push recipes into the app.

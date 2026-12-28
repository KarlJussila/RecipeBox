# Recipe Box development

Recipe Box is a Tauri 2 app with a React and Tailwind interface, a Rust backend,
and a local SQLite database.

## Run the app

Install Node.js LTS, stable Rust, and the [Tauri prerequisites](https://tauri.app/start/prerequisites/)
for your platform. On Linux, see the [CI workflow](../.github/workflows/ci.yml)
for the Ubuntu packages.

Run these commands from the repository root to start the app with hot reload.

```sh
npm ci
npm run tauri dev
```

To try the Chrome button, load the
[extension folder](../extension/) as an unpacked extension in
`chrome://extensions` with **Developer mode** on. It needs no build step.

On Linux, the app sets `WEBKIT_USE_SKIA_FOR_COMPOSITION=0` to prevent flashes
at the end of transitions in WebKitGTK 2.54. To test a newer version with Skia,
run `WEBKIT_USE_SKIA_FOR_COMPOSITION=1 npm run tauri dev`.

## Test and build

```sh
npm run build                                    # Type-check and build the frontend
npm test                                         # Run the TypeScript tests
cargo test --manifest-path src-tauri/Cargo.toml   # Run the Rust tests
npm run tauri build                              # Build installers for this platform
```

The [Release workflow](../.github/workflows/release.yml) builds for Mac, x86-64
Windows, and x86-64 Linux, and attaches the installers to a draft GitHub release.
The Mac app is universal: it holds an Apple silicon program and an Intel one, and
macOS runs the right one.

## Release a new version

Publishing a release on GitHub offers it to every computer with the app. Each one shows
an **Update** button the next time it checks, which is when the app opens and once a day.
A copy built and put in place by hand doesn’t check, since there’s no installer to replace it.

1. Set the new version in [tauri.conf.json](../src-tauri/tauri.conf.json),
   [package.json](../package.json), and [Cargo.toml](../src-tauri/Cargo.toml).
   The app updates only when the version in `tauri.conf.json` is higher than its own.
2. Commit, then push a matching tag, such as `v0.2.1`. The workflow makes the draft.
3. Check that the workflow passed, which means `latest.json` in the draft lists every
   system. Then write its notes, and publish it.
   Leave **Set as a pre-release** off, or the app won’t see it.

The app installs only updates signed with the project’s private key. The
workflow reads the key from the `TAURI_SIGNING_PRIVATE_KEY` secret on GitHub, and
[tauri.conf.json](../src-tauri/tauri.conf.json) has the matching public key.
GitHub never shows a secret again, so keep a copy of the private key in a password manager.
If it’s lost, make a new pair. Everyone then has to install the next version by hand once.

To build installers without the key, turn off the signed update file.

```sh
npm run tauri build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

## Change the app icon

Edit [icon.svg](../assets/icon.svg), then redraw every size for Mac, Windows, and Linux.

```sh
python3 assets/icons.py   # Needs Pillow and rsvg-convert
```

## How a web page becomes a recipe

1. For a pasted link, [fetch.rs](../src-tauri/src/fetch.rs) downloads the page.
   The [browser extension](../extension/background.js) instead sends the open
   tab’s HTML to [server.rs](../src-tauri/src/server.rs) at `127.0.0.1:47811`.
   The server accepts extension origins and requests without an `Origin` header.
2. Both paths feed [importer.ts](../src/lib/importer.ts). The
   [extractor](../src/lib/extract/page.ts) looks for schema.org Recipe data
   in JSON-LD or microdata, as well as h-recipe markup. If the result is
   incomplete and AI is enabled, [reader.ts](../src/lib/reader.ts) asks the
   selected model to read the page text.
3. The importer checks for an existing source URL, downloads the photo when
   available, and saves the recipe. [db.rs](../src-tauri/src/db.rs) defines
   the schema and full-text search.
4. With automatic tagging enabled, [tagQueue.ts](../src/lib/tagQueue.ts)
   schedules tagging after the save. [llm.ts](../src/lib/llm.ts) checks the
   model’s choices against the collection’s existing tags.

## Local files

Open **Settings → Backups → Open data folder**. The default location is
`~/Library/Application Support/com.jussila.recipebox/` on macOS,
`%APPDATA%\com.jussila.recipebox\` on Windows, and
`~/.local/share/com.jussila.recipebox/` on Linux.

| Path | Contents |
| --- | --- |
| `recipes.db` | Recipes, tags, notes, and the search index |
| `images/` | Recipe photos |
| `backups/` | Daily database copies and a database copy made before each restore |
| `settings.json` | Appearance and AI settings |
| `opencode/` | The app’s copy of opencode, its sign-ins, and session history |

The list of open recipes, your place in each, and the shopping list are in the web
view’s `localStorage` instead. See [openRecipes.ts](../src/lib/openRecipes.ts) and
[shoppingList.ts](../src/lib/shoppingList.ts). If an ingredient is under the wrong aisle
of the shopping list, add its name to [aisles.ts](../src/lib/aisles.ts). If it’s
something made from an ingredient, such as “lemon extract”, check that the last word
is in `PRODUCTS` there.

[Recipe files](../src-tauri/src/recipe_file.rs) are ZIP archives containing
`recipes.json` and photos in `images/`. [Backups](../src-tauri/src/backup.rs)
contain `recipes.db` and photos. See [Share and back up recipes](../README.md#share-and-back-up-recipes)
for when to use each.

## AI services and local models

Recipe Box downloads the opencode version pinned in
[install.rs](../src-tauri/src/install.rs). It keeps its configuration and
sign-ins separate from any copy you use in a terminal.

To use your own model server, add it to `opencode-config/opencode.json` in the
data folder using [opencode’s provider format](https://opencode.ai/docs/providers).
Choose the model in **Settings → AI**.

The [bundled agents and plugin](../.opencode/) define the instructions and
tools for reading and tagging. [opencode.rs](../src-tauri/src/opencode.rs)
manages the server, [accounts.rs](../src-tauri/src/accounts.rs) handles sign-ins
and model discovery, and [jobs.rs](../src-tauri/src/jobs.rs) runs model requests.

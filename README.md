# Recipe Box

Recipe Box is a desktop recipe collection for macOS, Windows, and Linux. Save a recipe
from the web or type in your own. Your recipes, photos, and kitchen notes stay
on your computer, so you can search, print, and cook offline.

[Get Recipe Box](#get-recipe-box) · [Save a recipe](#save-a-recipe) · [Make a shopping list](#make-a-shopping-list) · [Share and back up recipes](#share-and-back-up-recipes) · [Development](docs/development.md)

![Recipe Box with the newest recipe above a grid of recipe cards](docs/screenshots/library.webp)

<details>
<summary>See how to find a recipe and cook it step by step</summary>

Search by name, ingredient, or note. Click **Italian** to see only Italian
recipes. Short on time? Choose **Ready in → 30 min** to narrow the list.

![The collection filtered to Italian recipes](docs/screenshots/tags.webp)

Open a recipe to see the ingredients beside the instructions. Click an ingredient
to cross it off. Use the **+** tab to add a tag or create one of your own.

![A galette recipe with its ingredients and tags](docs/screenshots/recipe.webp)

Making a few things at once? Every recipe you open is added to **Open recipes**
in the sidebar. Click one to switch to it, even while cooking. Each keeps your
place and the ingredients you’ve crossed off, and they’re still there after you
quit the app. Click **×** to close one, or click **Open recipes** to fold the list away.

Click **Start cooking** to see one step at a time in large type. The ingredients
stay in view, including the ones you’ve crossed off. Use the arrow keys to move
between steps and **Esc** to return to the recipe.

![The first step of the galette recipe in cooking mode](docs/screenshots/cooking.webp)

</details>

## Get Recipe Box

Download the installer for your computer from [GitHub Releases](https://github.com/KarlJussila/RecipeBox/releases).

- **Mac** (macOS 12 or later, Apple silicon or Intel) — Open the `.dmg` and drag
  **Recipe Box** to Applications. The app isn’t notarized. If macOS blocks the
  first launch, dismiss the warning, then go to **System Settings → Privacy & Security**
  and click **Open Anyway**.
- **Windows** (10 or 11, x86-64) — Run the `-setup.exe`. The app isn’t signed. If Windows
  says it protected your PC, click **More info**, then **Run anyway**.
- **Linux** (x86-64) — Install the `.deb` on Debian or Ubuntu, or make the
  `.AppImage` executable and run it.

The app tells you when a new version is out. Click **Update** to install it. Your
recipes stay as they are.

## Save a recipe

Click **Add a recipe**, paste a link, and click **Add**. For a family recipe or
a page the app can’t read, choose **Type in a recipe yourself**.

### Save from your browser

For subscription sites and sites that block direct downloads, use the browser
button. It saves the recipe from the page you’re reading while signed in.

Open **Settings → Chrome button** and follow the instructions to install the
extension. Then open a recipe in Chrome and click **Recipe Box** in the toolbar.

On **NYT Cooking**, open your saved recipes or a single folder, click the
button, and choose **Save all**. You can keep browsing while it runs. Run it
again any time to pick up new recipes and skip the ones you already have.

## Optional AI features

AI is off by default. For automatic tagging, Recipe Box sends the recipe text
and a list of existing tags to the AI service you choose. If Recipe Box can’t
read a recipe directly, it can also send the page text to that service.

1. Open **Settings → AI**, turn on **Use AI**, and download [opencode](https://opencode.ai) when prompted.
2. Choose a model or click **Sign in to a service…** to see more models.
3. To test the model, click **Check**. It will tag a sample grilled cheese recipe.

By default, only new recipes get tags automatically. Click **Tag … older recipes**
to include recipes you saved earlier. To tag one recipe, open it and choose
**+ → Auto-tag**. This works even with **Tag new recipes automatically** off.

You can also [connect your own model server](docs/development.md#ai-services-and-local-models).

## Make a shopping list

Point at a recipe and click its basket, or open it and click **Add to shopping list**.
To add every recipe you have open, click **Add all to shopping list** under
**Open recipes**. Then click **Shopping list** in the sidebar.

![Two recipes with some ingredients crossed off, beside what’s left to buy](docs/screenshots/shopping.webp)

Each recipe’s ingredients are there to go through. Click the circle beside one to
cross it off if you already have it or don’t need it. Click the words to change them,
such as “2 shallots” to “1 onion”. The recipe itself stays as it was.

**To buy** shows what’s left, by where it is in the shop. When two recipes need lemons,
they’re listed together under **Lemons**, each with its own amount. Click **Lemons** to
write how many to buy. Salt, oil, and other things you probably have are at the end,
under **Basics**.

Click **Print** for a list with boxes to tick. To send it to your phone, click **Share**,
or **Copy** where sharing isn’t available.

## Share and back up recipes

**To share recipes**, click the export button beside **Print** on a recipe,
or filter the collection and click **Export…** to choose several. The
`.recipebox` file includes photos, tags, and kitchen notes.

**To add recipes from a file**, choose **Add a recipe → Import from a file…**.
Recipes you already have start unchecked. Selecting one adds a second copy.

**To back up the whole collection**, go to **Settings → Backups → Save a backup…**.
The ZIP includes the database and photos. Settings and sign-ins stay on your
computer. **Restore from a backup…** replaces the entire collection.

Recipe Box also keeps the last 14 daily copies of the database. These copies
don’t include photos. You can find them in `backups/` under **Open data folder**.

# Reading a page

The messages Recipe Box sends while the model sorts a recipe from a page into its buckets: the job's first message, and the results of the model's tool calls. The page is in page.md, one line per line of text on the page. Each section is one message, and the app fills in the words in braces.

## start

{about}

The page is in page.md. Load the recipe-buckets skill, and follow its steps to save the first recipe on the page.

## not finished

You haven't called `finish_recipe` yet. Carry on from where you stopped.

## put

Put in {bucket}:
{lines}

## put: heading

(a heading)

## put: name

(the recipe's name, so left out)

## put: aside

(a yield, servings, or a link, so left in unused)

## put: below the ingredients

(below the ingredients, so not description)

## put: left out

None of those lines can go in {bucket}:
{lines}

## in a sentence

(inside the sentence)

## moved

Moved from {from} to {bucket}: lines {lines}.

## put: already

Nothing changed. Lines {lines} were already in {bucket}.

## kept as is

Recipe Box has kept the recipe as it is now. Done.

## details

Name: {name}. Serves: {servings}. Prep: {prep}. Cook: {cook}. Total: {total}.

## set

Saved. {details}

## check

In {bucket}:
{lines}

## check: empty

{bucket} is empty.

## name: not on the page

page.md doesn't have "{name}" in it, and it isn't the page title. Give the recipe's name the way the page writes it.

## name: only a link

"{name}" only appears on the page as a link to another page. If the page writes out a different recipe, set that one's name instead.

## no name

Set the recipe's name with `set_recipe_details` first.

## bucket: unknown

There's no bucket called "{bucket}". The buckets are {buckets}.

## words: not ingredients

`words` is only for ingredients named inside a sentence, so put them in ingredients.

## words not on the line

The page's {line} doesn't have "{words}" in it. Copy the ingredient's words from that line exactly.

## lines: unreadable

"{lines}" isn't a list of line numbers. Give them like "8-9, 17-19, 24".

## no such line

page.md has no line {line}. Its lines are numbered 1 to {count}.

## range: backwards

Line {last} comes before line {first}. Give the first line first.

## done

Done.

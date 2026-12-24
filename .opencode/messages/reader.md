# Reading a page

The messages Recipe Box sends while the model sorts a recipe from a page into its categories: the job's first message, and the results of the model's tool calls. The page is in page.md, one line per line of text on the page. Each section is one message, and the app fills in the words in braces.

## start

Read page.md and save its recipe.

{about}

## not finished

The recipe isn't saved yet. {missing} Carry on from where you stopped.

## missing: name

It has no name yet.

## missing: parts

Nothing is in ingredients or steps yet.

## put

{category} now has lines {numbers}:
{lines}

## put: empty

{category} is empty now.

## put: heading

(a heading)

## put: aside

(a yield, servings, or a link, so left out)

## put: below the ingredients

(below the ingredients, so not description)

## put: left out

None of those lines can go in {category}:
{lines}

## left out

Left out:
{lines}

## taken

Taken out of {from}: lines {lines}.

## dropped

No longer in {category}: lines {lines}.

## description: below the ingredients

Taken out of description, since they're below the ingredients now: lines {lines}.

## put: added kept

ingredients also keeps the ones added from inside sentences:
{lines}

## put: colon above

Line {line}, right above line {next}, isn't in any category: "{text}". If it heads the lines under it, it goes with them.

## put: already

Nothing changed. {category} already has exactly lines {lines}.

## in a sentence

(inside the sentence)

## add

Added to ingredients, from line {line}: {words}

## add: as the page writes it

Added to ingredients, from line {line}, as the page writes it: {words}

## add: already

Nothing changed. "{words}" from line {line} is already in ingredients.

## add: whole line

Nothing changed. Line {line} is already in ingredients as a whole line.

## add: no words

Give the ingredient's words, copied from the line.

## add: not on the line

The page's {line} doesn't have "{words}" in it. Copy the ingredient's words from that line.

## details

Name: {name}. Serves: {servings}. Prep: {prep}. Cook: {cook}. Total: {total}.

## set

Saved. {details}

## check

In {category}:
{lines}

## check: empty

{category} is empty.

## name: empty

Give the recipe's name.

## name: not on the page

page.md doesn't have "{name}" in it, and it isn't the page title. The closest words on the page are:
{closest}

## servings: not on the page

Servings weren't saved: page.md doesn't say it serves "{servings}". Leave them out unless the page gives them.

## servings: not a number

Servings weren't saved: "{servings}" isn't a number of people. Give a number like 4 or 6-8, or leave it out if the page only says how much it makes.

## the page title

the page title: {title}

## name: as the page writes it

The page writes the name "{name}", so it's saved that way.

## name: only a link

"{name}" only appears on the page as a link to another page. If the page writes out a different recipe, set that one's name instead.

## category: unknown

There's no category called "{category}". The categories are {categories}.

## lines: unreadable

"{lines}" isn't a list of line numbers. Give them like "8-9, 17-19, 24".

## no such line

page.md has no line {line}. Its lines are numbered 1 to {count}.

## range: backwards

Line {last} comes before line {first}. Give the first line first.

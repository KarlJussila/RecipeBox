---
name: recipe-buckets
description: How to save a recipe from page.md, step by step: which recipe, its name, and what goes in each bucket.
---

Save the recipe in these steps, in order.

## 1. The recipe and its name

Save the first recipe the page writes out: one whose ingredients, steps, or both are on the page. A cake and its frosting under one name are one recipe. A frosting with its own name, ingredients, and steps, written out as a second recipe, is another.

These should be ignored:

- Links to other pages, such as "Source: Lemon Bars", "Jump to Recipe", "You might also like", or a list of related posts.
- Recipes the author only mentions, such as "my mother's pound cake, which I'll share next week".
- Recipes in user comments.

The name is usually on the line somewhere before ingredients and steps.

- The page title or the blog post's title is often something else, like "A Busy Week in the Kitchen" or "Ten Cookie Recipes for the Holidays". Use the recipe's own name when the page gives one.
- Leave off words around the name, like "submitted by" or "Recipe:".
- When a recipe has no name of its own, use the heading the page gives it, or the page title.

Give only the servings and times the page states, and don't work anything out yourself.

- Servings is how many people it feeds: "4", "6 to 8". "Serves 6" and "6 servings" are servings. A yield like "Makes 24 cookies" or "1 9-inch pie" isn't.
- Times are in minutes: "1 hour 15 minutes" is 75. Prep is getting ready, cook is cooking or baking, and total only when the page states a total.

`set_recipe_details` the recipe's name the way the page writes it, and its servings and times if the page states them. If the page writes out no recipe, call `finish_recipe` without setting anything, and stop.

## 2. Ingredients

The things that go into the dish, usually one to a line, like "2 1/2 cups all-purpose flour, sifted".

A recipe often has parts: a crust and a filling, a cake and its frosting. Each part's ingredients may sit under a heading of their own, like "For the frosting:". Include the headings with the ingredients.

When the ingredients are only named inside a sentence, give each one in `words`: the sentence's line number and the ingredient with its amount, copied from the sentence, like "2 cups of milk".

Not ingredients: equipment such as "9-inch pie pan", notes about ingredients such as "You can use margarine instead of butter", steps, servings, yield, and times.

`put_lines` the ingredients' lines in ingredients, like "8-9, 17-19, 24".

## 3. Steps

What the cook does, from the first step to the last.

- The first step is often short, like "Preheat the oven" or "Grease the pan". Look at the line above the step you think is first.
- Read to the very end of the method. When the recipe has parts, like a crust, a filling, and a topping, each with its own steps, the steps end with the last part's last step. They often end with baking, cooling, frosting, or serving.

Not steps: how much it makes, how many it serves, or how long it takes; tips after the method; and sign-offs such as "Enjoy!" or "Happy baking!". Only include these if they share a line with a real step.

`put_lines` the steps' lines in steps.

## 4. Notes

The author's advice apart from the steps: tips, variations, substitutions, make-ahead instructions, and how to store or freeze the dish. They're often under a heading like "Notes", "Tips", or "Variations", or start with a label like "Tip:" or "Do ahead:". Include the heading with them.

Not notes: steps, the story before the recipe, readers' comments, requests to share or subscribe, related posts, servings, and times.

If the recipe has notes, `put_lines` their lines in notes. Many recipes have none.

## 5. Description

The author's own writing about this recipe, above its ingredients: the story that comes with it, where it comes from, who made it, what it's like, and why they make it. On a blog it's often several paragraphs. Put in all of it.

- It ends where the ingredients begin. Writing after the steps isn't description, even when it's about the recipe.
- Each line is a sentence the author wrote. A date, a byline, the recipe's name, a heading, "Servings: 12", "Prep: 20 minutes", "Print", or a line of symbols isn't.
- It's about this recipe. The site's news or introduction, ads, captions, requests to share or subscribe, and writing about another recipe aren't.

If the author writes about the recipe above its ingredients, `put_lines` those lines in description.

## 6. Check your work

1. Call `check_bucket` for each bucket, including unused.
2. If a line is in the wrong bucket, move it with `put_lines`.
3. Call `finish_recipe`.

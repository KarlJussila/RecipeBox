// Finds what an ingredient line is for and where the shop keeps it, by looking for words it
// knows. "3 tablespoons lemon juice" and "1 lemon, zested" are both Lemons, in Produce.
//
// The last known word in the line's first phrase wins, since English puts the thing itself
// last: "chicken broth" is broth, "peanut butter" is peanut butter. Something made from the
// thing is its own purchase: "lemon extract" isn't Lemons. A word it doesn't know goes under
// "Other things", where it's still on the list.

export const AISLES = ["Produce", "Meat and fish", "Dairy and eggs", "Bakery", "Pantry", "Frozen", "Other things", "Basics"] as const;
export type Aisle = (typeof AISLES)[number];

export interface Placed {
  aisle: Aisle;
  /** What it is, the same for every line that needs it; null when no word was known. */
  item: string | null;
}

// Each line is a name for the thing, then the words that mean it. A name alone is its own word.
// Accents don't matter in the words.
const WORDS: Partial<Record<Aisle, string>> = {
  Produce: `
    Lemons: lemon | Limes: lime | Oranges: orange | Grapefruit | Tangerines: tangerine, clementine, mandarin
    Garlic | Onions: onion | Red onions: red onion | Scallions: scallion, green onion, spring onion | Shallots: shallot | Leeks: leek | Chives: chive
    Parsley | Cilantro | Basil | Mint | Dill | Thyme | Rosemary | Sage | Tarragon | Oregano | Marjoram | Bay leaves: bay lea | Herbs: herb
    Ginger | Lemongrass | Carrots: carrot | Celery | Celery root: celery root, celeriac | Potatoes: potato | Sweet potatoes: sweet potato, yam
    Tomatoes: tomato | Cucumbers: cucumber | Zucchini | Squash | Butternut squash | Pumpkin | Eggplant | Bell peppers: bell pepper, red pepper, green pepper, yellow pepper
    Chiles: jalapeño, serrano, poblano, habanero, chile, chili, chilli
    Broccoli: broccoli, broccolini | Cauliflower | Cabbage: cabbage, coleslaw mix | Brussels sprouts: brussels sprout, brussel sprout | Sprouts: sprout | Kale | Chard | Spinach | Arugula | Lettuce: lettuce, romaine
    Greens: greens, salad mix, spring mix, watercress, radicchio, endive, escarole, sorrel | Bok choy | Mushrooms: mushroom, shiitake, cremini, portobello
    Asparagus | Green beans: green bean, haricot | Peas: pea | Corn | Avocados: avocado | Apples: apple | Pears: pear | Peaches: peach | Nectarines: nectarine
    Plums: plum | Apricots: apricot | Cherries: cherr | Berries: berr | Strawberries: strawberr | Blueberries: blueberr | Raspberries: raspberr
    Blackberries: blackberr | Cranberries: cranberr | Grapes: grape | Bananas: banana | Mangoes: mango | Pineapple | Melon: melon, watermelon, cantaloupe | Figs: fig
    Pomegranate | Rhubarb | Beets: beet | Turnips: turnip | Parsnips: parsnip | Rutabaga | Radishes: radish, daikon | Fennel | Artichokes: artichoke | Okra
    Plantains: plantain | Quince | Persimmons: persimmon | Dates: date | Kiwi | Jicama`,
  "Meat and fish": `
    Chicken | Turkey | Duck | Beef: beef, steak, brisket | Pork | Ribs: ribs | Lamb | Veal | Bacon: bacon, pancetta, guanciale | Prosciutto | Ham
    Sausage: sausage, chorizo, kielbasa | Salami | Ground meat: ground meat, meat | Hot dogs: hot dog | Salmon | Shrimp: shrimp, prawn | Cod | Tuna | Halibut
    Fish: fish, trout, snapper, tilapia | Scallops: scallop | Clams: clam | Mussels: mussel | Crab | Lobster | Squid`,
  "Dairy and eggs": `
    Butter | Milk | Cream: cream, half-and-half | Sour cream | Cream cheese | Buttermilk | Crème fraîche | Yogurt: yogurt, yoghurt | Eggs: egg
    Cheese | Parmesan: parmesan, parmigiano | Mozzarella | Cheddar | Feta | Ricotta | Gruyère | Pecorino | Mascarpone | Halloumi | Fontina
    Manchego | Gouda | Goat cheese | Cottage cheese | Bocconcini | Burrata | Provolone | Monterey Jack | Ghee | Tofu | Labneh
    Almond milk | Oat milk | Soy milk | Rice milk | Cashew milk`,
  Bakery: `
    Bread: bread, sourdough, toast | Baguette | Buns: bun | Rolls: roll | Tortillas: tortilla | Pita | Ciabatta | Brioche | Naan | Croutons: crouton | English muffins: english muffin`,
  Pantry: `
    Brown sugar | Powdered sugar: powdered sugar, confectioners' sugar, confectioner's sugar, icing sugar | Turbinado sugar: turbinado sugar, demerara sugar, raw sugar, sanding sugar
    Bread flour | Cake flour | Pastry flour | Whole-wheat flour: whole-wheat flour, whole wheat flour | Almond flour: almond flour, almond meal | Rice flour | Rye flour | Chickpea flour
    Baking powder | Baking soda | Yeast | Vanilla: vanilla, vanilla bean paste | Vanilla beans: vanilla bean | Almond extract | Potato starch | Tapioca | Dulce de leche | Nutella: nutella, hazelnut spread | Cornstarch: cornstarch, corn starch | Cornmeal | Cocoa | Chocolate | Molasses | Corn syrup | Gelatin
    Cream of tartar | Sprinkles: sprinkle | Marshmallows: marshmallow | Graham crackers: graham cracker | Espresso powder | Shortening | Cooking spray: cooking spray, baking spray, nonstick spray, oil spray
    Peppercorns: peppercorn | White pepper | Red pepper flakes: red pepper flake, red-pepper flake, chile flake, chili flake, crushed red pepper, aleppo pepper, pepper flake | Cayenne | Paprika | Cumin | Coriander | Turmeric
    Cinnamon | Nutmeg | Cloves: clove | Allspice: allspice, allspice berr | Cardamom | Curry powder | Garam masala | Garlic powder | Onion powder | Garlic salt | Chili powder: chili powder, chile powder
    Italian seasoning | Herbes de Provence | Fennel seeds: fennel seed | Mustard seeds: mustard seed | Celery seeds: celery seed | Caraway | Sesame seeds: sesame seed | Poppy seeds: poppy seed | Sumac
    Za'atar | Saffron | Seasoning: seasoning, old bay | Five-spice: five-spice, five spice | Star anise
    Sesame oil | Chile paste: chile paste, chili paste, chile-garlic, chili-garlic, chile garlic, chili garlic | Chili oil: chili oil, chile oil, chili crisp, chile crisp | Coconut oil | Truffle oil | Vinegar | Soy sauce: soy sauce, tamari | Fish sauce | Worcestershire | Mustard
    Mayonnaise: mayonnaise, mayo | Ketchup | Hot sauce: hot sauce, sriracha, tabasco, hot pepper sauce | Honey | Maple syrup | Agave | Rice | Pasta: pasta, spaghetti, linguine, linguini, fettuccine, penne, rigatoni, fusilli, macaroni, bucatini, ziti, orecchiette, farfalle, tagliatelle, pappardelle
    Noodles: noodle, ramen, udon, soba, vermicelli | Orzo | Lasagna | Gnocchi | Couscous | Quinoa | Farro | Barley | Bulgur | Polenta: polenta, grits | Oats: oat | Lentils: lentil
    Beans: bean, cannellini | Chickpeas: chickpea, garbanzo | Broth: broth, stock, bouillon | Tomato paste | Tomato sauce: tomato sauce, marinara, passata, pasta sauce, spaghetti sauce, pizza sauce
    Canned tomatoes: crushed tomato, strained tomato, tomato purée, stewed tomato, fire-roasted tomato, fire roasted tomato, whole peeled tomato
    Coconut milk | Coconut cream | Coconut: coconut, coconut flake | Condensed milk | Evaporated milk | Tahini | Peanut butter | Almond butter | Nuts: nut | Walnuts: walnut | Almonds: almond | Pecans: pecan
    Pistachios: pistachio | Cashews: cashew | Peanuts: peanut | Hazelnuts: hazelnut | Pine nuts: pine nut | Sunflower seeds: sunflower seed | Pumpkin seeds: pumpkin seed, pepita
    Raisins: raisin | Prunes: prune | Currants: currant | Breadcrumbs: panko, breadcrumb, bread crumb | Crackers: cracker | Capers: caper | Olives: olive | Anchovies: anchov | Pickles: pickle, cornichon
    Jam: jam, jelly, marmalade, preserves | Salsa | Harissa | Miso | Gochujang | Gochugaru | Sambal | Hoisin | Oyster sauce | Mirin | Curry paste | Chipotles: chipotle, chipotle chile, chipotle chili, chipotle pepper, adobo sauce
    Sun-dried tomatoes: sun-dried tomato, sundried tomato | Pesto | Wine: wine, vermouth, sherry, shaoxing | Beer: beer, stout, lager | Cider | Spirits: brandy, bourbon, rum, whiskey, cognac, vodka, tequila, gin, campari, liqueur | Sake
    Coffee: coffee, espresso, coffee bean, espresso bean | Tea | Chips: chip | Chutney | Horseradish | Artichoke hearts: artichoke heart | Seaweed: seaweed, nori, kombu | Dashi | Kimchi | Barbecue sauce
    Sauerkraut | Ladyfingers: ladyfinger | Roasted red peppers: roasted red pepper
    Canned pumpkin: pumpkin purée | Pumpkin spice: pumpkin spice, pumpkin pie spice | Applesauce: applesauce, apple sauce | Apple butter | Nut butter | Cashew butter | Cocoa butter
    Rose water: rose water, rosewater | Orange blossom water: orange blossom water, orange flower water | Coconut water | Tonic water | Sparkling water: sparkling water, soda water, club soda, seltzer
    Cranberry juice | Pomegranate juice | Apple juice | Pineapple juice | Grape juice | Tomato juice | Vegetable juice | Clam juice | Lemonade | Limeade | Ginger ale | Ginger beer | Soda: lemon-lime soda, cola, root beer | Bitters
    Fried shallots: fried shallot | Fried onions: fried onion | Candied ginger: candied ginger, crystallized ginger | Candied peel: candied peel, candied orange, candied lemon, candied citrus
    Dry mustard: dry mustard, mustard powder, ground mustard | Dried ginger: ginger powder | Celery salt | Onion salt | Lemon pepper | Chili sauce: chili sauce, chile sauce | Bean sauce | Bean paste
    Milk powder: milk powder, powdered milk, dry milk | Malted milk powder: malted milk, malted milk powder | Coconut sugar | Coconut aminos | Pomegranate molasses | Cornflakes: cornflake, corn flake
    Dried shrimp | Bacon bits | Beef jerky`,
  Frozen: `Ice cream | Sorbet: sorbet, sherbet | French fries: french fries, hash brown, tater tot | Puff pastry | Phyllo: phyllo, filo | Pie crust: pie crust, pie shell | Edamame | Dumplings: dumpling, potsticker | Ice: ice, ice cube`,
  Basics: `
    Salt and pepper: salt, pepper, black pepper, sea salt, kosher salt | Olive oil | Oil: oil, vegetable oil, canola oil, neutral oil | Flour | Sugar | Water`,
};

// What a shop makes out of an ingredient. "Juice" isn't here, since lemon juice means lemons,
// and neither is plain "mix", since a lettuce mix is lettuce.
const PRODUCTS = String.raw`(?:(?:juice )?concentrate|(?:pie )?(?:filling|spice)|(?:cake|muffin|bread|cornbread|pancake|waffle|cookie|brownie|drink) mix|extract|essence|flavoring|paste|puree|powder|flakes|granules|sauce|gravy|marinade|glaze|dressing|dip|spread|relish|rub|soup|syrup|cordial|nectar|curd|pudding|jello|jell-o|soda|candy|replacer|substitute)(?!\p{L})`;
const MADE_FROM_IT = new RegExp(`^[ -](${PRODUCTS})`, "u");
const PRODUCT = new RegExp(String.raw`(?:^|[^\p{L}])${PRODUCTS}`, "u");

// "Basics" isn't here because "sea salt flakes" are salt. Most of the pantry is already a
// product, where the word adds nothing: "hoisin sauce" is hoisin.
const RAW_AISLES: Aisle[] = ["Produce", "Meat and fish", "Dairy and eggs"];
const RAW_ITEMS = ["Almonds", "Walnuts", "Pecans", "Pistachios", "Cashews", "Peanuts", "Hazelnuts", "Coconut", "Beans", "Chickpeas", "Rice", "Pasta", "Noodles", "Anchovies", "Olives", "Chocolate"];

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "");

/** Every known word, longest first, so "red pepper flakes" is found before "pepper". */
const KNOWN = Object.entries(WORDS)
  .flatMap(([aisle, text]) =>
    text.split(/[|\n]/).flatMap((entry) => {
      const [name, words] = entry.split(":").map((s) => s.trim());
      return name ? (words ?? name.toLowerCase()).split(",").map((word) => ({ aisle: aisle as Aisle, item: name, word: plain(word.trim()) })) : [];
    }),
  )
  .sort((a, b) => b.word.length - a.word.length)
  .map((k) => ({ ...k, find: new RegExp(String.raw`(?:^|[^\p{L}-])${k.word}(?:e?s|ies|y|f|ves)?(?!\p{L})`, "gu") }));

function find(text: string): Placed | null {
  let best: { end: number; word: string; placed: Placed } | null = null;
  for (const { aisle, item, find } of KNOWN) {
    for (const match of text.matchAll(find)) {
      const end = match.index + match[0].length;
      // At the same end the longer word was found first, and stays.
      if (!best || end > best.end) best = { end, word: match[0].replace(/^\P{L}/u, ""), placed: { aisle, item } };
    }
  }
  if (!best) return null;
  const { end, word, placed } = best;
  const product = (RAW_AISLES.includes(placed.aisle) || RAW_ITEMS.includes(placed.item!)) && text.slice(end).match(MADE_FROM_IT)?.[1];
  if (!product) return placed;
  // "Grated ginger or ginger paste" is still ginger.
  const or = text.lastIndexOf(" or ", end);
  if (or > 0 && find(text.slice(0, or))?.item === placed.item) return placed;
  const name = `${word} ${product}`.replace("puree", "purée");
  return { aisle: "Pantry", item: name[0].toUpperCase() + name.slice(1) };
}

const seen = new Map<string, Placed>();

export function placeIngredient(line: string): Placed {
  let found = seen.get(line);
  if (!found) seen.set(line, (found = place(line)));
  return found;
}

function place(line: string): Placed {
  const text = plain(line.toLowerCase())
    .replaceAll("’", "'")
    // "Red-chile powder" is the same as "red chile powder".
    .replaceAll("red-", "red ")
    // A clove of garlic isn't the spice.
    .replace(/\bcloves? (?:of )?garlic\b|\bgarlic cloves?\b/g, "garlic")
    // "Feta cheese" is the same thing as "feta".
    .replace(/(parmesan|feta|ricotta|mozzarella|cheddar|gruyere|mascarpone|pecorino|halloumi|fontina|manchego|gouda|provolone|monterey jack|labneh|burrata) cheese/g, "$1");
  const first = text.replace(/\s*\([^)]*\)/g, " ").replace(/\s+/g, " ").split(/,|;|\bplus\b|\bfor (?:serving|garnish|the)\b|\bpreferably\b|\bsuch as\b|\s(?:packed )?in\s/)[0];
  const placed = find(first) ?? find(text);
  const canned = /\b(?:cans?|canned|jars?|tins?|jarred)\b/.test(text);
  if (!placed) return { aisle: /\bfrozen\b/.test(first) ? "Frozen" : canned || PRODUCT.test(first) ? "Pantry" : "Other things", item: null };

  // The same thing in a can, dried, or frozen is somewhere else in the shop.
  if (/\bfrozen\b/.test(first) && !/\bfresh\b/.test(first) && placed.aisle !== "Frozen") return { aisle: "Frozen", item: `Frozen ${placed.item!.toLowerCase()}` };
  if (placed.aisle === "Produce" || placed.item === "Tuna") {
    if (canned) return { aisle: "Pantry", item: `Canned ${placed.item!.toLowerCase()}` };
    if (/\b(?:dried|ground)\b/.test(first) && !/\bfresh\b/.test(first)) return { aisle: "Pantry", item: `Dried ${placed.item!.toLowerCase()}` };
  }
  return placed;
}

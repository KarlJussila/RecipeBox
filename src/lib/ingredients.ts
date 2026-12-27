// Finds the amounts in an ingredient line ("1 ½ cups"), wherever they come, so they can be
// emphasized for quick scanning while cooking.

const NUMBER = String.raw`(?:\d+/\d+|\d+(?:[.,]\d+)?(?:\s*[½⅓⅔¼¾⅛⅜⅝⅞]|\s+\d+/\d+)?|[½⅓⅔¼¾⅛⅜⅝⅞])`;
const UNIT = String.raw`(?:cups?|c\.|tablespoons?|tbsps?\.?|tbs\.?|teaspoons?|tsps?\.?|pounds?|lbs?\.?|ounces?|oz\.?|grams?|g|kilograms?|kg|milliliters?|ml|liters?|l|quarts?|qts?\.?|pints?|pts?\.?|gallons?|sticks?|cloves?|cans?|jars?|packages?|pkgs?\.?|pinch(?:es)?|dash(?:es)?|bunch(?:es)?|sprigs?|slices?|handfuls?|heads?|stalks?|inch(?:es)?)`;
const AMOUNT = new RegExp(
  String.raw`(?:^(?:about|scant|heaping|generous)\s+)?${NUMBER}(?:\s*(?:-\s*to|-|–|to)\s*${NUMBER})?(?:\s*\([^)]*\))?(?:[\s-]*${UNIT}\b)?`,
  "gi",
);

// Numbers that say how to cut or heat it, or what kind it is, rather than how much to use,
// and the number of a note.
const SIZE_AFTER = /^(?:[-\p{L}%°]|\s*(?:percent|degrees?|proof|minutes?|hours?|days?|cm|mm|centimeters?|count|by\s+\d|x\s+\d)\b)/iu;
const SIZE = /-\s*[a-z]+\.?$|inch(?:es)?$|^0\d/i;
const CUT_BEFORE = new RegExp(String.raw`\binto\s+(?:(?:about|roughly)\s+)?(?:${NUMBER}\s+(?:or|to)\s+)?$`, "i");
const PARTS_BEFORE = /\bin\s+(?:about\s+)?$/i;
const NOTE_BEFORE = /\b(?:tips?|notes?|steps?|no\.)\s+$/i;
const COUNT = /(?:\d|[½⅓⅔¼¾⅛⅜⅝⅞]|slices?)$/i;

export interface LinePart {
  text: string;
  amount: boolean;
}

/** The line in order, cut wherever an amount begins or ends. */
export function splitAmounts(line: string): LinePart[] {
  const parts: LinePart[] = [];
  let done = 0;
  let sizeEnd = -1;
  for (const match of line.matchAll(AMOUNT)) {
    const [amount] = match;
    const start = match.index;
    const end = start + amount.length;
    const before = line.slice(0, start);
    // What a line opens with is how much to use, even "2-inch piece of ginger".
    if (start > 0) {
      const size =
        /[\p{L}\d.#-]$/u.test(before) ||
        SIZE_AFTER.test(line.slice(end)) ||
        SIZE.test(amount) ||
        CUT_BEFORE.test(before) ||
        NOTE_BEFORE.test(before) ||
        (PARTS_BEFORE.test(before) && COUNT.test(amount)) ||
        // The other half of "8-ounce/226 grams".
        (sizeEnd === start - 1 && before.endsWith("/"));
      if (size) {
        sizeEnd = end;
        continue;
      }
    }
    const between = line.slice(done, start);
    const last = parts.at(-1);
    // "12 ounces/340 grams" and "1 or 2" each read as one amount.
    if (last?.amount && /^(?:\/|\s+(?:to|or)\s+)$/.test(between)) last.text += between + amount;
    else {
      if (between) parts.push({ text: between, amount: false });
      parts.push({ text: amount, amount: true });
    }
    done = end;
  }
  if (done < line.length) parts.push({ text: line.slice(done), amount: false });
  return parts;
}

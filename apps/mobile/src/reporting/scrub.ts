// Takes personal things out of an error's text before it leaves the phone. The
// server cleans reports again, but it can't recognize names or street addresses.
const GONE = "[removed]";

const EMAIL = /[^\s<>()"',;:]+(?:@|%40)[^\s<>()"',;:@]+\.[A-Za-z]{2,}/g;

const STREET_END =
  "(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|court|ct|circle|cir|way|place|pl|parkway|pkwy|highway|hwy|trail|trl|terrace|ter|loop|cove|cv)";
/** A house number, up to five words and a street ending, then any city, state and ZIP after it. */
const STREET = new RegExp(
  `\\b\\d{1,6}[ \\t]+(?:[A-Za-z0-9'.-]+[ \\t]+){0,4}?[A-Za-z0-9'-]+[ \\t]+${STREET_END}\\b` +
    "(?:,[ \\t]*[A-Za-z .'-]+,[ \\t]*[A-Z]{2}(?:[ \\t]+\\d{5}(?:-\\d{4})?)?)?",
  "gi",
);

// Never starting after a colon, which is how a stack writes its line and column.
const PHONE =
  /(?<![\w:.])(?:\+\d(?:[\s().-]?\d){6,14}|(?:\(\d{3}\)[ .-]?|\d{3}[ .-]?)?\d{3}[ .-]\d{4}|\(?\d{3}\)?\d{7})(?!\d)/g;

/** Session tokens, keys and IDs. Long names in code go too, which is the safe way to be wrong. */
const TOKEN = /[A-Za-z0-9_-]{20,}/g;

/** A sign-in code. */
const CODE = /(?<![\d:])\d{6}(?!\d)/g;

// A name can't be recognized, but quoted words with a space in them are more
// likely to be something from the screen than something from the code. A letter
// beside a quote mark makes it an apostrophe, as in "can't".
const DOUBLE_QUOTED = /(?<![A-Za-z])"(?=[^"\n]*[^"\s][ \t]+[^"\s])[^"\n]*"(?![A-Za-z])/g;
const SINGLE_QUOTED = /(?<![A-Za-z])'(?=(?:[^'\n]|'(?=[A-Za-z]))*[^'\s][ \t]+[^'\s])(?:[^'\n]|'(?=[A-Za-z]))*'(?![A-Za-z])/g;

export function scrub(text: string): string {
  return text
    .replace(EMAIL, GONE)
    .replace(STREET, GONE)
    .replace(PHONE, GONE)
    .replace(TOKEN, GONE)
    .replace(CODE, GONE)
    .replace(DOUBLE_QUOTED, `"${GONE}"`)
    .replace(SINGLE_QUOTED, `'${GONE}'`);
}

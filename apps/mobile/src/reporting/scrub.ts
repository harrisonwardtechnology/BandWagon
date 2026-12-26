// Takes personal things out of an error's text before it leaves the phone. The
// server cleans reports again, but it can't recognize names or street addresses.
const GONE = "[removed]";

// The lengths are the longest an address can have. Without them a long run with
// no spaces is read again from every character, which takes far too long.
const EMAIL = /[^\s<>()"',;:]{1,64}(?:@|%40)[^\s<>()"',;:@]{1,255}\.[A-Za-z]{2,}/g;

const STREET_END =
  "(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|court|ct|circle|cir|way|place|pl|parkway|pkwy|highway|hwy|trail|trl|terrace|ter|loop|cove|cv)";
/** A house number, up to five words and a street ending, then any city, state and ZIP after it. */
const STREET = new RegExp(
  `\\b\\d{1,6}[ \\t]+(?:[A-Za-z0-9'.-]+[ \\t]+){0,4}?[A-Za-z0-9'-]+[ \\t]+${STREET_END}\\b` +
    "(?:,[ \\t]*[A-Za-z .'-]+,[ \\t]*[A-Z]{2}(?:[ \\t]+\\d{5}(?:-\\d{4})?)?)?",
  "gi",
);

/** With or without a leading 1, and with or without anything between the parts. */
const PHONE =
  /(?<![\w.])(?:\+\d(?:[\s().-]?\d){6,14}|(?:1[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ .-]?)?\d{3}[ .-]\d{4}|(?:1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{7})(?!\d)/g;

/** The line and column in a stack, such as ":1:234567". Too short to hold a phone number. */
const STACK_POSITION = /(:\d{1,8}:\d{1,8}(?!\d))/;

/** Session tokens, keys and IDs. Long names in code go too, which is the safe way to be wrong. */
const TOKEN = /[A-Za-z0-9_-]{20,}/g;

/** A sign-in code. */
const CODE = /(?<!\d)\d{6}(?!\d)/g;

// A name can't be recognized, but quoted words with a space in them are more
// likely to be something from the screen than something from the code. A letter
// beside a quote mark makes it an apostrophe, as in "can't".
const DOUBLE_QUOTED = /(?<![A-Za-z])"(?=[^"\n]*[^"\s][ \t]+[^"\s])[^"\n]*"(?![A-Za-z])/g;
const SINGLE_QUOTED = /(?<![A-Za-z])'(?=(?:[^'\n]|'(?=[A-Za-z]))*[^'\s][ \t]+[^'\s])(?:[^'\n]|'(?=[A-Za-z]))*'(?![A-Za-z])/g;

/** Phone numbers and codes, everywhere but a stack's positions, which are only digits too. */
const scrubNumbers = (text: string) =>
  text
    .split(STACK_POSITION)
    // Every second part is a position.
    .map((part, index) => (index % 2 ? part : part.replace(PHONE, GONE).replace(CODE, GONE)))
    .join("");

export function scrub(text: string): string {
  return scrubNumbers(text.replace(EMAIL, GONE).replace(STREET, GONE))
    .replace(TOKEN, GONE)
    .replace(DOUBLE_QUOTED, `"${GONE}"`)
    .replace(SINGLE_QUOTED, `'${GONE}'`);
}

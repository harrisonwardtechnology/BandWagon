// Every label the app shows comes from this catalog, read with t() from ./index.
// No text literals in screens.
// Labels and headings use Title Case with small words lowercase.
export const strings = {
  appName: "BandWagon",
  tagline: "Hop on the BandWagon.",
  comingSoon: "Sign-In Is Coming Soon",
  builtBy: "Built by Harrison Ward Technology",
  youAreOffline: "You're Offline",
  somethingWentWrong: "Something went wrong. Try again.",
  integrityUnsupported: "This iPhone can't run BandWagon's security check, so the app can't sign you in. You can still use the BandWagon website.",
  integrityAppleUnavailable: "Apple's security check isn't answering right now. Try again in a few minutes.",
  loading: "Loading",
  tryAgain: "Try Again",
  notAvailable: "BandWagon Isn't Available Right Now",
  signInToContinue: "Sign in to keep going.",
} as const;

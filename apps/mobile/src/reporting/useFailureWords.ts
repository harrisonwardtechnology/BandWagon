// The words for a failure a screen caught, and the one place it's decided to
// report it: when all the person is told is that something went wrong.
import { useSegments } from "expo-router";

import { t } from "../strings";
import { report } from "./report";

/** Returns `words(error, explain)`. The report names the route on screen, never its values. */
export function useFailureWords() {
  const screen = useSegments().join("/");
  return (error: unknown, explain: (error: unknown) => string = () => t("somethingWentWrong")): string => {
    const words = explain(error);
    if (words === t("somethingWentWrong")) report(error, screen);
    return words;
  };
}

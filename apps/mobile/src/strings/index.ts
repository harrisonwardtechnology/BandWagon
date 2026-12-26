import { strings } from "./en";

export type StringKey = keyof typeof strings;

/** Every string a person sees is read through here, so another language is one new file. */
export function t(key: StringKey): string {
  if (!Object.prototype.hasOwnProperty.call(strings, key)) {
    throw new Error(`There is no string named ${key}`);
  }
  return strings[key];
}
